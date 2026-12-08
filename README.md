# CoinCounter

Records how much bitcoin sits in each of your wallets and adds it up: balances entered by date, moves between wallets with their fees, every wallet's history, its value in the fiat currencies you track, charts of the total and each wallet over time in bitcoin or fiat, a daily price record of its own that Settings can show, CSV export and import, and watch-only wallets synced from your own Electrum server.

A single-user web app: an Angular + Taiga UI front end on a Node API with a SQLite database. Planned: multisig watch-only wallets, and a StartOS package.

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

The database lives in `data/`, or in `DATA_DIR` when set.
