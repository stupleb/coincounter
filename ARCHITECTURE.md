# Architecture

| Path             | Holds                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| `web/`           | the Angular 22 + Taiga UI 5 single-page app                               |
| `server/`        | the Express 5 API on SQLite (better-sqlite3), run as TypeScript by Node   |
| `shared/`        | the API's types and constants, and day arithmetic, imported by both sides |
| `scripts/dev.ts` | runs the API and the app's dev server together                            |
| `Dockerfile`     | the image: the built app and the server on Node 22, data in `/data`       |
| `.github/`       | CI on every push and PR, and the image published on each `v*` tag         |

## Data

One SQLite file, `coincounter.db` in `DATA_DIR`, with the password file beside it. `server/migrations/NNN-name.sql` run in order at startup, and `PRAGMA user_version` records the last one applied.

| Table           | Holds                                                                                                                                                      |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wallets`       | name, type, notes, the `archived` and `excluded` switches, a watch-only wallet's descriptor and gap limit, whether it follows the LND node, and sync state |
| `balances`      | what a wallet held from a given day on                                                                                                                     |
| `moves`         | transfers between two wallets, with their fee                                                                                                              |
| `currencies`    | the fiat currencies on offer and which are tracked                                                                                                         |
| `prices`        | the latest price of a bitcoin in each currency                                                                                                             |
| `daily_prices`  | each currency's closing price for each UTC day, kept for good                                                                                              |
| `settings`      | one row: whether fiat value is shown, and the Electrum server and LND node, each with its pinned certificate                                               |
| `chain_txs`     | what each transaction did to a watch-only wallet, with its fee                                                                                             |
| `node_balances` | what the LND node held at the end of each day: on-chain in sats, in channels in millisats                                                                  |
| `sessions`      | signed-in browsers, by the SHA-256 of their token                                                                                                          |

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

## Watch-only wallets

A wallet can be watched from a public key instead of kept by hand. `server/src/watch.ts` reads an xpub, ypub or zpub (or the tpub, upub and vpub of test networks) or a single-key descriptor (`pkh`, `sh(wpkh)`, `wpkh`, `tr`), refuses private keys, and stores a descriptor over both chains, `/<0;1>/*`. A bare xpub or tpub leaves the address type to the user.

`Watcher` (`server/src/chain.ts`) syncs every watch-only wallet with the user's own Electrum server: at startup, on each new block (it checks the tip every minute), every ten minutes, after a wallet is added or changed, and on Sync now. For each chain it asks for the history of each address until the gap limit of addresses in a row are unused, fetches each new transaction and the outputs it spends, and stores the change to the wallet and, when every input was the wallet's, the fee. A confirmed transaction takes its block's UTC day; an unconfirmed one counts as pending, outside the ledger. A sync replaces a wallet's rows, so a reorganised block corrects itself. A key for one network on a server of another is refused.

`server/src/electrum.ts` speaks the Electrum protocol, JSON-RPC a line at a time, over TCP or TLS. TLS certificates are trusted on first use: Check and save in Settings pins the certificate's SHA-256 fingerprint, and a later mismatch stops syncing until the user checks again. `ELECTRUM_SERVER` (host:port, plain TCP), when set where CoinCounter runs, takes the place of the server in Settings, which then shows it read-only; the StartOS package sets it to Fulcrum or electrs on the same server.

A watch-only wallet's ledger is its confirmed transactions, so it takes no balances or moves, and an import refuses rows for it; the export writes its transactions as `tx` rows with their txid, which an import skips. A transaction that one watched wallet sends and another receives names the other wallet on both sides.

## The LND node

One wallet can follow the user's own LND node. `NodeWatcher` (`server/src/lnd.ts`) reads it at startup, every minute, after the wallet starts following it, and on Sync now, over LND's REST interface with its read-only macaroon. On-chain is the wallet's total balance, unconfirmed outputs included. Lightning is the node's side of every channel: open ones, HTLCs in flight, ones still opening, and the limbo balance of ones closing. Until LND counts a close as final, what it has already paid the wallet, in a cooperative close or in an unconfirmed sweep of a force close, is in both, so the on-chain figure leaves it out.

Each reading replaces the wallet's row for that UTC day, and a day that ends where the one before did keeps no row, so `node_balances` holds a reading for each day the balance changed. In the ledger a reading sets the balance like an entry by hand, after anything entered that day, so a wallet kept by hand can start following the node and keep its history. From then it takes no new balances or moves, and an import refuses rows for it; the export writes its readings as balances, with the split in the note.

Each request opens its own TLS connection and sends the macaroon only once the node's certificate checks out: it must chain to the TLS certificate entered with the node, whatever its host name, or, with none entered, come from a public authority for the node's host. Nothing is trusted on first use, and a macaroon is taken only when its identifier grants nothing but reading. `LND_REST_SERVER` with `LND_MACAROON_FILE` and `LND_TLS_CERT_FILE`, when set where CoinCounter runs, takes the place of the node in Settings: both files are read on every use, and the certificate file stands in for the one entered in Settings. That is LND's own self-signed `tls.cert`, or on StartOS the file the LND package exports, which carries the server's root CA, the CA that StartOS's proxy on LND's REST port also uses. The StartOS package sets them to LND on the same server.

## Sign-in

One password, set with `npm run password` (which reads a piped password too) and kept as its scrypt hash in `DATA_DIR/password`, mode 600. Setting it ends every session. Signing in sets the `coincounter_session` cookie (HttpOnly, SameSite=Strict, 30 days) holding a random token, marked Secure when the request came over https, directly or as `X-Forwarded-Proto` says. Five wrong passwords in 15 minutes lock sign-in, and the server refuses any write whose `Origin` names another host.

## API

JSON under `/api`. Every error is `{ error, params? }`, where `error` is an English message that is also a key of the app's i18n dictionaries, and `params` fills its `{placeholders}`. The summary and each wallet page carry the tracked currencies' prices, and a series for their chart: the balance at the end of each day from the first entry to today, counted the way the total is, with each tracked currency's kept close for those days and the live price for today.

`GET /api/export.csv` downloads every wallet's history as RFC 4180 CSV: one row per entry, oldest first within each wallet, with a move on both of its wallets' rows. Amounts are BTC with 8 decimals, text that a spreadsheet would read as a formula starts with an apostrophe, and the last column, `added`, is when the entry was added.

`POST /api/import` reads that format (`text/csv`, up to 5 MB) and returns what it would add, or each problem with its line; `?apply` writes it. Only `date`, `wallet` and `amount` are required, in any column order; the file may be separated by commas or semicolons, and amounts may use a decimal comma. An import only adds: wallets match by name, ignoring case, and a new name becomes a wallet; the two rows of an exported move become one move; and entries already in CoinCounter are skipped, so the same file twice adds nothing. Each entry keeps its `added` time, which keeps same-day entries in order. A file with any problem, or one that would take a wallet below zero, writes nothing. The rules both this and the JSON endpoints apply live in `server/src/rules.ts`.

`POST /api/watch/preview` reads a key and returns its first receive address. `PUT /api/wallets/:id/watch` starts watching a wallet kept by hand, refused if it has moves and replacing its balances, or changes a watched one's key or gap limit; `POST /api/wallets/:id/sync` syncs it now. `POST /api/electrum/check` connects to a server and returns its software, height, network and certificate fingerprint.

`GET /api/history` gives each currency's kept range: its first and last day, how many days, and how many of them were derived. `GET /api/history/<currency>` gives that currency's kept days, newest first, each with its price and the exchanges it came from. Settings links to the page that shows them.

The front end's own facts are in `FRONTEND.md`.
