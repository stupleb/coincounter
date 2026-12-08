# AGENTS.md

**These docs must be kept up to date.** When you change the structure, the conventions or the build, update `README.md`, `ARCHITECTURE.md`, `FRONTEND.md` and this file in the same change.

`ARCHITECTURE.md` explains how the app works. Read `FRONTEND.md` and the `start9-frontend` skill before writing Angular code.

## Rules

- **Amounts are whole sats** in the database, the API and the ledger. Only the browser converts to BTC.
- **History is computed, never stored.** A `balances` row is absolute and a `moves` row is a change; `server/src/ledger.ts` turns them into balances. Don't add a stored running total.
- **Every write to balances or moves goes through `Store.change()`**, which rolls back any write that takes a wallet below zero.
- **A schema change is a new numbered file in `server/migrations/`.** Never edit one that has been applied.
- **Server error messages are i18n keys.** `fail()` accepts only keys of `web/src/app/i18n/en.ts`, so a new message goes there and into `es.ts`.
- **The server runs as TypeScript under Node's type stripping**, with no build step: erasable syntax only, `.ts` extensions on relative imports, and `import type` for types.
- **`npm run dev:server` pins `PORT=4311`.** Tools that start the dev server set `PORT` for the app, and the API would otherwise take the same port.
- `npm test`, `npm run check` and `npm run build` pass before a commit.
