# @depradar/schema

Zod schemas and TypeScript types for the request and response bodies of the DepRadar ingest API. The
[DepRadar CLI](https://github.com/depradar/depradar-cli) and the DepRadar server both use them, so the two sides
can't drift apart.

```ts
import { snapshotCreateRequestSchema, type SnapshotCreateRequest } from '@depradar/schema';

const body: SnapshotCreateRequest = snapshotCreateRequestSchema.parse(input);
```

`zod` (v4) is a peer dependency.

## Compatibility

Released CLI versions keep running in CI pipelines indefinitely, so the request schema only changes in
backwards-compatible ways: new fields are optional, and existing fields are never removed or tightened.
