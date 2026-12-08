# Architecture

| Path             | Holds                                                                   |
| ---------------- | ----------------------------------------------------------------------- |
| `web/`           | the Angular 22 + Taiga UI 5 single-page app                             |
| `server/`        | the Express 5 API on SQLite (better-sqlite3), run as TypeScript by Node |
| `shared/api.ts`  | the API's types and constants, imported by both sides                   |
| `scripts/dev.ts` | runs the API and the app's dev server together                          |

## Data

One SQLite file, `coincounter.db` in `DATA_DIR`. `server/migrations/NNN-name.sql` run in order at startup, and `PRAGMA user_version` records the last one applied.

| Table        | Holds                                                         |
| ------------ | ------------------------------------------------------------- |
| `wallets`    | name, type, notes, and the `archived` and `excluded` switches |
| `balances`   | what a wallet held from a given day on                        |
| `moves`      | transfers between two wallets, with their fee                 |
| `currencies` | the fiat currencies on offer and which are tracked            |
| `settings`   | one row: whether fiat value is shown                          |
| `password`   | one row: the sign-in password's scrypt hash                   |
| `sessions`   | signed-in browsers, by the SHA-256 of their token             |

Amounts are whole sats in the database, the API and the ledger. The browser converts to BTC for display and input.

## Balances

A balance is absolute: what the wallet held from that day on. A move is a change to two wallets. The source loses the amount plus the fee, or only the amount when the fee comes out of it; the destination gains the amount, or the amount less the fee.

`server/src/ledger.ts` puts a wallet's balances and moves in order (by day, then by when each was added) and walks them. A balance replaces the running total and a move adjusts it, so a backdated balance carries through every move after it. Nothing derived is stored. `Store` recomputes the timelines on every read, and rolls back any write that would take a wallet below zero.

Archived wallets still count in the total; excluded ones never do.

## Sign-in

One password, set with `npm run password`, which also ends every session. Signing in sets the `coincounter_session` cookie (HttpOnly, Secure, SameSite=Strict, 30 days) holding a random token. Five wrong passwords in 15 minutes lock sign-in, and the server refuses any write whose `Origin` names another host.

## API

JSON under `/api`. Every error is `{ error, params? }`, where `error` is an English message that is also a key of the app's i18n dictionaries, and `params` fills its `{placeholders}`.

`GET /api/export.csv` downloads every wallet's history as RFC 4180 CSV: one row per entry, oldest first within each wallet, with a move on both of its wallets' rows. Amounts are BTC with 8 decimals, and text that a spreadsheet would read as a formula starts with an apostrophe.

The front end's own facts are in `FRONTEND.md`.
