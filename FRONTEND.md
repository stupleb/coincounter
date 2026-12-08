# FRONTEND.md — CoinCounter

Facts the `start9-frontend` skill needs about this app.

## Change detection

Zoneless, Angular 22's default.

## Theme

Taiga's light and dark themes through `TUI_DARK_MODE`, picked in Settings. There is no token sheet yet. Taiga's font sheet is left out because it loads Manrope from Google Fonts, so text uses the system font.

## i18n

English and Spanish. `web/src/app/i18n/en.ts` maps each English string to an id, and `es.ts` maps every id to Spanish. Templates use `| i18n` and code uses `I18n.t()`, both with `{name}` placeholders. Taiga's own strings follow the same choice through `TuiLanguageSwitcherService`. `npm run check` fails on a key missing from `en.ts` or an id missing from `es.ts`.

## Backend

REST under `/api` on the same origin, through `Api` (`web/src/app/services/api.ts`). In development, `web/proxy.json` passes it to the server on port 4311. `Actions.run()` shows a failed request as a toast, and dialogs show theirs inline with `I18n.explain()`. There is no mock backend.

## Verify

`npm run check`, `npm test`, `npm run build`, and a pass through the app in `npm run dev`.

## Rules

- Amounts render through `| amount` and are typed into `tuiInputNumber` under `AMOUNT_FORMAT`, both in the unit `Display` holds.
- Dates show as `YYYY-MM-DD` in every language.
- Text that reaches Taiga as a string (toasts, dialog labels) goes through `escape()`, since Taiga renders it as HTML.
