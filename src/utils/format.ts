import { ROOT_PROJECT_PATH } from '@depradar/schema';

/** A project's path, for people. */
export const displayPath = (path: string): string => (path === ROOT_PROJECT_PATH ? '(root)' : path);

/** The first few of a list, and how many more there are. */
export function listFirst(items: (string | number)[], limit: number): string {
  const listed = items.slice(0, limit).join(', ');
  return items.length > limit ? `${listed} and ${items.length - limit} more` : listed;
}
