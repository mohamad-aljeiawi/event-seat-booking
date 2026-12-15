/** Enum types as the migrations leave them: type name → values in order. */
export type EnumTypes = Map<string, string[]>;

export interface Finding {
  file: string;
  message: string;
}

const UPPERCASE = /^[A-Z][A-Z0-9_]*$/;

/** Replays every `create type … as enum`, `alter type … add value | rename value` and `drop type`. */
export function replay(files: readonly { name: string; sql: string }[]): {
  types: EnumTypes;
  findings: Finding[];
} {
  const types: EnumTypes = new Map();
  const findings: Finding[] = [];
  for (const { name, sql } of files) {
    const text = stripComments(sql);
    for (const statement of text.split(';')) {
      const s = statement.trim().replace(/\s+/g, ' ');
      let m: RegExpExecArray | null;
      if ((m = /^create type (\w+) as enum \((.*)\)$/i.exec(s))) {
        types.set(m[1]!.toLowerCase(), literals(m[2]!));
      } else if (
        (m =
          /^alter type (\w+) add value (?:if not exists )?'([^']*)'(?: (before|after) '([^']*)')?$/i.exec(
            s,
          ))
      ) {
        const values = types.get(m[1]!.toLowerCase());
        if (values === undefined) {
          findings.push({ file: name, message: `alter type ${m[1]}: no such enum type` });
          continue;
        }
        if (values.includes(m[2]!)) continue;
        const anchor = m[4] === undefined ? -1 : values.indexOf(m[4]);
        const at =
          anchor === -1 ? values.length : m[3]!.toLowerCase() === 'before' ? anchor : anchor + 1;
        values.splice(at, 0, m[2]!);
      } else if ((m = /^alter type (\w+) rename value '([^']*)' to '([^']*)'$/i.exec(s))) {
        const values = types.get(m[1]!.toLowerCase()) ?? [];
        const i = values.indexOf(m[2]!);
        if (i !== -1) values[i] = m[3]!;
      } else if ((m = /^drop type (?:if exists )?(\w+)/i.exec(s))) {
        types.delete(m[1]!.toLowerCase());
      }
      // A fixed set of values must be an enum type, never text with a list check.
      for (const check of s.matchAll(/\bcheck \(\s*\(?\s*(\w+)\s+in\s*\(\s*'/gi))
        findings.push({
          file: name,
          message: `column "${check[1]}" checks a list of text values: make it a native enum type`,
        });
    }
  }
  for (const [type, values] of types)
    for (const value of values)
      if (!UPPERCASE.test(value))
        findings.push({
          file: 'migrations',
          message: `enum ${type}: value '${value}' is not UPPERCASE`,
        });
  return { types, findings };
}

/** Differences between the migrations' enum types and the TypeScript ones. */
export function compare(
  fromSql: EnumTypes,
  fromTs: Readonly<Record<string, readonly string[]>>,
): string[] {
  const problems: string[] = [];
  for (const [type, values] of fromSql) {
    const ts = fromTs[type];
    if (ts === undefined) problems.push(`enum ${type} is in the migrations but not in DB_ENUMS`);
    else if (ts.join(',') !== values.join(','))
      problems.push(
        `enum ${type}: migrations have [${values.join(', ')}], DB_ENUMS has [${ts.join(', ')}]`,
      );
  }
  for (const type of Object.keys(fromTs))
    if (!fromSql.has(type))
      problems.push(`enum ${type} is in DB_ENUMS but no migration creates it`);
  return problems;
}

function literals(list: string): string[] {
  return [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
}

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}
