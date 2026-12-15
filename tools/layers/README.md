# layers

Checks the layer rules from `CLAUDE.md` and the `core-rules`, `package-rules` and `app-rules` skills on every workspace member. It uses only Node built-ins and `typescript`, and runs from source with Node's type stripping: `pnpm layers`.

Members are the folders under `core/`, `packages/` and `apps/` that hold a `package.json`, plus `tests/`. Each declares its attributes in the `app` field of its `package.json`:

| Folder           | `app` field                                                    | Name              |
| ---------------- | -------------------------------------------------------------- | ----------------- |
| `core/<dir>`     | `{ "runtime": "everywhere" \| "server" }`                      | `@app/core-<dir>` |
| `packages/<dir>` | `{ "layer": <int >= 0>, "runtime": "everywhere" \| "server" }` | `@app/<dir>`      |
| `apps/<dir>`     | `{ "kind": "server" \| "web" }`                                | `@app/app-<dir>`  |
| `tests`          | none                                                           | `@app/tests`      |

| Id  | Rule                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L01 | A valid `app` field for the member's folder.                                                                                                                                                                                                      |
| L02 | The package name matches the folder.                                                                                                                                                                                                              |
| L03 | Every member has a `README.md`; core and packages have `src/index.ts` and exactly `"exports": { ".": "./src/index.ts" }`.                                                                                                                         |
| L04 | Direction: `apps`, `tests` → `packages` → `core`. Nothing depends on an app or on tests. A package depends only on lower layers.                                                                                                                  |
| L05 | An `everywhere` member, or a `web` app, depends on no `server` member.                                                                                                                                                                            |
| L06 | No server library (Node built-ins, `pg`, `kysely`, `ioredis`, `bullmq`, `@nestjs/*`) in `everywhere` members; none but the browser-safe ones in a `web` app; no framework (`@nestjs/*`, React, Next) in core or packages. Test files are skipped. |
| L07 | `@app/*` modules are imported through their door only, and declared in `package.json`.                                                                                                                                                            |
| L08 | Relative imports stay inside the member; in core and packages they end in `.ts`, `.tsx` or `.json`.                                                                                                                                               |
| L09 | `process.env` and `import.meta.env` only in `apps/<name>/src/setup.ts` and `tests/support/env.ts`.                                                                                                                                                |
| L10 | Apps never import `pg` or `kysely`: SQL lives in server packages.                                                                                                                                                                                 |
| L11 | No product word (`event`, `seat`, `hold`, `booking`, …) in core sources, in code or comments.                                                                                                                                                     |

The deny lists and product words live in `src/config.ts`. Exit codes: `0` clean, `1` violations, `2` no workspace.
