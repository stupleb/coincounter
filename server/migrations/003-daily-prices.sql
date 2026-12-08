-- A bitcoin's closing price in each currency for each UTC day, kept once and never replaced.
CREATE TABLE daily_prices (
  currency TEXT NOT NULL REFERENCES currencies (code),
  day TEXT NOT NULL CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  price REAL NOT NULL CHECK (price > 0),
  source TEXT NOT NULL CHECK (source IN ('exchange', 'derived')),
  detail TEXT NOT NULL,
  PRIMARY KEY (currency, day)
) STRICT, WITHOUT ROWID;
