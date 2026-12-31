"""Offline ZECUSDT spot research. Python 3, numpy, pandas. All dates UTC."""
import sys, json
from pathlib import Path
import numpy as np
import pandas as pd

def history(root):
    frames=[]
    for month in pd.period_range('2020-01','2026-11',freq='M'):
        p=root/f'{month}.zip'
        x=pd.read_csv(p,header=None,usecols=range(5))
        if x.iloc[0,0]>1e14:
            x[0]//=1000
        frames.append(x)
    for i in range(3):
        frames.append(pd.DataFrame(json.loads((root/f'dec{i}.json').read_text())).iloc[:,:5])
    x=pd.concat(frames)
    x.columns=['t','o','h','l','c']
    x.index=pd.to_datetime(x.pop('t'),unit='ms')
    x=x.loc[:'2026-12-31 01:30'].astype(float)
    assert x.index.is_monotonic_increasing and x.index.is_unique
    assert x.index[0]==pd.Timestamp('2020-01-01') and x.index[-1]==pd.Timestamp('2026-12-31 01:30')
    assert (x.l>0).all() and (x.l<=x[['o','c']].min(axis=1)).all() and (x.h>=x[['o','c']].max(axis=1)).all()
    print('bars',len(x),'missing',len(pd.date_range(x.index[0],x.index[-1],freq='15min').difference(x.index)))
    return x

def indicators(x):
    delta=x.c.diff()
    gain=delta.clip(lower=0).ewm(alpha=1/14,adjust=False).mean()
    loss=(-delta).clip(lower=0).ewm(alpha=1/14,adjust=False).mean()
    rsi=100*gain/(gain+loss)
    ema=x.c.ewm(span=200,adjust=False).mean()
    x['buy']=(rsi<30)&(rsi.shift()>=30)&(ema>=.97*ema.shift(5))&(x.c>=.78*x.h.rolling(10).max())
    day=x.resample('1D').agg({'o':'first','h':'max','l':'min','c':'last'}).dropna()
    vol=np.log(day.c).diff().rolling(20).std()
    signals={}
    for n in (10,20,40,80):
        high=day.h.rolling(n).max().shift()
        low=day.l.rolling(n//2).min().shift()
        avg=day.c.ewm(span=n,adjust=False).mean()
        fast=day.c.ewm(span=n//4,adjust=False).mean()
        for name,enter,leave in [
            ('break',day.c>high,day.c<low),
            ('trend',fast>avg,fast<avg),
            ('dip',(day.c>avg)&(day.c<fast),(day.c<avg)|(day.c>fast))]:
            for risk in ('fixed','vol'):
                weight=pd.Series(.2,index=day.index) if risk=='fixed' else (.012/vol).clip(.05,.35)
                action=weight.where(enter).mask(leave,0.).shift()
                signals[f'{name}-{n}-{risk}']=action.reindex(x.index).dropna()
    return signals

def simulate(x,signal=None,slip=.0005,delay=0,depth=5,scale=1,trace=False):
    # Signals at close, fill at next available open or later. No borrowed capital.
    cash=800.; qty=avg=last=used=0.; level=0
    peak=800.; worst=0.; trades=0
    path=[]
    fee=.001
    def order(amount,price):
        nonlocal cash,qty,avg,last,used,trades
        if amount==0:
            cash+=qty*price*(1-slip)*(1-fee)
            qty=avg=last=used=0.
            trades+=1
        else:
            fill=price*(1+slip)
            units=np.floor(amount/fill*1000)/1000
            cost=units*fill
            if cost<5 or cost*(1+fee)>cash: return False
            cash-=cost*(1+fee)
            avg=(avg*qty+cost)/(qty+units)
            qty+=units
            used+=amount
            last=fill
        return True
    if signal is None:
        pending={}
        for i,(o,h,l,c,buy) in enumerate(x[['o','h','l','c','buy']].itertuples(index=False,name=None)):
            if i in pending:
                amount=pending.pop(i)
                if order(amount,o) and amount:
                    level=level+1 if level else 1
            if trace: path.append((cash+qty*l,cash+qty*h,cash+qty*c))
            worst=max(worst,1-(cash+qty*l)/peak)
            peak=max(peak,cash+qty*h)
            equity=cash+qty*c

            if pending: continue
            if not qty and buy:
                base=equity
                level=0
                pending[i+1+delay]=25*scale
            elif qty:
                if c>=avg*1.03 or equity<=.6*base: pending[i+1+delay]=0.
                elif level<=depth and c<=last*(1-(.05,.06,.08,.10,.12)[level-1]):
                    pending[i+1+delay]=min(25*scale*1.5**level,560*scale-used)
    else:
        actions=signal.loc[x.index[0]:x.index[-1]]
        actions=actions[(actions>0).ne((actions>0).shift(fill_value=False))]
        o,h,l,c=x[['o','h','l','c']].values.T
        start=0
        for t,w in actions.items():
            i=x.index.get_loc(t)+delay
            if i>=len(o): break
            if qty:
                peaks=np.maximum.accumulate(np.r_[peak,cash+qty*h[start:i]])
                worst=max(worst,(1-(cash+qty*l[start:i])/peaks[:-1]).max())
                peak=peaks[-1]
            order(cash*w,o[i])
            peak=max(peak,cash)
            start=i
        if qty:
            peaks=np.maximum.accumulate(np.r_[peak,cash+qty*h[start:]])
            worst=max(worst,(1-(cash+qty*l[start:])/peaks[:-1]).max())
            peak=peaks[-1]
    if trace:
        if qty: order(0,x.c.iloc[-1])
        return np.array(path),cash,trades
    if qty: order(0,x.c.iloc[-1])
    worst=max(worst,1-cash/peak)
    return np.array([100*(cash/800-1),100*worst,trades])

if __name__=='__main__':
    x=history(Path(sys.argv[1]))
    signals=indicators(x)
    train=[x.loc[str(y)] for y in range(2021,2025)]
    def score(signal):
        results=np.array([simulate(d,signal) for d in train])
        return (results[:,0]-1.5*results[:,1]).mean(),results
    ranks=sorted([(score(s)[0],k) for k,s in signals.items()],reverse=True)
    for group in ('break','trend','dip'):
        for method in ('vol','fixed'):
            value,name=next(r for r in ranks if r[1].startswith(group) and r[1].endswith(method))
            print(name,round(value,2),score(signals[name])[1].round(2).tolist())
    print("DCA train",score(None)[1])
    winner=ranks[0][1]
    print('winner',winner)
    if '--test' in sys.argv:
        for period in [x.loc['2025'],x.loc['2026-01-01':'2026-09-27'],x.loc['2025':'2026-09-27'],x.loc['2026-09-28 08:00':],x.loc['2025':],x.loc['2021':]]:
            print(period.index[0],period.index[-1])
            for name in ['DCA',winner,'break-10-fixed','trend-20-fixed']:
                print(name,*[simulate(period,signals.get(name),s,d).round(3) for s,d in [(.0005,0),(.002,1)]])
