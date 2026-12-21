-- Ghost buses: which timetabled bus trips had a bus reporting on NTA's live
-- feed. A trip in the timetable with no row here, while samples were being
-- taken, didn't show up on live tracking.

-- One row per trip seen. route is NTA's route ID folded to lower case with
-- underscores; start is the trip's start time in seconds after the service
-- day's midnight; date is the service day, YYYYMMDD.
CREATE TABLE bus_trips (
  date TEXT NOT NULL,
  route TEXT NOT NULL,
  dir INTEGER NOT NULL,
  start INTEGER NOT NULL,
  first_seen INTEGER NOT NULL, -- epoch seconds
  vehicle TEXT,
  PRIMARY KEY (date, route, dir, start)
) WITHOUT ROWID;

-- When each sample was taken, so gaps (feed down, Worker not running) aren't
-- counted against the buses.
CREATE TABLE bus_samples (
  at INTEGER PRIMARY KEY, -- epoch seconds
  vehicles INTEGER NOT NULL
);
