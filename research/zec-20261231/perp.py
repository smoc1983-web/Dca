"""USDT perpetual, one isolated position. No trading endpoints."""
from pathlib import Path
import sys,json
import pandas as pd
import numpy as np

def load(root):
    months=pd.period_range('2021-01','2026-11',freq='M')
    def prices(kind):
        a=[]
        for m in months:
            f=pd.read_csv(root/f'{kind}-{m}.zip',header=None,usecols=range(5),dtype=str)
            a.append(f.loc[f[0].str.isnumeric()])
        for i in range(3):
            a.append(pd.DataFrame(json.loads((root/f'{kind}{i}.json').read_text())).iloc[:,:5])
        for file in sorted(root.glob(f"fix-{kind}-*.json")):
            a.append(pd.DataFrame(json.loads(file.read_text())).iloc[:,:5])
        x=pd.concat(a)
        x.index=pd.to_datetime(x.pop(0).astype('int64'),unit='ms')
        x.columns=['o','h','l','c']
        x=x[~x.index.duplicated()].sort_index()
        x=x.loc[:'2026-12-31 01:30'].astype(float)
        assert x.index.is_unique and x.index.is_monotonic_increasing and x.l.min()>0
        return x
    x=prices('klines').join(prices('markPriceKlines').add_prefix('m'),how='inner')
    rates=pd.concat([pd.read_csv(root/f'fundingRate-{m}.zip') for m in months])
    dec=json.loads((root/'fundingRate0.json').read_text())
    rates=pd.concat([rates,pd.DataFrame([(a['fundingTime'],float(a['fundingRate'])) for a in dec],columns=['calc_time','last_funding_rate'])])
    rates.index=pd.to_datetime(rates.calc_time,unit='ms').dt.round('15min')
    rates=rates.loc[:x.index[-1]]
    assert rates.index.is_unique and rates.index.is_monotonic_increasing
    assert (rates.index.to_series().diff().max()<=pd.Timedelta('8h'))
    x['rate']=rates.last_funding_rate.reindex(x.index,fill_value=0.)
    print('matched bars',len(x),'gaps',len(pd.date_range('2021-01-01','2026-12-31 01:30',freq='15min').difference(x.index)),'rates',len(rates),'unmatched',len(rates.index.difference(x.index)))
    day=x.c.resample('1D').last()
    trend=np.sign(day.ewm(span=5,adjust=False).mean()-day.ewm(span=20,adjust=False).mean())
    x['signal']=trend.where(trend.diff()!=0).shift().reindex(x.index)
    return x

def run(x,side=0,margin=100,leverage=1,stop=.15,stress=False,trace=False,ledger=None):
    fee=.0005
    slip=.002 if stress else .0005
    signals=x.signal.shift(int(stress))
    cash=800.
    q=entry=carry=funded=0.
    trades=stops=warnings=0
    peak=800.
    dd=0.
    pending=False
    curve=[]
    for o,h,l,c,mo,mh,ml,mc,rate,signal in zip(x.o,x.h,x.l,x.c,x.mo,x.mh,x.ml,x.mc,x.rate,signals):
        if q:
            payment=-q*mo*rate
            carry+=payment
            funded+=payment
            cash+=payment
        flip=signal==1 or signal==-1
        if q and (pending or flip):
            fill=o*(1-slip*np.sign(q))
            cash+=q*(fill-entry)-abs(q)*fill*fee
            if ledger is not None: ledger.append(cash-before)
            q=0.
            pending=False
        if flip and (not side or signal==side) and cash>margin+1:
            before=cash
            entry=o*(1+slip*signal)
            q=signal*np.floor(margin*leverage/entry*1000)/1000
            assert abs(q)*entry>=5
            cash-=abs(q)*entry*fee
            carry=0.
            trades+=1
        worst=ml if q>0 else mh
        best=mh if q>0 else ml
        bottom=cash+q*(worst-entry)
        top=cash+q*(best-entry)
        if q:
            # Conservative margin warning proxy, not a reconstruction of exchange tiers.
            if margin+carry+q*(worst-entry)<=.05*abs(q)*worst:
                warnings+=1
                pending=True
            if (worst/entry-1)*np.sign(q)<=-stop:
                pending=True
                stops+=1
        dd=max(dd,1-bottom/peak)
        peak=max(peak,top)
        if trace: curve.append((bottom,top))
    if q:
        fill=c*(1-slip*np.sign(q))
        cash+=q*(fill-entry)-abs(q)*fill*fee
        if ledger is not None: ledger.append(cash-before)
    if trace: return np.array(curve),cash
    return np.array([(cash/800-1)*100,100*max(dd,1-cash/peak),trades,funded,stops,warnings])

if __name__=='__main__':
    x=load(Path(sys.argv[1]))
    for d in [x.loc['2021-04':'2024'],x.loc['2025':],x.loc['2026'],x.loc['2026-09-28 08:00':],x.loc['2021-04':]]:
        print(d.index[0],d.index[-1])
        for side in [1,-1,0]:
            print(side,run(d,side).round(2),run(d,side,stress=True).round(2),run(d,side,leverage=2).round(2))
