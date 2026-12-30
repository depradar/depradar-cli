import { normalizeName } from './names';

/** One requirement, as in `celery[redis]~=5.4 ; python_version > "3.10"`. */
export interface Requirement {
  name: string;
  extras: string[];
  /** The versions it accepts, as written. Empty for any. */
  range: string;
  /** Set for `name @ https://...`. */
  url?: string;
}

const NAME = String.raw`[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?`;
const REQUIREMENT = new RegExp(String.raw`^(${NAME})\s*(?:\[([^\]]*)\])?\s*(.*)$`);

/** Parses a requirement, or returns undefined for anything else, such as a path or a bare URL. */
export function parseRequirement(text: string): Requirement | undefined {
  const match = REQUIREMENT.exec(text.trim());
  if (!match) return undefined;
  const [, name, extras = '', rest] = match;
  const parsed = {
    name: normalizeName(name),
    extras: extras
      .split(',')
      .map((extra) => normalizeName(extra))
      .filter(Boolean),
  };
  if (rest.startsWith('@')) {
    // A marker after a URL has a space before its semicolon, because URLs can hold semicolons
    const url = rest.slice(1).trim().split(/\s+;/)[0].trim();
    return { ...parsed, range: '', url };
  }
  const range = rest
    .split(';')[0]
    .trim()
    .replace(/^\((.*)\)$/, '$1')
    .trim();
  return range === '' || /^(?:===|[<>=!~]=?)/.test(range) ? { ...parsed, range } : undefined;
}

/** The version a range pins, such as `1.4` for `==1.4`. Undefined when it allows more than one. */
export function exactVersion(range: string): string | undefined {
  const match = /^={2,3}\s*([^\s,*]+)$/.exec(range);
  return match?.[1];
}
