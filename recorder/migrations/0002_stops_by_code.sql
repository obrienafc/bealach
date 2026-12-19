-- Look up a train's past runs by its code, for /typical.
CREATE INDEX stops_code ON stops (code, date);
