# @app/app-web

The one web page (Next.js, React) at http://localhost:3000. For now it shows the event's name; the seat map, holds, the waitlist and the language switch come in later tasks.

- `src/setup.ts`: the only file that reads the environment.
- `src/app/`: the App Router page and layout.

Every label comes from `@app/i18n` (English and Arabic; Arabic sets `dir="rtl"` on the page, seat ids stay left to right). Every shape comes from `@app/contracts`. The page never imports a server package.

Environment (`.env.example`): `API_INTERNAL_URL`, the API as the Next.js server reaches it (inside Docker: `http://nginx:8080`).
