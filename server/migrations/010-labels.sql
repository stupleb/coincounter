-- The user's label for a transaction, from the wallet page or a BIP 329 file; every watched wallet it touches shows it.
CREATE TABLE labels (
  txid TEXT PRIMARY KEY CHECK (length(txid) = 64),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 2000)
) STRICT, WITHOUT ROWID;
