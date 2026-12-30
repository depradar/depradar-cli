import { z } from 'zod';

/**
 * Every non-2xx response from the public API (`/v1`). `message` is for people;
 * `code` is stable, so programs can branch on it. New codes may be added.
 */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
