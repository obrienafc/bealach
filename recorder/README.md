# Bealach recorder

A Cloudflare Worker that records every Irish Rail train's scheduled and actual
times, so Bealach can show how punctual a train, station or line really is.

- **Every minute** it reads `getCurrentTrainsXML` (one request). A train is
  recorded once it has finished: the feed marks it `T`, or it has been missing
  for three runs in a row. Then its `getTrainMovementsXML` is fetched once and
  written to D1, about a thousand extra requests a day in all.
- **D1 database** `bealach-history`, created in the EU jurisdiction. Tables:
  `trains` (one row per run, with arrival delay at the destination and whether
  it got there), `stops` (scheduled and actual times at each stop, in seconds
  after the service day's midnight, past 86400 after midnight) and `seen`
  (working state). See `migrations/0001_init.sql`.
- **`/typical?code=E932`** gives a train's median lateness at each stop over
  its last 28 days of runs, which the app's train card uses for estimates.
- **Summary** at the workers.dev address: totals, today's on-time share
  (within 5 minutes at the destination) and the latest trains recorded.

Timing points (`LocationType` T) aren't stored. Trains that never ran aren't
recorded yet; cancellations can be found later by comparing with the timetable
in `data/rail.json`.

```bash
npm install
npm run migrate   # apply migrations to the remote database
npm run deploy
```
