from perp import *
from concurrent.futures import ThreadPoolExecutor
import subprocess
root=Path(sys.argv[1])
x=load(root)
g=pd.date_range('2021-01-01','2026-12-31 01:30',freq='15min').difference(x.index)
def fix(pair):
    day,kind=pair
    t=day.value//1000000
    url=f'https://fapi.binance.com/fapi/v1/{kind}?symbol=ZECUSDT&startTime={t}&limit=96&interval=15m'
    subprocess.run(['curl','-fsSL','--max-time','35','--retry','1',url,'-o',str(root/f'fix-{kind}-{t}.json')],check=True)
with ThreadPoolExecutor(5) as pool:
    list(pool.map(fix,[(day,k) for day in g.normalize().unique() for k in ('klines','markPriceKlines')]))
