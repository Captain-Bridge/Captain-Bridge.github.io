-- Never store the recovery code, user agent or IP address.
CREATE TABLE IF NOT EXISTS schema_progress (
  code_hash TEXT NOT NULL,
  season TEXT NOT NULL,
  rev INTEGER NOT NULL CHECK(rev >= 1),
  unlocked TEXT NOT NULL CHECK(json_valid(unlocked)),
  updated INTEGER NOT NULL,
  PRIMARY KEY (code_hash, season)
) WITHOUT ROWID;
