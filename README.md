# CoinCounter

Records how much bitcoin sits in each of your wallets and adds it up: balances entered by date, moves between wallets with their fees, every wallet's history, its value in the fiat currencies you track, charts of the total and each wallet over time in bitcoin or fiat, how the total splits between wallets, as a bar or a pie, and between wallet types, the total's cost basis and gains and a daily price record of its own on a Fiat page, CSV export and import, transaction labels in and out as BIP 329 files, watch-only wallets, single-key, multisig or a single address, synced from your own Electrum server, their transactions and addresses linked to your own Mempool or Start9 Bitcoin UI and small deposits marked as possible dust, a wallet that follows the on-chain and Lightning balances of your own LND node, a stream of what happened, optional sign-out after inactivity, and notifications by email, ntfy, Telegram or Nostr when a watch-only wallet or the node receives or sends bitcoin, the node opens or closes a channel, or a wallet stops syncing, and a weekly or monthly summary.

A single-user web app in English, Spanish, German, Polish and French: an Angular + Taiga UI front end on a Node API with a SQLite database. It also runs as a StartOS service: [stupleb/coincounter-startos](https://github.com/stupleb/coincounter-startos).

## Run with Docker

Each release is published as `ghcr.io/stupleb/coincounter` for x86_64 and arm64.

```bash
docker run -d --name coincounter -p 4311:4311 -v coincounter:/data ghcr.io/stupleb/coincounter:latest
docker exec -it coincounter npm run password
```

Then open port 4311 in a browser. The session cookie is marked Secure only when the request came over https, directly or through a reverse proxy that sends `X-Forwarded-Proto: https`.

| Variable            | Default                        | Sets                                                                                                                                                                            |
| ------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`              | `4311`                         | the port of the app and its API                                                                                                                                                 |
| `HOST`              | `127.0.0.1`; `::` in the image | the address they listen on                                                                                                                                                      |
| `DATA_DIR`          | `data`; `/data` in the image   | where the database and the password file live                                                                                                                                   |
| `ELECTRUM_SERVER`   | none                           | an Electrum server, as host:port over plain TCP, used in place of the one in Settings                                                                                           |
| `LND_REST_SERVER`   | none                           | an LND node's REST interface, as host:port, used in place of the one in Settings                                                                                                |
| `LND_MACAROON_FILE` | none                           | with `LND_REST_SERVER`, the path of its `readonly.macaroon`                                                                                                                     |
| `LND_TLS_CERT_FILE` | none                           | with `LND_REST_SERVER`, the path of its `tls.cert`                                                                                                                              |
| `SMTP_HOST`         | none                           | the mail server email notifications use, in place of one entered in Settings                                                                                                    |
| `SMTP_PORT`         | none                           | with `SMTP_HOST`, its port                                                                                                                                                      |
| `SMTP_SECURITY`     | `starttls`                     | with `SMTP_HOST`: `tls`, `starttls` or `none`                                                                                                                                   |
| `SMTP_USER`         | none                           | with `SMTP_HOST`, the user name to sign in with, if any                                                                                                                         |
| `SMTP_PASSWORD`     | none                           | with `SMTP_USER`, its password                                                                                                                                                  |
| `SMTP_FROM`         | none                           | with `SMTP_HOST`, the sender's address                                                                                                                                          |
| `TOR_SOCKS_SERVER`  | none                           | Tor's SOCKS proxy, as host:port, for Nostr relays at .onion addresses                                                                                                           |
| `MEMPOOL_URLS`      | `[]`                           | a JSON array of the addresses of your own Mempool; transaction ids link to it, and addresses while it has address lookups on                                                    |
| `BITCOIN_UI_URLS`   | `[]`                           | the same for Start9 Bitcoin UI, instead of `MEMPOOL_URLS`; it opens a transaction only when Bitcoin keeps its transaction index, and an address only with its address lookup on |
| `LOG_LEVEL`         | `info`                         | the least the log keeps: `debug`, `info`, `warn` or `error`                                                                                                                     |

## Develop

Needs Node 22.18 or later.

```bash
npm install
npm run password
npm run dev
```

`npm run password` sets the sign-in password. `npm run dev` runs the API on port 4311 and the app on http://localhost:4310.

| Command          | Does                                                      |
| ---------------- | --------------------------------------------------------- |
| `npm test`       | runs the server's tests                                   |
| `npm run check`  | type-checks the app and the server                        |
| `npm run build`  | builds the app into `dist/web`                            |
| `npm start`      | serves the built app and the API on `PORT` (default 4311) |
| `npm run format` | formats everything with Prettier                          |
