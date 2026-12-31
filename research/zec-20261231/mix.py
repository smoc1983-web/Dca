from zec import history, indicators, simulate
from perp import run,load,Path,sys,np,pd

def mix(x,f,stress=False):
    a,cash,n=simulate(x,None,.002 if stress else .0005,int(stress),5,.6,True)
    base=pd.DataFrame(a[:,:2],index=x.index).reindex(f.index)
    base.loc[base[0].isna(),:]=pd.Series(a[:,2],index=x.index).reindex(f.index).ffill().to_numpy()[base[0].isna(),None]
    assert not base.isna().any().any()
    for side in [0,1,-1]:
        b,final=run(f,side,margin=40,stress=stress,trace=True)
        path=base.to_numpy()+b-800
        end=final+cash-800
        peak=np.maximum.accumulate(np.r_[800,path[:,1]])
        dd=1-np.r_[path[:,0],end]/peak
        print(side,round((end/800-1)*100,2),round(dd.max()*100,2),end.round(2) if hasattr(end,'round') else round(end,2))
if __name__=='__main__':
    x=history(Path(sys.argv[1]))
    indicators(x)
    f=load(Path(sys.argv[2]))
    assert len(f)==210247
    for start,end in [('2021-04','2024'),('2025','2026'),('2026','2026'),('2026-09-28 08:00','2026'),('2021-04','2026')]:
        print(start,end)
        d=x.loc[start:end]
        for stress in [False,True]:
            print('DCA',simulate(d,None,.002 if stress else .0005,int(stress)).round(2))
            mix(d,f.loc[start:end],stress)
