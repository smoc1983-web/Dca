"""Public Binance archives only. Usage: python download.py SPOT_DIR FUTURES_DIR"""
from pathlib import Path
import subprocess,sys,json
import pandas as pd

def get(url,path):
    if not path.exists():
        tmp=path.with_suffix('.partial')
        subprocess.run(['curl','-fsSL','--max-time','60','--retry','2',url,'-o',str(tmp)],check=True)
        tmp.replace(path)

spot,fut=map(Path,sys.argv[1:])
spot.mkdir(exist_ok=True,parents=True)
fut.mkdir(exist_ok=True,parents=True)
base='https://data.binance.vision/data/'
for m in pd.period_range('2020-01','2026-11',freq='M'):
    get(base+f'spot/monthly/klines/ZECUSDT/15m/ZECUSDT-15m-{m}.zip',spot/f'{m}.zip')
    if m.year<2021: continue
    for kind in ['fundingRate','klines','markPriceKlines']:
        prefix='ZECUSDT-fundingRate' if kind=='fundingRate' else '15m/ZECUSDT-15m'
        get(base+f'futures/um/monthly/{kind}/ZECUSDT/{prefix}-{m}.zip',fut/f'{kind}-{m}.zip')
api='https://fapi.binance.com/fapi/v1/'
for i in range(3):
    suffix=f'?symbol=ZECUSDT&interval=15m&startTime={1796083200000+i*900000000}&limit=1000'
    get('https://data-api.binance.vision/api/v3/klines'+suffix,spot/f'dec{i}.json')
    for kind in ['klines','markPriceKlines']:
        get(api+kind+suffix,fut/f'{kind}{i}.json')
get(api+'fundingRate?symbol=ZECUSDT&startTime=1796083200000&endTime=1798681500000&limit=1000',fut/'fundingRate0.json')
subprocess.run([sys.executable,str(Path(__file__).with_name('repair.py')),str(fut)],check=True)
t=1699587900000
kind='markPriceKlines'
get(api+kind+f'?symbol=ZECUSDT&startTime={t}&limit=15&interval=1m',fut/'markPriceKlines-minute.json')
a=json.loads((fut/'markPriceKlines-minute.json').read_text())
assert len(a)==15 and all(r[0]==t+i*60000 for i,r in enumerate(a))
bar=[t,a[0][1],max(float(r[2]) for r in a),min(float(r[3]) for r in a),a[-1][4]]
(fut/'fix-markPriceKlines-minute.json').write_text(json.dumps([bar]))
