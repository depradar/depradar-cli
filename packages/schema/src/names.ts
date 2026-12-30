import { z } from 'zod';

/** Path of the project at the root of the Git repository. */
export const ROOT_PROJECT_PATH = '.';

/**
 * Repository and branch names are shown in URLs with `/` written as `:`, next to pages that start with `~`. Git allows
 * neither character in a branch name, and Git hosts don't use `:` in a repository path, so only labels typed by hand
 * are ever refused.
 */
const urlName = (what: string) =>
  z
    .string()
    .min(1)
    .max(500)
    .refine((name) => !name.includes(':'), `A ${what} name can't contain a colon`)
    .refine((name) => !['~', '.', '..'].includes(name), {
      error: (issue) => `"${issue.input}" can't be a ${what} name`,
    });

/**
 * The repository's path on its Git host, such as `acme/api` or `group/subgroup/project`. It identifies the repository
 * within the team, ignoring case, so it must be the same on every scan.
 */
export const repositoryNameSchema = urlName('repository');
export const branchNameSchema = urlName('branch');

/** A folder relative to the root of the Git repository, with forward slashes, or `.` for the root. */
export const projectPathSchema = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (path) =>
      path === ROOT_PROJECT_PATH ||
      path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..'),
    'A project path must be relative to the root of the repository',
  )
  .refine((path) => !path.includes('\\'), 'A project path must use forward slashes');
