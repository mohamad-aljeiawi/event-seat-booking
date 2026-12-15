import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The stack's ports come from the root .env when `pnpm stack:env` wrote one (an isolated stack in
// a worktree); variables already set win over the file.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const port = (name: string, fallback: number): string => process.env[name] ?? String(fallback);

/** Where the services `docker compose up` started are reached from this machine. */
export const env = {
  webUrl: process.env.WEB_URL ?? `http://localhost:${port('WEB_PORT', 3000)}`,
  apiUrl: process.env.API_URL ?? `http://localhost:${port('API_PORT', 8080)}`,
  databaseUrl:
    process.env.DATABASE_URL ??
    `postgres://booking:booking@localhost:${port('POSTGRES_PORT', 55432)}/booking`,
  redisUrl: process.env.REDIS_URL ?? `redis://localhost:${port('REDIS_PORT', 56379)}`,
};
