# Parallel stacks, one per worktree (task 02)

Several agents work at once, each in its own git worktree, and each needs a stack of its own to run the tests against. Compose reads `COMPOSE_PROJECT_NAME`, `API_PORT`, `WEB_PORT`, `POSTGRES_PORT` and `REDIS_PORT` from the environment or the root `.env`; `pnpm stack:env <slot>` (1 to 9) writes that file:

| Slot | Project                | API   | Web   | PostgreSQL | Redis |
| ---- | ---------------------- | ----- | ----- | ---------- | ----- |
| none | `event-seat-booking`   | 8080  | 3000  | 55432      | 56379 |
| 1    | `event-seat-booking-1` | 8180  | 3100  | 55532      | 56479 |
| _n_  | `event-seat-booking-n` | +100n | +100n | +100n      | +100n |

- The project name scopes containers, the network and the volumes, and names the images (`<project>-server:local`, `<project>-web:local`), so two worktrees never build over each other's image.
- `tests/support/env.ts` loads the same `.env` (variables already set win), so `pnpm test` and `pnpm load` reach the worktree's own stack.
- The API's CORS origin and the page's `PUBLIC_API_URL` follow the ports.
- With no `.env`, nothing changes: plain `docker compose up` serves 8080 and 3000, as the brief asks. `.env` is git-ignored, so a worktree's choice never reaches a commit.

**Why:** a stack per worktree is the only way parallel agents can run `docker compose up --build` and the tests without stopping or corrupting each other's. Variables with defaults keep the reviewer's one command unchanged.
