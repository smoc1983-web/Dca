import unittest
import pandas as pd
from perp import run

def frame(side):
    x=pd.DataFrame({k:[100.,100.,100.] for k in ['o','h','l','c','mo','mh','ml','mc']})
    x['rate']=[0,.01,0]
    x['signal']=[side,0,0]
    return x

class Tests(unittest.TestCase):
    def test_funding(self):
        for side in (-1,1):
            ledger=[]
            out=run(frame(side),ledger=ledger)
            self.assertAlmostEqual(out[3],-side*(.999 if side==1 else 1))
            self.assertAlmostEqual(out[0]*8,sum(ledger))
    def test_no_signal(self):
        self.assertFalse(run(frame(0)).any())
    def test_short_stop(self):
        x=frame(-1)
        x.loc[1,'mh']=120
        x.loc[2,'o']=117
        out=run(x)
        self.assertEqual(out[4],1)
        self.assertLess(out[0],0)
    def test_only_long(self):
        self.assertFalse(run(frame(-1),side=1).any())
    def test_margin_warning(self):
        x=frame(-1)
        x.loc[1,'mh']=160
        self.assertEqual(run(x,leverage=2)[5],1)

if __name__=='__main__': unittest.main()
