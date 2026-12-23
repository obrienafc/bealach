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

## Arrivals

Irish Rail's feed often marks a train finished before its arrival time is
filled in, so a run without one is retried (`seen.retry_at`) until four hours
after it was due. Runs recorded before 24 December 2026 can be missing it.

Some final arrivals are typed in by hand. They're kept where the train was
tracked up to the stop before, and dropped where it wasn't (mostly Belfast and
Waterford), because there they're usually just the scheduled time.

## Endpoints for the app

- `/typical?code=E932`: a train's usual delay at each stop
- `/bus-trips?dates=…&routes=…` and `/bus-day?date=YYYYMMDD`: bus trips seen
- `/punctuality`: trains and routes, least punctual first
- `/runs?from=&to=&start=&end=`: recorded trains between two stations
- `/change?a=&at=&b=&bt=`: days a change from train a to train b was recorded
- `/late`: trains an hour or more late in the last two weeks
