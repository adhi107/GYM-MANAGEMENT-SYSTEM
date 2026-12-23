# Database schema

MongoDB stores declared document collections in the Formline database. Runtime initialization creates missing collections, a basic JSON Schema requiring string document and tenant IDs, and indexes. `tenant_id + id` is unique in each collection. Branch/time indexes and member/time indexes support scoped lookups. Refresh sessions include a MongoDB TTL date.

| Record family | Principal fields and invariants |
| --- | --- |
| Global platform | `tenants`, `platform_plans`, and provider order lookups in the reserved platform partition |
| Tenant configuration | `branches`, `roles`, `tenant_subscriptions`, `tenant_feature_overrides`, settings |
| Identity | `users` with Argon2id hash, role and member binding; `refresh_sessions` with hashed refresh secret, user, expiry and revocation |
| Memberships | `members`, `membership_plans`, `memberships` as per-member term aggregates, and `membership_events` |
| Attendance | `attendance_sessions` per member, with dated sessions, verified minute counts, and corrections audited separately |
| Training | `body_measurements`, `workout_plans`, `workout_sessions`, `trainer_sessions`, `classes`, `wellness_logs` |
| Commerce | `payments`, `payment_orders`, `invoices`, `expenses` and `payroll`. Prices and totals use integer minor units |
| Operations | `inventory_products` with movement history, `equipment`, `lockers`, `leads`, `notifications`, `notification_templates` and `background_jobs` |
| Governance | `consent_records` and `audit_logs` record data access and important mutations |

Additional collections are initialized for planned modules. Creating a collection does not enable a workflow. A future migration must split high-volume per-member aggregates into bounded documents and add indexed server-side pagination. Larger documents and video belong in private object storage when those workflows are built.

