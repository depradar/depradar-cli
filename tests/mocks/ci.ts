import { CI_PROVIDERS } from '@/libs/ciProviders';

/**
 * Sets or unsets `CI`, and hides the provider these tests may themselves be running on. `jest.restoreAllMocks` undoes
 * both.
 */
export function mockCi(value: string | undefined): void {
  const env = { ...process.env, CI: value };
  if (value === undefined) delete env.CI;
  jest.replaceProperty(process, 'env', env);
  for (const provider of CI_PROVIDERS) jest.spyOn(provider, 'detect').mockReturnValue(false);
}
