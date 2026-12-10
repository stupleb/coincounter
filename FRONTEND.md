# FRONTEND.md — CoinCounter

Facts the `start9-frontend` skill needs about this app.

## Change detection

Zoneless, Angular 22's default.

## Theme

Dark only, `provideTaiga({ mode: 'dark' })`, in the console look: `web/src/theme.scss` sets Taiga's tokens and the app's own `--cc-*` colours, and `web/src/styles.scss` holds the `g-*` utilities. The fonts are bundled from `@fontsource` through `angular.json`: Space Grotesk for headings, JetBrains Mono for the chrome (tabs, captions, the logo) and the system font for text. Taiga's own font sheet stays out, since it loads Manrope from Google Fonts.

## i18n

English, Spanish, German, Polish and French. `shared/i18n/en.ts` maps each English string to an id, and `es.ts`, `de.ts`, `pl.ts` and `fr.ts` map every id to their language. The server words notifications from the same files, and both sides write numbers with the language's `SEPARATORS` from `shared/api.ts`. Templates use `| i18n` and code uses `I18n.t()`, both with `{name}` placeholders. Taiga's own strings follow the same choice through `TuiLanguageSwitcherService`. `npm run check` fails on a key missing from `en.ts` or an id missing from any other dictionary.

## Backend

REST under `/api` on the same origin, through `Api` (`web/src/app/services/api.ts`). In development, `web/proxy.json` passes it to the server on port 4311. `Actions.run()` shows a failed request as a toast, and dialogs show theirs inline with `I18n.explain()`. There is no mock backend.

## Verify

`npm run check`, `npm test`, `npm run build`, and a pass through the app in `npm run dev`.

## Rules

- Colours are written only in `web/src/theme.scss`; everything else reads `--tui-*` and `--cc-*` tokens.
- A page's main figure takes `g-headline`, which sets it in amber on one line.
- Amounts render through `| amount` and are typed into `tuiInputNumber` under `AMOUNT_FORMAT`, both in the unit `Display` holds.
- Dates show as `YYYY-MM-DD` in every language.
- A template tests a resource's `error()` or `hasValue()` before reading its `value()`, which throws once the request has failed.
- An i18n key used in a template has no apostrophe: Angular parses `'…'s…'` in an interpolation to nothing, and ngc reports no error.
- Text that reaches Taiga as a string (toasts, dialog labels) goes through `escape()`, since Taiga renders it as HTML.
