from perp import run,load,Path,sys
from zec import simulate,history,indicators
x=history(Path(sys.argv[1]))
indicators(x)
f=load(Path(sys.argv[2]))
for start in ['2021-04','2025','2026']:
    ledger=[]
    stats=run(f.loc[start:],margin=40,ledger=ledger)
    assert abs(sum(ledger)-stats[0]*8)<1e-6
    base=simulate(x.loc[start:],scale=.6)
    print(start,'best',max(ledger),'perp PnL',sum(ledger),'scaled DCA',base,'combined minus best',base[0]+stats[0]-max(ledger)/8)
