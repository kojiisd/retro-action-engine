/**
 * The small part of semantic versions a save needs (ADR-0027): `x.y.z` versions, and ranges of
 * comparators (`>=`, `>`, `<=`, `<`, `=`) separated by spaces, all of which must hold. No other
 * syntax (no `^`, `~`, `||`, prereleases): a pack's `saveCompat` is checked at load.
 */

type Version = readonly [number, number, number];
type Op = '>=' | '>' | '<=' | '<' | '=';

function parseVersion(text: string): Version | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return m === null ? undefined : [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d;
  }
  return 0;
}

/** The comparators of a range, or undefined when it is not in the syntax above. */
export function parseRange(range: string): Array<readonly [Op, Version]> | undefined {
  const parts = range.trim().split(/\s+/);
  if (parts.length === 0 || parts[0] === '') return undefined;
  const out: Array<readonly [Op, Version]> = [];
  for (const part of parts) {
    const m = /^(>=|<=|>|<|=)?(.+)$/.exec(part);
    const version = m === null ? undefined : parseVersion(m[2] as string);
    if (m === null || version === undefined) return undefined;
    out.push([(m[1] ?? '=') as Op, version]);
  }
  return out;
}

/** Whether `version` is in `range` (false when either does not parse). */
export function satisfiesRange(version: string, range: string): boolean {
  const v = parseVersion(version);
  const comparators = parseRange(range);
  if (v === undefined || comparators === undefined) return false;
  return comparators.every(([op, bound]) => {
    const c = compare(v, bound);
    return op === '>='
      ? c >= 0
      : op === '>'
        ? c > 0
        : op === '<='
          ? c <= 0
          : op === '<'
            ? c < 0
            : c === 0;
  });
}
