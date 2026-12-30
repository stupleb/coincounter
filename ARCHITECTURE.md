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

| Table           | Holds                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wallets`       | name, type, notes, the `archived`, `excluded` and `notify` switches, a watch-only wallet's descriptor and gap limit, whether it follows the LND node and where its reading of the node's payments got to, and sync state |
| `balances`      | what a wallet held from a given day on                                                                                                                                                                                   |
| `moves`         | transfers between two wallets, with their fee                                                                                                                                                                            |
| `currencies`    | the fiat currencies on offer and which are tracked                                                                                                                                                                       |
| `prices`        | the latest price of a bitcoin in each currency                                                                                                                                                                           |
| `daily_prices`  | each currency's closing price for each UTC day, kept for good                                                                                                                                                            |
| `settings`      | one row: whether fiat value is shown, the Electrum server and LND node, each with its pinned certificate, and the Nostr sender's key                                                                                     |
| `chain_txs`     | what each transaction did to a watch-only wallet, with its fee                                                                                                                                                           |
| `labels`        | the user's label for a transaction, by txid, shown on every watched wallet it touches                                                                                                                                    |
| `node_balances` | what the LND node held at the end of each day: on-chain in sats, in channels in millisats                                                                                                                                |
| `sessions`      | signed-in browsers, by the SHA-256 of their token                                                                                                                                                                        |
| `events`        | what happened, newest 1000: the stream, and the outbox notifications are sent from                                                                                                                                       |
| `channels`      | where notifications go: email, ntfy, Telegram or Nostr, each with the events it takes, its language and the newest event it has handled                                                                                  |

Amounts are whole sats in the database, the API and the ledger. The browser converts to BTC for display and input.

## Balances

A balance is absolute: what the wallet held from that day on. A move is a change to two wallets. The source loses the amount plus the fee, or only the amount when the fee comes out of it; the destination gains the amount, or the amount less the fee.

`server/src/ledger.ts` puts a wallet's balances and moves in order (by day, then by when each was added) and walks them. A balance replaces the running total and a move adjusts it, so a backdated balance carries through every move after it. Nothing derived is stored. `Store` recomputes the timelines on every read, and rolls back any write that would take a wallet below zero.

Archived wallets still count in the total and keep syncing, but a move can't go to one; excluded ones never count. A wallet can be deleted only once it is archived, or while it has no entries, since its history goes with it and changes every past total; one with moves needs them deleted first.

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

## Cost basis

The Fiat page works out the total's average-cost basis in the browser, from the summary's series (`shared/cost.ts`): each day's rise in the counted total counts as bought, and each fall as sold, at that day's close in the currency the chart shows (the first tracked one when it shows bitcoin), or the nearest known close. A sale takes its share of the cost and realizes the difference. Moves between wallets change the total only by their fee, so only the fee counts as sold. It shows the average cost per bitcoin, the cost left, the gain on today's value and the realized gain.

## Watch-only wallets

A wallet can be watched from a public key or an address instead of kept by hand. `server/src/watch.ts` reads an xpub, ypub or zpub (or the tpub, upub and vpub of test networks) a single-key descriptor (`pkh`, `sh(wpkh)`, `wpkh`, `tr`), or a multisig one (`multi` or `sortedmulti` in `wsh`, `sh(wsh)` or `sh`, up to 20 keys, or 15 in `sh`, all on one network), alone or as the receiving and change pair many wallets export. A multisig address is the keys' child public keys at that index, in the descriptor's order or sorted, in a bare multisig script inside its wrapper. It checks a descriptor's BIP 380 checksum when there is one, refuses private keys, and stores a descriptor over both chains, `/<0;1>/*`. A bare xpub or tpub leaves the address type to the user. It also reads a single address of any type on mainnet, testnet or regtest, bare or as an `addr()` descriptor, and stores it as `addr(…)`.

`Watcher` (`server/src/chain.ts`) syncs every watch-only wallet with the user's own Electrum server: at startup, every minute while a server is set, after a wallet is added or changed, and on Sync now. For a single address it asks about that address alone; otherwise, for each chain, it asks for the status of each address until the gap limit of addresses in a row are unused, and for an address's history only when its status differs from the one the Watcher kept from the last sync. It fetches each new transaction and the outputs it spends, and the block header of each newly confirmed one, and stores the change to the wallet and, when every input was the wallet's, the fee. A confirmed transaction takes its block's UTC day; an unconfirmed one counts as pending, outside the ledger. A sync that finds any difference replaces the wallet's rows, so a reorganised block corrects itself; one that finds none writes only the sync time. A key or address for one network on a server of another is refused.

`server/src/electrum.ts` speaks the Electrum protocol, JSON-RPC a line at a time, over TCP or TLS. TLS certificates are trusted on first use: Check and save in Settings pins the certificate's SHA-256 fingerprint, a TLS server is never saved without one, and a later mismatch stops syncing until the user checks again. `ELECTRUM_SERVER` (host:port, plain TCP), when set where CoinCounter runs, takes the place of the server in Settings, which then shows it read-only; the StartOS package sets it to Fulcrum or electrs on the same server.

Any type of wallet but a Lightning wallet can be watch-only. A watch-only wallet's ledger is its confirmed transactions, so it takes no balances or moves, and an import refuses rows for it; the export writes its transactions as `tx` rows with their txid, which an import skips. A transaction that one watched wallet sends and another receives names the other wallet on both sides.

## The LND node

One Lightning wallet can follow the user's own LND node, archived or not, and its type stays Lightning while it does. `NodeWatcher` (`server/src/lnd.ts`) reads it at startup, every minute, after the wallet starts following it, and on Sync now, over LND's REST interface with its read-only macaroon. On-chain is the wallet's total balance, unconfirmed outputs included. Lightning is the node's side of every channel: open ones, HTLCs in flight, ones still opening, and the limbo balance of ones closing. Until LND counts a close as final, what it has already paid the wallet, in a cooperative close or in an unconfirmed sweep of a force close, is in both, so the on-chain figure leaves it out.

Each reading replaces the wallet's row for that UTC day, and a day that ends where the one before did keeps no row, so `node_balances` holds a reading for each day the balance changed. In the ledger a reading sets the balance like an entry by hand, after anything entered that day, so a wallet kept by hand can start following the node and keep its history. From then it takes no new balances or moves, and an import refuses rows for it; the export writes its readings as balances, with the split in the note.

Each reading also takes the node's on-chain transactions, invoices and payments since the one before, keeping where it got to in the wallet's `node_cursor` with the node's key: a node not read before, or another node, starts from that reading and logs nothing for it. Transactions are read from the first block not yet read, unconfirmed ones included. LND labels its own, so a channel's funding and closing transactions log the channel opening and closing, and its sweeps, fee bumps among them, log nothing. Invoices are read from just before the oldest still open, and a settlement is new when its settle index is past the last one read; payments are read from just before the oldest still in flight. A payment from the node back to itself, as when rebalancing, and the invoice it settles log nothing.

Each request opens its own TLS connection and sends the macaroon only once the node's certificate checks out: it must chain to the TLS certificate entered with the node, whatever its host name, or, with none entered, come from a public authority for the node's host. Nothing is trusted on first use, and a macaroon is taken only when its identifier grants nothing but reading. `LND_REST_SERVER` with `LND_MACAROON_FILE` and `LND_TLS_CERT_FILE`, when set where CoinCounter runs, takes the place of the node in Settings: both files are read on every use, and the certificate file stands in for the one entered in Settings. That is LND's own self-signed `tls.cert`, or on StartOS the file the LND package exports, which carries the server's root CA, the CA that StartOS's proxy on LND's REST port also uses. The StartOS package sets them to LND on the same server.

## Activity and notifications

`server/src/activity.ts` logs what happened to `events`: a watch-only wallet receiving or sending (once when first seen unconfirmed, again when confirmed), the LND node receiving or sending bitcoin on-chain (likewise) or over Lightning, and opening or closing a channel, a wallet whose sync has failed for 10 minutes and its recovery, and the user's own changes to wallets, balances, moves, imports and settings. A wallet's first sync, after it is added, starts following the node or changes its key or gap limit, logs nothing. Each event keeps the wallet's name as it was. `shared/activity.ts` words an event, for the bell in the browser and for the messages the server sends, from the same i18n dictionaries.

`Notifier` (`server/src/notify.ts`) checks every 10 seconds, and right after a sync that changed something, for events past each channel's last handled one that the channel takes: receipts and spends, the node's payments and channels, sync problems. It skips a silenced wallet's, and any over a day old, and sends the rest in order, by SMTP through nodemailer, by a POST to the ntfy topic, by the Telegram Bot API, or as a NIP-17 direct message (`server/src/nostr.ts`) to the relays entered and those the recipient's kind 10050 list names, from a sender key CoinCounter makes the first time it's needed and keeps in `settings`, even when the channel is removed, and names CoinCounter with a kind 0 profile. Each wrap is signed by a one-time key, so a restricted relay must accept events that tag the recipient. A `.onion` relay goes through `TOR_SOCKS_SERVER`, and `DATA_DIR/tor.json` says whether the channel has one, for whatever runs CoinCounter to provide Tor. A failed send stops that channel, records the error on it, and is retried after 30 seconds, doubling to an hour. Check and save sends a test message and keeps the channel only if it went, starting it at the newest event. Email uses the mail server `SMTP_HOST` sets, which Settings then show read-only, or else the one entered with it.

`Summaries` (`server/src/summary.ts`) logs a summary of the last Monday-to-Sunday week, or calendar month, in UTC: the total at its end counted the way the total is, its change over the period, its value at that day's kept close in the first tracked currency, and the wallets whose sync failure has been reported. It checks every 10 minutes and logs each period once, from three hours after the period ends, when the last day's close is kept, until a day after, and only while a channel takes that summary (the `weekly` or `monthly` notice), so turning one on waits for the next period.

## Logs

The server writes one line per event, `<area>: <what happened>`, with no timestamp of its own: `debug` and `info` lines to standard output, `warn` and `error` lines to standard error. `LOG_LEVEL` sets the least it keeps, `info` by default. At startup it names its version, its log level, where its Electrum server, LND node, mail server and Tor proxy are set, and which block explorer it was given, with how many addresses. Then it logs each Electrum sync (the server, its software, how long it took, how many wallets and how many changed), each LND reading (how long, how many events), each failure of either with its cause (a refused connection, no answer in time, a changed certificate), each notification sent or failed and when it is tried again, each price refresh, new daily prices, applied migrations, and each sign-in, wrong password and locked attempt with the address it came from. At `debug` it also logs each API request with its status and time, each Electrum request by method and each LND request by path, each price source's answer, and each event a notification channel passes over; never a request's parameters or body, since Electrum's carry script hashes that identify addresses.

## Sign-in

One password, set with `npm run password` (which reads a piped password too) and kept as its scrypt hash in `DATA_DIR/password`, mode 600. Setting it ends every session. Signing in sets the `coincounter_session` cookie (HttpOnly, SameSite=Strict, 30 days) holding a random token, marked Secure when the request came over https, directly or as `X-Forwarded-Proto` says. Five wrong passwords in 15 minutes lock sign-in, counting attempts still being checked, and the server refuses any write whose `Origin` names another host.

With a time chosen for Sign out after inactivity in Settings, from 5 minutes to a day, the browser signs out once that long passes without a click, key press, scroll or touch in any of its tabs, which share the last one through `localStorage`. The server ends a session that has made no request for as long, which covers a closed tab; the app's own background requests keep an open tab's session alive, so the browser's timer is what signs it out.

## API

JSON under `/api`. Where the server also serves the built app, each reply carries `X-CoinCounter-Build`, from the hash of its `index.html`; a page that sees it change offers to reload, since it still runs the app it loaded. Every error is `{ error, params? }`, where `error` is an English message that is also a key of the app's i18n dictionaries, and `params` fills its `{placeholders}`. The summary and each wallet page carry the tracked currencies' prices, and a series for their chart: the balance at the end of each day from the first entry to today, counted the way the total is, with each tracked currency's kept close for those days and the live price for today.

`GET /api/export.csv` downloads every wallet's history as RFC 4180 CSV: one row per entry, oldest first within each wallet, with a move on both of its wallets' rows. Amounts are BTC with 8 decimals, text that a spreadsheet would read as a formula starts with an apostrophe, and the last column, `added`, is when the entry was added.

`PUT /api/labels/<txid>` sets a transaction's label, or clears it when empty. `GET /api/labels.jsonl` downloads them as a BIP 329 file, one `{"type":"tx","ref":…,"label":…}` line each, and `POST /api/labels` takes one as `application/jsonl`: it adds or replaces each transaction's label, all or none, passes over labels of other things (addresses, keys, outputs) and counts them, and refuses a file with a line that isn't a JSON label, or with no transaction labels. The CSV export writes a transaction's label as its note.

`POST /api/import` reads that format (`text/csv`, up to 5 MB) and returns what it would add, or each problem with its line; `?apply` writes it. Only `date`, `wallet` and `amount` are required, in any column order; the file may be separated by commas or semicolons, and amounts may use a decimal comma. An import only adds: wallets match by name, ignoring case, and a new name becomes a wallet; the two rows of an exported move become one move; and entries already in CoinCounter are skipped, so the same file twice adds nothing. Each entry keeps its `added` time, which keeps same-day entries in order. A file with any problem, or one that would take a wallet below zero, writes nothing. The rules both this and the JSON endpoints apply live in `server/src/rules.ts`.

`GET /api/activity` gives the newest 50 events, or those before `?before=<id>`, and how many receipts, spends, the node's payments and channels, and sync problems came after the one `POST /api/activity/seen` last marked. `GET /api/notifications` gives each channel's settings without its secret, which a save left empty keeps only while it goes to the same ntfy server, or the same mail server, port, security and user; `PUT /api/notifications/<channel>` checks and saves one, and `DELETE` removes it. The page names the Nostr sender's npub, and `GET /api/notifications/nostr/key` gives its nsec, for the Settings button that shows it.

`POST /api/watch/preview` reads a key or address and returns its first receive address. `PUT /api/wallets/:id/watch` starts watching a wallet kept by hand, refused if it has moves and replacing its balances, or changes a watched one's key or gap limit; `POST /api/wallets/:id/sync` syncs it now. `POST /api/electrum/check` connects to a server and returns its software, height, network and certificate fingerprint.

`GET /api/history` gives each currency's kept range: its first and last day, how many days, and how many of them were derived. `GET /api/history/<currency>` gives that currency's kept days, newest first, each with its price and the exchanges it came from. Settings links to the page that shows them.

The front end's own facts are in `FRONTEND.md`.
