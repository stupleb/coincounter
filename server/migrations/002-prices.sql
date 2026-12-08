-- The latest price of one bitcoin in each currency: the median of the exchanges that answered.
CREATE TABLE prices (
  currency TEXT PRIMARY KEY REFERENCES currencies (code),
  price REAL NOT NULL CHECK (price > 0),
  sources TEXT NOT NULL CHECK (json_valid(sources)),
  fetched_at TEXT NOT NULL
) STRICT, WITHOUT ROWID;
