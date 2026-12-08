-- The user's own Electrum server, as host:port; empty until set. The fingerprint pins its TLS certificate.
ALTER TABLE settings ADD COLUMN electrum TEXT NOT NULL DEFAULT '';
ALTER TABLE settings ADD COLUMN electrum_tls INTEGER NOT NULL DEFAULT 1 CHECK (electrum_tls IN (0, 1));
ALTER TABLE settings ADD COLUMN electrum_fingerprint TEXT NOT NULL DEFAULT '';

-- A watch-only wallet's descriptor; its history then comes from the chain instead of entries.
ALTER TABLE wallets ADD COLUMN watch TEXT;
ALTER TABLE wallets ADD COLUMN gap INTEGER NOT NULL DEFAULT 20 CHECK (gap BETWEEN 1 AND 1000);
ALTER TABLE wallets ADD COLUMN synced_at TEXT;
ALTER TABLE wallets ADD COLUMN sync_error TEXT CHECK (sync_error IS NULL OR json_valid(sync_error));

-- What each transaction did to a watch-only wallet; height 0 and no day while unconfirmed.
CREATE TABLE chain_txs (
  wallet_id INTEGER NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
  txid TEXT NOT NULL CHECK (length(txid) = 64),
  height INTEGER NOT NULL CHECK (height >= 0),
  day TEXT CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  change INTEGER NOT NULL,
  fee INTEGER NOT NULL CHECK (fee >= 0),
  PRIMARY KEY (wallet_id, txid),
  CHECK ((height = 0) = (day IS NULL))
) STRICT, WITHOUT ROWID;
