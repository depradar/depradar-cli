import fs from 'fs';
import { parse } from 'smol-toml';
import { assertNoMergeConflicts } from '../mergeConflicts';
import { errorMessage } from '@/utils/errorMessage';

type Table = Record<string, unknown>;

export const isTable = (value: unknown): value is Table =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
export const asTable = (value: unknown): Table => (isTable(value) ? value : {});
export const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const asString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
export const strings = (value: unknown): string[] => asList(value).filter((item) => typeof item === 'string');

/** Parses a TOML file, naming it in the error. */
export function readToml(file: string, name: string): Table {
  const content = fs.readFileSync(file, 'utf8');
  assertNoMergeConflicts(content, name);
  try {
    return parse(content);
  } catch (error) {
    throw new Error(`Could not parse ${name}: ${errorMessage(error).split('\n')[0]}`, {
      cause: error,
    });
  }
}
