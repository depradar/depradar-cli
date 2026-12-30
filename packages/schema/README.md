# @depradar/schema

Zod schemas and TypeScript types for the request and response bodies of the DepRadar public API (`https://api.depradar.com/v1`). The
[DepRadar CLI](https://github.com/depradar/depradar-cli) and the DepRadar server both use them, so the two sides
can't drift apart.

```ts
import { scanCreateRequestSchema, type ScanCreateRequest } from '@depradar/schema';

const body: ScanCreateRequest = scanCreateRequestSchema.parse(input);
```

A scan is a few requests:

1. `POST /v1/scans` lists the projects found, with a hash of each one's packages. The answer says which to send.
2. `POST /v1/scans/{id}/projects` sends the packages of one project.
3. `GET /v1/scans/{id}/issues` answers with the vulnerabilities, once every project has been checked.

`zod` (v4) is a peer dependency.

## Compatibility

Released CLI versions keep running in CI pipelines indefinitely, so the request schema only changes in
backwards-compatible ways: new fields are optional, and existing fields are never removed or tightened. Responses can gain
fields too, so ignore ones you don't know.

Every non-2xx response matches `apiErrorSchema`: `{ "error": { "code": "...", "message": "..." } }`. Programs should
branch on `code`, which never changes once released; new codes may be added.
