-- When to look at a finished train again. Irish Rail's feed often marks a
-- train terminated before its arrival is filled in, so a run without one is
-- put off rather than recorded with a gap.
ALTER TABLE seen ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0; -- epoch seconds
