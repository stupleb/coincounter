CREATE TABLE wallets (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL CHECK (name <> ''),
  type TEXT NOT NULL CHECK (
    type IN ('hardware', 'mobile', 'desktop', 'exchange', 'lightning', 'multisig', 'other')
  ),
  notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
) STRICT;

-- A wallet's whole balance from that day on.
CREATE TABLE balances (
  id INTEGER PRIMARY KEY,
  wallet_id INTEGER NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  sats INTEGER NOT NULL CHECK (sats BETWEEN 0 AND 2100000000000000),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
) STRICT;

CREATE INDEX balances_by_wallet ON balances (wallet_id, day);

-- A transfer that changes both wallets' balances.
CREATE TABLE moves (
  id INTEGER PRIMARY KEY,
  from_wallet_id INTEGER NOT NULL REFERENCES wallets (id),
  to_wallet_id INTEGER NOT NULL REFERENCES wallets (id),
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  sats INTEGER NOT NULL CHECK (sats BETWEEN 1 AND 2100000000000000),
  fee_sats INTEGER NOT NULL DEFAULT 0 CHECK (fee_sats >= 0),
  fee_from_amount INTEGER NOT NULL DEFAULT 0 CHECK (fee_from_amount IN (0, 1)),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  CHECK (from_wallet_id <> to_wallet_id),
  CHECK (fee_from_amount = 0 OR fee_sats < sats)
) STRICT;

CREATE INDEX moves_by_source ON moves (from_wallet_id, day);

CREATE INDEX moves_by_destination ON moves (to_wallet_id, day);

CREATE TABLE currencies (
  code TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  tracked INTEGER NOT NULL DEFAULT 0 CHECK (tracked IN (0, 1))
) STRICT, WITHOUT ROWID;

INSERT INTO currencies (code, position, tracked)
VALUES
  ('USD', 1, 1),
  ('EUR', 2, 0),
  ('GBP', 3, 0),
  ('CAD', 4, 0),
  ('CHF', 5, 0),
  ('AUD', 6, 0),
  ('JPY', 7, 0);

CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fiat INTEGER NOT NULL DEFAULT 1 CHECK (fiat IN (0, 1))
) STRICT;

INSERT INTO settings (id) VALUES (1);

CREATE TABLE password (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hash TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  expires_at TEXT NOT NULL
) STRICT, WITHOUT ROWID;
