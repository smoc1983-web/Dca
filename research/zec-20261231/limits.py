from zec import *

def compare(x,slip=.0005,delay=0):
    for depth in (2,3,4,5):
        a=simulate(x,None,slip,delay,depth)
        print(depth,*a.round(2))
if __name__=='__main__':
    x=history(Path(sys.argv[1]))
    indicators(x)
    for y in range(2021,2027):
        print(y)
        compare(x.loc[str(y)])
    for d in [x.loc['2021':],x.loc['2025':],x.loc['2026-09-28 08:00':]]:
        print(d.index[0])
        compare(d)
        compare(d,.002,1)
