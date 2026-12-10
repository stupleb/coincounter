-- Channels take German, Polish and French too. SQLite can't alter a CHECK, so the table is rebuilt with its rows.
CREATE TABLE channels_new (
  kind TEXT PRIMARY KEY CHECK (kind IN ('email', 'ntfy', 'telegram')),
  config TEXT NOT NULL CHECK (json_valid(config)),
  notices TEXT NOT NULL CHECK (json_valid(notices)),
  language TEXT NOT NULL CHECK (language IN ('en', 'es', 'de', 'pl', 'fr')),
  handled INTEGER NOT NULL,
  sent_at TEXT,
  error TEXT CHECK (error IS NULL OR json_valid(error))
) STRICT;

INSERT INTO channels_new (kind, config, notices, language, handled, sent_at, error)
  SELECT kind, config, notices, language, handled, sent_at, error FROM channels;

DROP TABLE channels;

ALTER TABLE channels_new RENAME TO channels;
