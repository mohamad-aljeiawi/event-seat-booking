# @app/i18n

Every user-facing text, in English and Arabic: the page's labels and the message of every error code. The API writes its error messages in English from here; the page shows either language.

Surface:

- `LOCALES`, `Locale`, `DEFAULT_LOCALE`, `directionOf(locale)` (`rtl` for Arabic).
- `messages[locale]`: the labels. Arabic must have every key English has (checked by the type).
- `seatList(locale, seatIds)`: seat ids as a list in the language, each id left to right in Arabic.
- `pick(message, locale, count)` and `fill(template, values)`: a label's plural form, and its `{name}` values.
- `errorMessage(locale, code, details)`: the text for an error code, with its seat ids and seconds filled in. In Arabic each seat id is wrapped in a left-to-right isolate, so `B-4-7` reads the same in a right-to-left line.

Adding a label: add it to `en.ts`, then to `ar.ts` (the type check fails until both have it).
