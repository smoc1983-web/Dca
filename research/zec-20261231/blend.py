from zec import history, indicators, simulate
import numpy as np
from pathlib import Path
import sys

def blend(x,signal,slip=.0005,delay=0,scale=.6,budget=40):
    path,cash,n=simulate(x,None,slip,delay,5,scale,True)
    actions=signal.loc[x.index[0]:x.index[-1]]
    actions=actions[(actions>0).ne((actions>0).shift(fill_value=False))]
    free=qty=0.
    start=0
    count=0
    prices=x[['l','h','c']].to_numpy()
    for t,w in actions.items():
        i=x.index.get_loc(t)+delay
        if i>=len(x): break
        path[start:i]+=free+qty*prices[start:i]
        price=x.o.iloc[i]
        if w:
            fill=price*(1+slip)
            qty=np.floor(budget/fill*1000)/1000
            free-=qty*fill*1.001
        else:
            free+=qty*price*(1-slip)*.999
            qty=0.
            count+=1
        start=i
    path[start:]+=free+qty*prices[start:]
    final=cash+free+qty*x.c.iloc[-1]*(1-slip)*.999
    peak=np.maximum.accumulate(np.r_[800,path[:,1]])
    dd=1-np.r_[path[:,0],final]/peak
    return np.array([(final/800-1)*100,dd.max()*100,n,count+int(qty>0)])

if __name__=='__main__':
    x=history(Path(sys.argv[1]))
    signal=indicators(x)['trend-20-fixed']
    for d in [x.loc[str(y)] for y in range(2021,2027)]+[x.loc['2021':],x.loc['2025':],x.loc['2026-09-28 08:00':]]:
        print(d.index[0])
        for s,k in [(.0005,0),(.002,1)]:
            print(simulate(d,None,s,k).round(2),blend(d,signal,s,k).round(2))
