CREATE TABLE IF NOT EXISTS packages (
  name TEXT PRIMARY KEY,
  owner_id INTEGER,
  repo_id INTEGER UNIQUE,
  repo TEXT,
  branch TEXT,
  installation_id INTEGER,
  current INTEGER,
  blocked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TABLE IF NOT EXISTS revisions (
  name TEXT NOT NULL REFERENCES packages(name),
  revision INTEGER NOT NULL,
  digest TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  description TEXT NOT NULL,
  version TEXT,
  entry TEXT NOT NULL,
  sha TEXT,
  blocked INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (name, revision)
) STRICT;

CREATE TABLE IF NOT EXISTS aliases (
  name TEXT PRIMARY KEY,
  target TEXT NOT NULL REFERENCES packages(name)
) STRICT;

CREATE TABLE IF NOT EXISTS builds (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  client TEXT NOT NULL,
  registry TEXT NOT NULL,
  etag TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  package TEXT NOT NULL REFERENCES packages(name),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT (unixepoch()),
  finished INTEGER,
  error TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS pending ON deliveries (next_attempt) WHERE finished IS NULL;

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved INTEGER,
  FOREIGN KEY (name, revision) REFERENCES revisions(name, revision)
) STRICT;
