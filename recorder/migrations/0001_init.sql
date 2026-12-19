-- Trains Bealach has seen in Irish Rail's live feed, until each is recorded.
CREATE TABLE seen (
  date TEXT NOT NULL,          -- service date, YYYY-MM-DD
  code TEXT NOT NULL,          -- Irish Rail train code, e.g. E932
  first_seen INTEGER NOT NULL, -- epoch seconds
  terminated INTEGER NOT NULL DEFAULT 0, -- 1 once the feed says T
  misses INTEGER NOT NULL DEFAULT 0,     -- runs in a row it was missing from the feed
  attempts INTEGER NOT NULL DEFAULT 0,   -- failed movement fetches
  recorded INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (date, code)
);
CREATE INDEX seen_pending ON seen (recorded) WHERE recorded = 0;

-- One row per train run, written once it has finished.
CREATE TABLE trains (
  date TEXT NOT NULL,
  code TEXT NOT NULL,
  origin TEXT NOT NULL,        -- station codes
  destination TEXT NOT NULL,
  origin_name TEXT,
  destination_name TEXT,
  sched_depart INTEGER,        -- seconds after the service date's midnight
  last_station TEXT,           -- last station with an actual time
  reached_destination INTEGER NOT NULL, -- 0 when it terminated short or data stopped
  arrival_delay INTEGER,       -- seconds late at the destination (negative is early)
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (date, code)
);
CREATE INDEX trains_route ON trains (origin, destination, date);

-- Scheduled and actual times at every stop (timing points left out).
CREATE TABLE stops (
  date TEXT NOT NULL,
  code TEXT NOT NULL,
  seq INTEGER NOT NULL,        -- Irish Rail's LocationOrder
  station TEXT NOT NULL,
  type TEXT NOT NULL,          -- O origin, S stop, D destination
  sched_arr INTEGER,           -- seconds after the service date's midnight; can pass 86400
  sched_dep INTEGER,
  act_arr INTEGER,
  act_dep INTEGER,
  PRIMARY KEY (date, code, seq)
);
CREATE INDEX stops_station ON stops (station, date);
