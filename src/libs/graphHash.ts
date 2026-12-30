import { createHash } from 'crypto';
import { LanguageGraph } from '@depradar/schema';

/** The value with object keys in a fixed order, so that equal graphs always give the same text. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const sorted: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (item !== undefined) sorted[key] = canonical(item);
  }
  return sorted;
}

/** Identifies a graph's contents, so that the server can say it already has them. Expects sorted lists. */
export function hashGraph(graph: LanguageGraph): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(graph)))
    .digest('hex');
}
