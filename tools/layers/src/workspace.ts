import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

import { MEMBER_FOLDERS, SKIPPED_DIRS, SOURCE_FILE, type Folder } from './config.ts';

export interface Import {
  specifier: string;
  line: number;
}

export interface Source {
  /** Path from the root, POSIX separators. */
  file: string;
  text: string;
  imports: Import[];
}

export interface Manifest {
  name?: unknown;
  app?: unknown;
  exports?: unknown;
  /** Every `@app/*` dependency declared in dependencies, devDependencies or peerDependencies. */
  workspaceDeps: Map<string, number>;
  /** Line of each top-level key, for error locations. */
  lines: Map<string, number>;
}

export interface Member {
  /** `packages/booking`, or `tests` for the tests member. */
  dir: string;
  folder: Folder;
  /** `booking`; `tests` for the tests member. */
  base: string;
  manifest: Manifest;
  sources: Source[];
}

export function loadWorkspace(root: string): Member[] {
  const members: Member[] = [];
  for (const folder of MEMBER_FOLDERS) {
    const dirs =
      folder === 'tests'
        ? existsSync(join(root, 'tests', 'package.json'))
          ? ['tests']
          : []
        : listDirs(join(root, folder)).map((base) => `${folder}/${base}`);
    for (const dir of dirs) {
      if (!existsSync(join(root, dir, 'package.json'))) continue;
      members.push({
        dir,
        folder,
        base: folder === 'tests' ? 'tests' : dir.slice(folder.length + 1),
        manifest: readManifest(join(root, dir, 'package.json')),
        sources: listSources(root, dir).map((file) => {
          const text = readFileSync(join(root, file), 'utf8');
          return { file, text, imports: extractImports(text) };
        }),
      });
    }
  }
  return members;
}

function listDirs(path: string): string[] {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function listSources(root: string, dir: string): string[] {
  const files: string[] = [];
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) walk(child);
      } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        files.push(child);
      }
    }
  };
  walk(dir);
  return files.sort();
}

function readManifest(path: string): Manifest {
  const text = readFileSync(path, 'utf8');
  const json = JSON.parse(text) as Record<string, unknown>;
  const lines = new Map<string, number>();
  text.split('\n').forEach((line, index) => {
    const key = /^ {2}"([^"]+)":/.exec(line)?.[1];
    if (key !== undefined && !lines.has(key)) lines.set(key, index + 1);
  });
  const workspaceDeps = new Map<string, number>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = json[field];
    if (typeof deps !== 'object' || deps === null) continue;
    for (const name of Object.keys(deps)) {
      if (!name.startsWith('@app/')) continue;
      const line = text.split('\n').findIndex((l) => l.includes(`"${name}"`)) + 1;
      workspaceDeps.set(name, line);
    }
  }
  return { name: json.name, app: json.app, exports: json.exports, workspaceDeps, lines };
}

/** Every module specifier: static and dynamic imports, re-exports, `require`. Comments never count. */
function extractImports(text: string): Import[] {
  const { importedFiles } = ts.preProcessFile(text, true, true);
  return importedFiles.map((ref) => ({ specifier: ref.fileName, line: lineAt(text, ref.pos) }));
}

export function lineAt(text: string, pos: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < pos; i = text.indexOf('\n', i + 1)) line++;
  return line;
}
