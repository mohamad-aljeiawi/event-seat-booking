import { builtinModules } from 'node:module';

/** Workspace folders whose members are checked. `tests` is a single member, not a folder of them. */
export const MEMBER_FOLDERS = ['core', 'packages', 'apps', 'tests'] as const;
export type Folder = (typeof MEMBER_FOLDERS)[number];

/** Folders never scanned for sources, at any depth. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set([
  'node_modules',
  'dist',
  '.next',
  'coverage',
]);

export const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** L08: what a relative import in core/ or packages/ must end in, so every runtime resolves it. */
export const RELATIVE_IMPORT_EXTENSION = /\.(ts|tsx|json)$/;

/** L03: the only `exports` a core/ or packages/ member may declare. */
export const PACKAGE_ENTRY = './src/index.ts';

/** L09: the only files that may read environment variables, by path from the root. */
export const ENV_FILES = [/^apps\/[^/]+\/src\/setup\.ts$/, /^tests\/support\/env\.ts$/];

// Module patterns: a pattern ending in `*` matches by prefix; any other matches the module and
// its subpaths (`next` matches `next/link`).

const NODE_BUILTINS = [
  'node:*',
  ...builtinModules.filter((name) => !name.startsWith('_') && !name.startsWith('node:')),
];

/** Libraries that only run on a server: database, Redis, queue, the HTTP framework. */
const SERVER_LIBRARIES = ['pg', 'kysely', 'ioredis', 'bullmq', '@nestjs/*'];

const UI_LIBRARIES = ['react', 'react-dom', 'next'];

/** L06: modules a member with runtime `everywhere`, or a `web` app, must not import. */
export const EVERYWHERE_DENY = [...NODE_BUILTINS, ...SERVER_LIBRARIES, ...UI_LIBRARIES];
export const WEB_DENY = [...SERVER_LIBRARIES];

/** L06: modules no core/ or packages/ member may import: frameworks belong to apps. */
export const LIBRARY_DENY = ['@nestjs/*', ...UI_LIBRARIES];

/** L10: SQL lives in server packages. Apps never reach the database driver or builder. */
export const APP_SQL_DENY = ['pg', 'kysely'];

/**
 * L11: product words that must never appear in core/ sources. Add a word whenever the product
 * gains a new domain noun.
 */
export const PRODUCT_WORDS = [
  'event',
  'events',
  'seat',
  'seats',
  'hold',
  'holds',
  'booking',
  'bookings',
  'waitlist',
  'section',
  'sections',
  'offer',
  'offers',
  'venue',
];

/** L04: the only allowed core → core dependencies, by folder name. */
export const CORE_DEPS: Readonly<Record<string, readonly string[]>> = {
  db: [],
};
