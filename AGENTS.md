# AGENTS.md

**These docs must be kept up to date.** When you change the structure, the conventions or the build, update `README.md`, `ARCHITECTURE.md`, `FRONTEND.md` and this file in the same change.

`ARCHITECTURE.md` explains how the app works. Read `FRONTEND.md` and the `start9-frontend` skill before writing Angular code.

## Rules

- **Amounts are whole sats** in the database, the API and the ledger. Only the browser converts to BTC.
- **History is computed, never stored.** A `balances` row is absolute and a `moves` row is a change; `server/src/ledger.ts` turns them into balances. Don't add a stored running total.
- **Every write to balances or moves goes through `Store.change()`**, which rolls back any write that takes a wallet below zero.
- **A schema change is a new numbered file in `server/migrations/`.** Never edit one that has been applied.
- **The price feed, the price history, the Electrum client, the LND client and the notifier are the server's only outside connections.** The first two make none while fiat is off, the Electrum client none until the user's own server is set and a watch-only wallet exists, the LND client none until a wallet follows the node, and the notifier none until a channel is saved in Settings. Anything else that would reach out needs a switch like these.
- **Watch-only wallets read only the user's own Electrum server.** An xpub reveals every address of a wallet, so never send one, or the addresses it derives, to a public server or explorer.
- **`daily_prices` is CoinCounter's own record and is never rewritten.** Rows go in with `INSERT OR IGNORE`; no code updates or deletes them, since a lost day may no longer be available anywhere.
- **Server error messages are i18n keys.** `fail()` accepts only keys of `shared/i18n/en.ts`, so a new message goes there and into every other dictionary in `shared/i18n/`. A sync failure keeps its message's English text in `events` and `wallets.sync_error`, and a failed notification in `channels.error`, so never edit or delete the entry of a message that can be stored: a new wording gets a new id.
- **The server runs as TypeScript under Node's type stripping**, with no build step: erasable syntax only, `.ts` extensions on relative imports, and `import type` for types.
- **`npm run dev:server` pins `PORT=4311`.** Tools that start the dev server set `PORT` for the app, and the API would otherwise take the same port.
- **The StartOS package relies on `DATA_DIR/password`, on `npm run password` reading a piped password, on `ELECTRUM_SERVER`, on `LND_REST_SERVER`, `LND_MACAROON_FILE` and `LND_TLS_CERT_FILE`, and on the `SMTP_*` variables, on `MEMPOOL_URLS` and `BITCOIN_UI_URLS`, on `TOR_SOCKS_SERVER` and the `DATA_DIR/tor.json` it answers with, and on `LOG_LEVEL`.** Change any of them only together with `stupleb/coincounter-startos`.
- **A sync reports only what changed since the wallet's last sync.** `chain.ts` logs nothing on a watch-only wallet's first sync after it is added or changes its key or gap limit, so keep `synced_at` cleared on those paths, and `lnd.ts` starts from now for a node it has no `node_cursor` for; otherwise the whole history goes out as notifications.
- **Never return a channel's secret from the API.** `Notifier.page()` blanks the SMTP password and the tokens, and an empty one in a save keeps the saved one. The Nostr sender's nsec is the one exception, and only through `GET /api/notifications/nostr/key`, which Settings calls when its button is pressed.
- **The LND client sends the macaroon only after the node's certificate checks out, and only GETs read-only endpoints.** Never trust a certificate on first use as the Electrum client does, never add a call the read-only macaroon cannot make, and never send the macaroon on a connection opened before the check.
- **Server logs carry hosts, timings, counts and causes, never amounts, wallet addresses, keys, macaroons, passwords or tokens.** People paste them into support requests.
- **A `vX.Y.Z` tag is a release.** Bump `version` in `package.json` first; the Image workflow then publishes `ghcr.io/stupleb/coincounter:X.Y.Z` for both architectures.
- `npm test`, `npm run check` and `npm run build` pass before a commit.
