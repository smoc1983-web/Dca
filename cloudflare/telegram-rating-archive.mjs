// Pinned historical display projection. Checked against firstArchivedActive11 in offline CI.
// No raw candle replay, live market access, or automatic selection.
export const ARCHIVE_END=Date.UTC(2026,10,23);
export const ARCHIVE_START=Date.UTC(2025,10,23);
export const ARCHIVE_VERIFIED=Date.parse('2026-11-28T12:08:55Z');
export const ARCHIVE_ROWS=Object.freeze([
  {
    "symbol": "ATOMUSDT",
    "tf": "5m",
    "rank": 1,
    "score": 80.625,
    "netReturn": 1.2813169223492622,
    "drawdown": 12.579216480012128,
    "minCycles": 49
  },
  {
    "symbol": "DOTUSDT",
    "tf": "30m",
    "rank": 2,
    "score": 64.375,
    "netReturn": 3.030169077138268,
    "drawdown": 15.219822399932953,
    "minCycles": 32
  },
  {
    "symbol": "BTCUSDT",
    "tf": "5m",
    "rank": 3,
    "score": 61.875,
    "netReturn": 0.5747466252659024,
    "drawdown": 10.06083525310768,
    "minCycles": 22
  },
  {
    "symbol": "ZECUSDT",
    "tf": "5m",
    "rank": 4,
    "score": 60,
    "netReturn": 21.765166362128383,
    "drawdown": 21.17086836249599,
    "minCycles": 121
  },
  {
    "symbol": "LDOUSDT",
    "tf": "30m",
    "rank": 5,
    "score": 49.375,
    "netReturn": 3.4884623616780175,
    "drawdown": 23.76811614257812,
    "minCycles": 40
  },
  {
    "symbol": "UNIUSDT",
    "tf": "15m",
    "rank": 6,
    "score": 38.75,
    "netReturn": 0.858512878640127,
    "drawdown": 29.491907183115547,
    "minCycles": 39
  },
  {
    "symbol": "XRPUSDT",
    "tf": "45m",
    "rank": 7,
    "score": 36.875,
    "netReturn": -1.4831071840799979,
    "drawdown": 12.729783371133092,
    "minCycles": 25
  },
  {
    "symbol": "DOGEUSDT",
    "tf": "15m",
    "rank": 8,
    "score": 33.75,
    "netReturn": -3.3901942511464114,
    "drawdown": 15.757257572069989,
    "minCycles": 28
  },
  {
    "symbol": "LINKUSDT",
    "tf": "5m",
    "rank": 9,
    "score": 24.375,
    "netReturn": -4.824289874696049,
    "drawdown": 17.885718553121574,
    "minCycles": 33
  },
  {
    "symbol": "ADAUSDT",
    "tf": "5m",
    "rank": null,
    "score": null,
    "netReturn": -0.8645352014098933,
    "drawdown": 20.20695264904179,
    "minCycles": 14
  },
  {
    "symbol": "TRXUSDT",
    "tf": "15m",
    "rank": null,
    "score": null,
    "netReturn": 2.539088472495024,
    "drawdown": 1.370492703597782,
    "minCycles": 17
  }
].map(Object.freeze));
