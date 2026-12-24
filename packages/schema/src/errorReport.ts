import { z } from 'zod';
import { CiProviderCode, PackageManager, ScanErrorCode, UnsupportedPackageManager } from './enums';

/**
 * Body of `POST /v1/error-reports`: a scan that failed before it could be uploaded. The CLI only sends one when the
 * user has agreed to it.
 *
 * Every field except `cliVersion` is a fixed code, so a report can't carry a path, a name or an error message. Keep it
 * that way when adding fields. Unknown fields and codes are rejected, so the server needs the new schema before a CLI
 * that sends them is released.
 */
export const errorReportCreateRequestSchema = z
  .object({
    error: z.enum(ScanErrorCode),
    /** The package manager whose lockfile was being read. Set once a supported lockfile has been found. */
    packageManager: z.enum(PackageManager).optional(),
    /** What the project seems to use instead, when it has no supported lockfile. */
    unsupportedPackageManager: z.enum(UnsupportedPackageManager).optional(),
    /** Left out when the scan didn't run in CI. */
    ciProvider: z.enum(CiProviderCode).optional(),
    cliVersion: z.string().max(64).regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
  })
  .strict();

export type ErrorReportCreateRequest = z.infer<typeof errorReportCreateRequestSchema>;
