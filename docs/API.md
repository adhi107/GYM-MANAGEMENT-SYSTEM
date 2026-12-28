# API conventions

The development gateway exposes Swagger at `/api/docs` and schema JSON at `/api/openapi.json`. Business routes start at `/api/v1`.

Web authentication uses `X-Formline-Client: web` and an HTTP-only refresh cookie. Native authentication uses `X-Formline-Client: native` with the rotating refresh token in the response body for secure device storage. Business requests carry the access token as an Authorization bearer token. Use the tenant code for gym login when the username appears in multiple workspaces.

Business requests pass member, plan, class or branch identifiers. The server derives tenant scope from the verified user and session. Platform routes accept a tenant code as the administrative target and require platform permission.

Validation responses include `detail`, optional field-level `errors`, and `request_id`. Responses carry `X-Request-ID`. Use `401` for invalid or expired sessions, `403` for permission or entitlement denial, `404` for unavailable records, and `409` for conflicts and repeated actions with different details.

Manual payments and expenses accept an idempotency key. Online callbacks resolve the server-recorded provider order ID. Attendance and class reservations use atomic mutation and return conflicts when capacity or session state prevents a transition. The member directory supports a bounded page size and offset. Binary CSV and PDF responses are streamed with attachment names.

The TypeScript client under `packages/api-client` shares typed core models across web and Expo. The shared request models are regenerated with `backend/scripts/generate_contract.py` and checked in CI. The schema remains authoritative for advanced validation and endpoint details.

