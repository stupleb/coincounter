-- The user's own LND node: its REST port as host:port, empty until set; a read-only macaroon in hex; the TLS certificate in PEM its own must chain to, or empty for one from a public authority.
ALTER TABLE settings ADD COLUMN lnd TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN lnd_macaroon TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN lnd_cert TEXT NOT NULL DEFAULT '';
-- Whether Lightning amounts show their millisats.
ALTER TABLE settings ADD COLUMN msat INTEGER NOT NULL DEFAULT 0 CHECK (msat IN (0, 1));

-- The one wallet whose balance comes from the node.
ALTER TABLE wallets ADD COLUMN node TEXT CHECK (node IN ('lnd'));
CREATE UNIQUE INDEX one_wallet_per_node ON wallets (node);

-- What the node held at the end of each day, from the day the wallet followed it.
CREATE TABLE node_balances (
  wallet_id INTEGER NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  onchain INTEGER NOT NULL CHECK (onchain BETWEEN 0 AND 2100000000000000),
  lightning_msat INTEGER NOT NULL CHECK (lightning_msat BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (wallet_id, day)
) STRICT, WITHOUT ROWID;
