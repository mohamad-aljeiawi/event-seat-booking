import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * `pnpm stack:env <slot>` writes the root `.env` for an isolated stack: its own compose project
 * (containers, network, volumes, images) and its own host ports, offset by slot × 100. Docker
 * Compose, the tests and the load script all read that file. `pnpm stack:env off` removes it,
 * back to the defaults (8080, 3000, 55432, 56379).
 */
const DEFAULT_PORTS = { API_PORT: 8080, WEB_PORT: 3000, POSTGRES_PORT: 55432, REDIS_PORT: 56379 };
const MAX_SLOT = 9;

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
const arg = process.argv[2];

if (arg === 'off') {
  if (existsSync(envFile)) rmSync(envFile);
  console.log('stack: .env removed; docker compose uses the defaults (API 8080, web 3000)');
} else if (arg !== undefined && /^[1-9]$/.test(arg) && Number(arg) <= MAX_SLOT) {
  const slot = Number(arg);
  const lines = [
    '# Written by `pnpm stack:env`: an isolated stack for this worktree. `pnpm stack:env off` removes it.',
    `COMPOSE_PROJECT_NAME=event-seat-booking-${slot}`,
    ...Object.entries(DEFAULT_PORTS).map(([name, port]) => `${name}=${port + slot * 100}`),
  ];
  writeFileSync(envFile, `${lines.join('\n')}\n`);
  console.log(lines.slice(1).join('\n'));
} else {
  console.error(`usage: pnpm stack:env <1-${MAX_SLOT}> | off`);
  process.exitCode = 1;
}
