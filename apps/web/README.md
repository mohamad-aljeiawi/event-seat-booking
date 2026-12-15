# @app/app-web

The one web page (Next.js, React) at http://localhost:3000: the name, the event, the seat map, the user's hold or waitlist offer with its countdown, the waitlist, the bookings, and an English and Arabic switch.

- `src/setup.ts`: the only file that reads the environment.
- `src/app/`: the App Router page and layout. The Next.js server reads the event for the first render; everything else runs in the browser, since the name and the language live in local storage.
- `src/client/BookingPage.tsx`: the page's state and actions; the other components only show it.
- `src/client/`: the parts the page shows: `PageHeader` (the event, the name, live updates, the language), `SeatMap` (the stage, the legend, the sections, each with its Join waitlist), `ActionBar` (the selection with Hold, or the hold's countdown with Confirm and Cancel), `OfferBanner` (a waitlist offer), `BookingsList` and `WaitlistPanel` ("My tickets": a side panel, a drawer on phones), `NoticeBox` (what an action answered, shown next to it while it is still true).
- `src/components/ui/`: shadcn/ui components, added with `pnpm dlx shadcn@latest add <name>` and then owned here. Styling is Tailwind CSS (`src/app/globals.css` holds the theme); no font, image or icon is fetched at run time.
- `src/client/api.ts`: every call to the API, with the name as `X-User-Id: encodeUserId(name)`.
- `src/client/live.ts`: the live stream (`@app/live-client`, `docs/decisions/live-updates.md`): pushed seat changes, the user's own events, and a full re-read once per (re)connection. No polling; "Reconnecting…" while the stream is down.
- `src/client/storage.ts`: local storage. A hold or confirm request is saved with its Idempotency-Key before it is sent, and the key is reused until an answer arrives, even after a reload (ASSUMPTIONS 3.3).
- `src/client/suggest.ts`: the seats offered after `SEAT_UNAVAILABLE`, or the section's waitlist (ASSUMPTIONS 1.2).

Every label comes from `@app/i18n` (English and Arabic; Arabic sets `dir="rtl"` on the page and the layout mirrors through logical properties; seat ids and the seat grid stay left to right, so seat 1 is on the same side for everyone). Every shape comes from `@app/contracts`. The page never imports a server package.

Environment (`.env.example`): `API_INTERNAL_URL`, the API as the Next.js server reaches it (inside Docker: `http://nginx:8080`), and `PUBLIC_API_URL`, the API as the browser reaches it.
