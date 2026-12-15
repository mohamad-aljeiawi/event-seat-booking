import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';

import {
  APP_SQL_DENY,
  CORE_DEPS,
  ENV_FILES,
  EVERYWHERE_DENY,
  LIBRARY_DENY,
  PACKAGE_ENTRY,
  PRODUCT_WORDS,
  RELATIVE_IMPORT_EXTENSION,
  WEB_DENY,
} from './config.ts';
import { lineAt, type Member } from './workspace.ts';

export interface Violation {
  rule: string;
  member: string;
  file: string;
  line: number;
  message: string;
  fix: string;
}

type Runtime = 'everywhere' | 'server';

interface Attributes {
  runtime?: Runtime;
  layer?: number;
  kind?: 'server' | 'web';
}

export function checkAll(root: string, members: readonly Member[]): Violation[] {
  const byName = new Map<string, Member>();
  for (const m of members) if (typeof m.manifest.name === 'string') byName.set(m.manifest.name, m);
  const attrs = new Map(members.map((m) => [m, attributes(m)]));
  const out: Violation[] = [];
  for (const m of members) {
    const v = (rule: string, file: string, line: number, message: string, fix: string): void => {
      out.push({ rule, member: m.dir, file, line, message, fix });
    };
    const pkg = `${m.dir}/package.json`;
    const a = attrs.get(m) ?? {};

    // L01: the `app` field.
    const appProblem = checkAppField(m);
    if (appProblem !== undefined)
      v('L01', pkg, m.manifest.lines.get('app') ?? 1, appProblem, appFieldHint(m));

    // L02: the name matches the folder.
    const expected = expectedName(m);
    if (m.manifest.name !== expected)
      v('L02', pkg, m.manifest.lines.get('name') ?? 1, `name must be "${expected}"`, 'rename it');

    // L03: required files and the single door.
    if (!existsSync(join(root, m.dir, 'README.md')))
      v('L03', m.dir, 1, 'missing README.md', 'add one sentence on what it is and its surface');
    if (m.folder === 'core' || m.folder === 'packages') {
      if (!existsSync(join(root, m.dir, 'src/index.ts')))
        v('L03', m.dir, 1, 'missing src/index.ts, the only door', 'add it');
      const exp = m.manifest.exports as Record<string, unknown> | undefined;
      if (exp === undefined || Object.keys(exp).length !== 1 || exp['.'] !== PACKAGE_ENTRY)
        v(
          'L03',
          pkg,
          m.manifest.lines.get('exports') ?? 1,
          `exports must be exactly { ".": "${PACKAGE_ENTRY}" }`,
          'fix the exports field',
        );
    }

    // L04 and L05: declared workspace dependencies.
    for (const [dep, line] of m.manifest.workspaceDeps) {
      const target = byName.get(dep);
      if (target === undefined) {
        v('L04', pkg, line, `${dep} is not a workspace member`, 'remove it');
        continue;
      }
      const problem = dependencyProblem(m, a, target, attrs.get(target) ?? {});
      if (problem !== undefined)
        v(problem.rule, pkg, line, `→ ${dep}: ${problem.message}`, problem.fix);
    }

    for (const s of m.sources) {
      const isTest = /\.test\.tsx?$/.test(s.file);
      for (const { specifier, line } of s.imports) {
        // L07: through the door, and declared.
        if (specifier.startsWith('@app/')) {
          const [scope, name, ...rest] = specifier.split('/');
          const door = `${scope}/${name}`;
          if (rest.length > 0)
            v('L07', s.file, line, `${specifier} reaches past the door`, `import from "${door}"`);
          else if (!m.manifest.workspaceDeps.has(door))
            v(
              'L07',
              s.file,
              line,
              `${door} is not declared in package.json`,
              'add it as "workspace:*"',
            );
          continue;
        }
        // L08: relative imports stay inside the member, with an extension in core/ and packages/.
        if (specifier.startsWith('.')) {
          const resolved = posix.normalize(posix.join(posix.dirname(s.file), specifier));
          if (!resolved.startsWith(`${m.dir}/`))
            v(
              'L08',
              s.file,
              line,
              `${specifier} leaves ${m.dir}`,
              'import the other member through its door',
            );
          else if (
            (m.folder === 'core' || m.folder === 'packages') &&
            !RELATIVE_IMPORT_EXTENSION.test(specifier)
          )
            v('L08', s.file, line, `${specifier} has no .ts extension`, `write "${specifier}.ts"`);
          continue;
        }
        // L06: libraries that break the member's runtime or layer.
        if (!isTest && (a.runtime === 'everywhere' || a.kind === 'web')) {
          const deny = a.kind === 'web' ? WEB_DENY : EVERYWHERE_DENY;
          if (matches(specifier, deny))
            v(
              'L06',
              s.file,
              line,
              `${specifier} does not run ${a.kind === 'web' ? 'in the browser' : 'everywhere'}`,
              'move this code to a server member',
            );
        }
        if ((m.folder === 'core' || m.folder === 'packages') && matches(specifier, LIBRARY_DENY))
          v(
            'L06',
            s.file,
            line,
            `${specifier} is a framework; frameworks live in apps/`,
            'keep the framework in the app and pass plain values down',
          );
        // L10: SQL lives in server packages.
        if (m.folder === 'apps' && matches(specifier, APP_SQL_DENY))
          v(
            'L10',
            s.file,
            line,
            `apps never import ${specifier}: SQL lives in server packages`,
            'move the query to the package that owns it',
          );
      }

      // L09: environment variables only in the composition roots.
      if (!ENV_FILES.some((re) => re.test(s.file))) {
        for (const match of s.text.matchAll(/\b(process\.env|import\.meta\.env)\b/g))
          v(
            'L09',
            s.file,
            lineAt(s.text, match.index),
            `${match[1]} read outside setup.ts`,
            "read it in the app's src/setup.ts and pass the value down",
          );
      }

      // L11: core/ knows nothing of the product.
      if (m.folder === 'core') {
        for (const match of s.text.matchAll(/[A-Za-z_]+/g)) {
          const words = match[0]
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .toLowerCase()
            .split(/[\s_]+/);
          const word = words.find((w) => PRODUCT_WORDS.includes(w));
          if (word !== undefined)
            v(
              'L11',
              s.file,
              lineAt(s.text, match.index),
              `product word "${word}" in core/`,
              'move product knowledge to packages/',
            );
        }
      }
    }
  }
  return out.sort(
    (x, y) => x.member.localeCompare(y.member) || x.file.localeCompare(y.file) || x.line - y.line,
  );
}

function attributes(m: Member): Attributes {
  const app = (m.manifest.app ?? {}) as Record<string, unknown>;
  if (m.folder === 'tests') return { runtime: 'server' };
  if (m.folder === 'apps') {
    const kind = app.kind === 'web' ? 'web' : 'server';
    return { kind, runtime: kind === 'web' ? 'everywhere' : 'server' };
  }
  const runtime = app.runtime === 'everywhere' ? 'everywhere' : 'server';
  return m.folder === 'packages' ? { runtime, layer: Number(app.layer) } : { runtime };
}

function checkAppField(m: Member): string | undefined {
  const app = m.manifest.app;
  if (m.folder === 'tests') return app === undefined ? undefined : 'tests takes no "app" field';
  if (typeof app !== 'object' || app === null) return 'missing "app" field';
  const record = app as Record<string, unknown>;
  const allowed =
    m.folder === 'apps' ? ['kind'] : m.folder === 'packages' ? ['layer', 'runtime'] : ['runtime'];
  const unknown = Object.keys(record).find((k) => !allowed.includes(k));
  if (unknown !== undefined) return `unknown key "${unknown}" in "app"`;
  if (m.folder === 'apps')
    return record.kind === 'server' || record.kind === 'web'
      ? undefined
      : '"kind" must be "server" or "web"';
  if (record.runtime !== 'everywhere' && record.runtime !== 'server')
    return '"runtime" must be "everywhere" or "server"';
  if (m.folder === 'packages' && !(Number.isInteger(record.layer) && (record.layer as number) >= 0))
    return '"layer" must be an integer >= 0';
  return undefined;
}

function appFieldHint(m: Member): string {
  if (m.folder === 'apps') return 'set "app": { "kind": "server" | "web" }';
  if (m.folder === 'packages')
    return 'set "app": { "layer": N, "runtime": "everywhere" | "server" }';
  if (m.folder === 'core') return 'set "app": { "runtime": "everywhere" | "server" }';
  return 'remove the "app" field';
}

function expectedName(m: Member): string {
  if (m.folder === 'core') return `@app/core-${m.base}`;
  if (m.folder === 'apps') return `@app/app-${m.base}`;
  if (m.folder === 'tests') return '@app/tests';
  return `@app/${m.base}`;
}

function dependencyProblem(
  from: Member,
  fa: Attributes,
  to: Member,
  ta: Attributes,
): { rule: string; message: string; fix: string } | undefined {
  if (to.folder === 'apps' || to.folder === 'tests')
    return {
      rule: 'L04',
      message: `nothing depends on ${to.folder === 'apps' ? 'an app' : 'tests'}`,
      fix: 'move the shared code down to a package',
    };
  if (from.folder === 'core') {
    if (to.folder !== 'core' || !(CORE_DEPS[from.base] ?? []).includes(to.base))
      return {
        rule: 'L04',
        message: 'core/ depends on nothing in the workspace but the core members CORE_DEPS allows',
        fix: 'inject it instead',
      };
  }
  if (
    from.folder === 'packages' &&
    to.folder === 'packages' &&
    !((ta.layer ?? 0) < (fa.layer ?? 0))
  )
    return {
      rule: 'L04',
      message: `packages depend only on lower layers (${from.base}=${fa.layer}, ${to.base}=${ta.layer})`,
      fix: 'move the shared code down, or change the layer numbers',
    };
  if (fa.runtime === 'everywhere' && ta.runtime === 'server')
    return {
      rule: 'L05',
      message: `${from.folder === 'apps' ? 'a web app' : 'an everywhere member'} cannot use a server member`,
      fix: 'split the part that runs everywhere into its own package',
    };
  return undefined;
}

function matches(specifier: string, patterns: readonly string[]): boolean {
  return patterns.some((p) =>
    p.endsWith('*')
      ? specifier.startsWith(p.slice(0, -1))
      : specifier === p || specifier.startsWith(`${p}/`),
  );
}
