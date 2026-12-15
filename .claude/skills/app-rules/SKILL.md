---
name: app-rules
description: Rules for the apps/ folder, everything that runs on its own: the NestJS API, the NestJS worker, the Next.js page, the migrate runner. Use before creating, editing or reviewing any app file, adding an endpoint, a job or a page component, or deciding whether code belongs in an app or in a package.
paths:
  - 'apps/**'
---

# apps/ rules

## Critical rules

1. An app never imports another app.
2. An app holds no booking rule and no SQL. It never imports `pg` or `kysely` (`pnpm layers` L10). A controller or a job handler parses its input with the contract's schema, calls a server package, and returns the result.
3. `src/setup.ts` is the only file that reads the environment and creates clients. Keep `.env.example` in step with it.
4. Every user-facing text comes from `@app/i18n`; every shape from `@app/contracts`.

## The apps

| App       | Kind   | What it is                                                                                                             |
| --------- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| `api`     | server | NestJS HTTP API. Two instances behind nginx at :8080. Built by tsup with SWC (decorator metadata) into `dist/main.js`. |
| `worker`  | server | NestJS application context, no HTTP. Two processes. Same build.                                                        |
| `migrate` | server | Applies migrations and runs the seed, then exits. Runs from source, no build.                                          |
| `web`     | web    | The Next.js page at :3000. May use only `everywhere` packages; it never imports a server package or a server library.  |

## The API

- Every request, `/health` included, passes the global `UserIdGuard`: X-User-Id is percent-encoded UTF-8, decoded once there (`decodeUserId`), 1 to 50 characters once decoded (ASSUMPTIONS 3.4, 3.5). Read the decoded user with the `@UserId()` parameter decorator; never read the header yourself.
- Every error is thrown as `AppError(code, details, reason?)` and leaves through `ErrorFilter` as `{ "error": { "code", "message", ... } }` with the code's status from `ERROR_STATUS`. Never write an error response by hand. `RATE_LIMITED` with `retryAfterSeconds` also sets `Retry-After`.
- Parse bodies, parameters and headers with `parse(schema, value, what)` from `src/http/parse.ts` (INVALID_REQUEST on failure).
- A feature is a folder `src/<feature>/` with its controller and a Nest module, listed on its own line in `app.module.ts`.
- Inject the database, Redis and the config with `@Inject(DB)`, `@Inject(REDIS)`, `@Inject(CONFIG)` from `src/tokens.ts`. Keep injected classes as value imports (`consistent-type-imports` is off in apps/api and apps/worker for this reason).
- Each response carries `X-Instance-Id`, so a test can see which instance answered.
- Seats are taken, and holds begin and end, only through `@app/seats` (via the feature's package). Every endpoint that checks or changes a user's holds or waitlist entries runs in a transaction that takes `lockUser` first; the feature package does it, the controller only calls the package. After a transaction that created or cancelled a hold commits, hand it to the workers with `enqueueExpiry` / `enqueueSettle` from `@app/settlement` (docs/decisions/settlement-hand-off.md).

## The worker

- A job is a folder `src/<job>/` with its Nest module, listed on its own line in `worker.module.ts`. The handler calls a server package, which does the work in one database transaction, so a crash in the middle leaves nothing half done and a retry is safe (R10).
- Two processes run at once: any job may be picked by either, and may run again after a crash. Make every job idempotent in the database (a conditional update, a row lock, a unique constraint), never by remembering in memory.
- Ended holds arrive on `settle-holds` (`settle-hold { holdId }`), and the sweep (`SWEEP_JOB`, every `SWEEP_EVERY_MS`, and once at startup) adds a `recover-` job for each hold `holdsAwaitingSettlement` returns. The contract is `@app/settlement`; what a settle job does is in docs/decisions/settlement-hand-off.md.

## The page

- Styling is Tailwind CSS and shadcn/ui (`docs/decisions/web-ui.md`). Add a component with `pnpm dlx shadcn@latest add <name>` from `apps/web`, only when the page uses it; no font, image or icon fetched at run time.
- Labels from `messages[locale]`; `dir={directionOf(locale)}` on the page; spacing and position by logical properties (`ms-`, `pe-`, `start-`, `text-end`), never `left` or `right`; seat ids wrapped so they stay left to right in Arabic (`<bdi dir="ltr">`), and the seat grid stays left to right in both languages.
- The browser calls the API at `PUBLIC_API_URL` (`http://localhost:8080` by default; CORS allows the page's origin); the Next.js server reaches it at `API_INTERNAL_URL`. Both come from `src/setup.ts`, and follow the ports of an isolated stack.
- Send the name as `X-User-Id: encodeUserId(name)` (from `@app/contracts`), never raw: a browser refuses non-Latin characters in a header.

## Checklist

```
- [ ] No import from another app; no pg or kysely
- [ ] No booking rule or SQL in the app: it calls a package
- [ ] Errors only as AppError; shapes from contracts; text from i18n
- [ ] Env read only in src/setup.ts; .env.example updated
- [ ] New module on its own line in app.module.ts or worker.module.ts
- [ ] pnpm check passes; docker compose up --build and pnpm test pass
```
