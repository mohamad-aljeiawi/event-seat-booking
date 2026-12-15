# stack

`pnpm stack:env <slot>`: writes the root `.env` so this checkout (a git worktree) runs its own stack beside the others: compose project `event-seat-booking-<slot>` (its own containers, network, volumes and images) and host ports offset by `slot × 100` (slot 1: API 8180, web 3100, PostgreSQL 55532, Redis 56479). `docker compose`, `pnpm test` and `pnpm load` read the same file. `pnpm stack:env off` removes it: plain `docker compose up` then uses 8080 and 3000 again. See `docs/decisions/parallel-stacks.md`.
