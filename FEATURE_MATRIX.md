# Feature implementation and verification

Statuses follow the project brief. A tested flow has an automated assertion or a recorded runtime check. Other scope within a module appears in a separate row.

| Feature | Status | Evidence or scope |
| --- | --- | --- |
| Argon2id passwords, rotating refresh and revocation | Tested | API tests for hashing, rotation and session revocation |
| Temporary password change and four seeded portals | Tested | API and core browser workflows |
| Tenant isolation, branch checks and scoped export | Tested | Cross-tenant list, read, edit, archive, export and module tests |
| Tenant provisioning, subscriptions and feature overrides | Tested | Platform API, expiry, audit and direct request denial |
| Custom roles, branch assignments and staff accounts | Implemented | Workspace API and settings |
| Owner and member dashboards | Implemented | Live calculations over seeded database records |
| Member CRUD and CSV export | Tested | Core API and browser flows |
| CSV import and partial row results | Implemented | Member directory and validated API |
| Membership assignment, renewal and freeze | Tested | Local dates, historical terms and overlap protection |
| Attendance check-in/out, confirmed time and duplicate protection | Tested | API and browser flows |
| QR generation, attendance correction and occupancy stream | Implemented | Scoped endpoints and web QR display |
| Progress history, original weight and consent boundaries | Tested | History, baseline, trainer access and member workflow |
| Workouts and assigned plans | Tested | Workout logging, seeded plan and trainer UI |
| Classes and concurrency-safe reservations | Tested | Only one of two parallel bookings fills the last seat |
| Training appointments, assets, lockers, lead pipeline and wellness logs | Implemented | Working API and web service screens |
| Stock movement consistency | Tested | Concurrent sale decrement and zero-stock protection |
| POS, supplier purchasing, staffing rules and payroll export | Not started | Gross payroll entry and inventory adjustment are available |
| Ledger, expenses, cash summary and PDF receipts | Tested | Financial arithmetic, PDF content, duplicate protection and browser workflows |
| Local checkout and duplicate captures | Tested | Concurrent captures create one payment and one renewal |
| Razorpay orders and webhook adapter | Implemented | Live provider and hosted checkout prerequisites in limitations |
| Live Razorpay transactions, push delivery, SMS and WhatsApp | Blocked by external dependency | Requires provider accounts, credentials, configuration and integration completion |
| In-app renewal scheduling and delivery idempotency | Tested | Worker function and user read status |
| Public gym catalogue and trial request | Implemented | Entitlement-gated public pages and lead capture |
| Native Expo source, secure token storage, QR scanner and app links | Implemented | Type check and native bundle validation |
| Signed Android and iOS builds, store release and device QA | Blocked by external dependency | Signing accounts, target identifiers and device validation |
| Redis rate limiting and Celery configuration | Implemented | Compose and worker integration |
| Nginx, MinIO, monitoring, backups and CI workflows | Implemented | Configuration, scripts and operational docs |
| Private uploads, file ACLs and malware scanning | Not started | MinIO infrastructure exists |
| SMTP recovery, OTP and MFA | Not started | Password change and session management exist |
| Advanced class/membership rules, tax handling and refunds | In progress | Basic assignment, class capacity and payment workflows exist |
| Descriptive occupancy analytics | Implemented | Aggregated over stored attendance |
| LLM features, forecasts, franchise analytics and custom domains | Not started | Initial analytics and branding exist |
| Capacity benchmarking and production operations | In progress | Load tool and release checklist exist |

See [verification report](docs/VERIFICATION.md) and [known limitations](docs/LIMITATIONS.md).

