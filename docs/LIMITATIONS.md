# Known limitations and integration prerequisites

- Razorpay order creation and signed capture are implemented. A public gateway endpoint, provider credentials, hosted payment UI, reconciliation, refunds and GST invoices remain open. Local checkout and duplicate-capture behavior are covered with the built-in mock.
- Redis supports distributed rate limiting and Celery brokering. Cache invalidation for analytics and entitlements, resilient outbox delivery, queues for financial reconciliation and a failed-job recovery console remain open.
- MinIO and Mailpit are infrastructure services. Private uploads, signed URLs, malware scanning, email recovery, OTP and MFA require application work. SMS, WhatsApp, production email and push sending require providers. Native push registration is present.
- Current gym workflows cover the operations listed in the feature matrix. Complex billing, configurable staff shifts and payroll, full POS, richer asset maintenance, biometric/NFC device adapters, programme scheduling, waitlists, menu and dietary planning, referral campaigns, advanced AI, and franchise reporting remain open.
- Aggregate records and service-side filtering suit local demonstrations and implementation testing. Production workloads need bounded storage, query-specific aggregation, indexed pagination, quotas enforced across concurrent requests, safe transactional provisioning, and load measurements.
- The client offers a public gym catalogue and trial intake. Public photo galleries and public membership registration, tenant domains and per-tenant languages need further work.
- Mobile workflows were built as native Expo screens. Signing and store deployment require the owning organization’s app identifiers, keys, store accounts and device-language testing. Read caching and offline queued writes require their own per-workflow design. The web PWA displays an offline state.
- Tenant deletion requests enter a private work queue for review. A retained-data decision and account purge runbook are required before exposing a deletion service publicly.

