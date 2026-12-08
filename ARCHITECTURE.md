# Architecture

| Path             | Holds                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| `web/`           | the Angular 22 + Taiga UI 5 single-page app                               |
| `server/`        | the Express 5 API on SQLite (better-sqlite3), run as TypeScript by Node   |
| `shared/`        | the API's types and constants, and day arithmetic, imported by both sides |
| `scripts/dev.ts` | runs the API and the app's dev server together                            |

## Data

One SQLite file, `coincounter.db` in `DATA_DIR`. `server/migrations/NNN-name.sql` run in order at startup, and `PRAGMA user_version` records the last one applied.

| Table          | Holds                                                         |
| -------------- | ------------------------------------------------------------- |
| `wallets`      | name, type, notes, and the `archived` and `excluded` switches |
| `balances`     | what a wallet held from a given day on                        |
| `moves`        | transfers between two wallets, with their fee                 |
| `currencies`   | the fiat currencies on offer and which are tracked            |
| `prices`       | the latest price of a bitcoin in each currency                |
| `daily_prices` | each currency's closing price for each UTC day, kept for good |
| `settings`     | one row: whether fiat value is shown                          |
| `password`     | one row: the sign-in password's scrypt hash                   |
| `sessions`     | signed-in browsers, by the SHA-256 of their token             |

Amounts are whole sats in the database, the API and the ledger. The browser converts to BTC for display and input.

## Balances

A balance is absolute: what the wallet held from that day on. A move is a change to two wallets. The source loses the amount plus the fee, or only the amount when the fee comes out of it; the destination gains the amount, or the amount less the fee.

`server/src/ledger.ts` puts a wallet's balances and moves in order (by day, then by when each was added) and walks them. A balance replaces the running total and a move adjusts it, so a backdated balance carries through every move after it. Nothing derived is stored. `Store` recomputes the timelines on every read, and rolls back any write that would take a wallet below zero.

Archived wallets still count in the total; excluded ones never do.

## Prices

`PriceFeed` (`server/src/prices.ts`) refreshes at startup, every 5 minutes, and after Settings change. It asks only the exchanges that trade bitcoin against a tracked currency, and stores each currency's median with the names of the exchanges that answered. A currency no exchange answers for keeps its last price. With fiat off it makes no requests, and the API returns no prices.

| Currency      | Exchanges                                |
| ------------- | ---------------------------------------- |
| USD, EUR, GBP | Kraken, Coinbase, Bitstamp, Bitfinex     |
| JPY           | Kraken, bitFlyer, Coincheck, bitbank     |
| AUD           | Kraken, Independent Reserve, BTC Markets |
| CAD, CHF      | Kraken                                   |

`PriceHistory` (`server/src/history.ts`) keeps CoinCounter's own record of prices, so a date's value stays known after exchanges forget it. It runs at startup, every hour, and after any change to the ledger. In all seven currencies, it fills every UTC day from the earliest entry to the last day that ended over an hour ago. A day's price is the median of the exchanges' daily closes, counting only candles with trades. A day no exchange traded is derived: that day's USD close at the ECB reference rate, carried over weekends and holidays. Kept rows are never replaced, and a day an exchange failed to answer for waits for the next run rather than being derived.

| Currency      | Daily closes from                                 |
| ------------- | ------------------------------------------------- |
| USD, EUR, GBP | Kraken (last 720 days), Coinbase, Bitstamp        |
| JPY           | Kraken (last 720 days), bitbank (from 2017-02-14) |
| AUD           | Kraken (last 720 days), BTC Markets               |
| CAD, CHF      | Kraken (last 720 days); derived before then       |

## Sign-in

One password, set with `npm run password`, which also ends every session. Signing in sets the `coincounter_session` cookie (HttpOnly, Secure, SameSite=Strict, 30 days) holding a random token. Five wrong passwords in 15 minutes lock sign-in, and the server refuses any write whose `Origin` names another host.

## API

JSON under `/api`. Every error is `{ error, params? }`, where `error` is an English message that is also a key of the app's i18n dictionaries, and `params` fills its `{placeholders}`. The summary and each wallet page carry the tracked currencies' prices, and a series for their chart: the balance at the end of each day from the first entry to today, counted the way the total is, with each tracked currency's kept close for those days and the live price for today.

`GET /api/export.csv` downloads every wallet's history as RFC 4180 CSV: one row per entry, oldest first within each wallet, with a move on both of its wallets' rows. Amounts are BTC with 8 decimals, text that a spreadsheet would read as a formula starts with an apostrophe, and the last column, `added`, is when the entry was added.

`POST /api/import` reads that format (`text/csv`, up to 5 MB) and returns what it would add, or each problem with its line; `?apply` writes it. Only `date`, `wallet` and `amount` are required, in any column order; the file may be separated by commas or semicolons, and amounts may use a decimal comma. An import only adds: wallets match by name, ignoring case, and a new name becomes a wallet; the two rows of an exported move become one move; and entries already in CoinCounter are skipped, so the same file twice adds nothing. Each entry keeps its `added` time, which keeps same-day entries in order. A file with any problem, or one that would take a wallet below zero, writes nothing. The rules both this and the JSON endpoints apply live in `server/src/rules.ts`.

`GET /api/history` gives each currency's kept range: its first and last day, how many days, and how many of them were derived. `GET /api/history/<currency>` gives that currency's kept days, newest first, each with its price and the exchanges it came from. Settings links to the page that shows them.

The front end's own facts are in `FRONTEND.md`.
