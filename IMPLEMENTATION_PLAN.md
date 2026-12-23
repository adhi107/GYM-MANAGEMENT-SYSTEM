# Implementation plan

| Phase | Delivered foundation | Remaining work |
| --- | --- | --- |
| Foundation | Repository, lockfiles, async MongoDB, local persistent storage, signup provisioning, sessions, permissions, branding, entitlements and Compose | Migration runner, transactional provisioning and hardened production network |
| Core operations | Owner and member dashboards, member records, plans, renewals, freezes, attendance and QR, workouts, progress, class capacity | Rich onboarding, schedule and membership rules, finer filtering and large-data pagination |
| Financial operations | Cash ledger, PDF receipts, report ranges, mock checkout, Razorpay order and webhook adapter, in-app renewal jobs | Hosted checkout, tax accounting, refunds, installments, reconciliation and finance job queues |
| Advanced operations | Trainer views and booking, inventory adjustments, equipment, lockers, leads, gross payroll entries, wellness and notifications | POS, shift and payroll rules, asset service history, customer campaigns and richer booking policies |
| Mobile | Native Expo screens with secure refresh storage, QR, deep linking, biometrics and push registration | Store signing, device testing, offline mutation policy and full feature parity |
| Commercialization | Dynamic platform plans, workspace creation, suspension, overrides, branch and member limits, public catalogue and trial intake | Subscription collection, usage quotas, franchise rollups, custom domains and billing operations |
| Enterprise | Observability hooks, CI, verification scripts, operational documentation and descriptive analytics | Load benchmarks, external security review, scaling changes, backup drills, and optional LLM features |

Core verification is defined in [TEST_PLAN.md](TEST_PLAN.md). Use [FEATURE_MATRIX.md](FEATURE_MATRIX.md) for current status.

