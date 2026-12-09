-- What happened, oldest first: the bell's stream, and the outbox notifications are sent from. The wallet's name is kept as it was.
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  wallet_id INTEGER REFERENCES wallets (id) ON DELETE SET NULL,
  wallet TEXT,
  detail TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detail))
) STRICT;

-- The newest event the user has seen in the stream.
ALTER TABLE settings ADD COLUMN seen_event INTEGER NOT NULL DEFAULT 0;

-- Whether a wallet's events are sent as notifications; when its sync started failing, and whether that was reported.
ALTER TABLE wallets ADD COLUMN notify INTEGER NOT NULL DEFAULT 1 CHECK (notify IN (0, 1));
ALTER TABLE wallets ADD COLUMN failing_since TEXT;
ALTER TABLE wallets ADD COLUMN failure_reported INTEGER NOT NULL DEFAULT 0 CHECK (failure_reported IN (0, 1));

-- Where notifications go. The newest event handled, and the last attempt's outcome.
CREATE TABLE channels (
  kind TEXT PRIMARY KEY CHECK (kind IN ('email', 'ntfy', 'telegram')),
  config TEXT NOT NULL CHECK (json_valid(config)),
  notices TEXT NOT NULL CHECK (json_valid(notices)),
  language TEXT NOT NULL CHECK (language IN ('en', 'es')),
  handled INTEGER NOT NULL,
  sent_at TEXT,
  error TEXT CHECK (error IS NULL OR json_valid(error))
) STRICT;
