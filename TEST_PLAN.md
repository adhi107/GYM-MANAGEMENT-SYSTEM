# Verification plan

| Layer | Run | Coverage |
| --- | --- | --- |
| API | `uv run --project backend --locked python -m pytest backend/tests -q` | Roles, scope isolation, session rotation and revocation, feature denial, renewal and freeze, concurrent attendance and bookings, progress history, immutable payment retries and receipts, stock concurrency and notification idempotency |
| MongoDB | Set `FORMLINE_TEST_MONGO` to a dedicated development MongoDB URL before running API tests | The same assertions on MongoDB. The fixture creates and drops only databases with its generated `formline_test_` names |
| Web | `npm test` and `npm run build` | Currency, duration, date formatting, type checks and production bundle |
| Browser | `npx playwright install chromium`, then `npm run test:e2e` | Tenant provisioning and feature toggling, owner plan and member registration, member check-in, workout, check-out and measurement, owner reports, direct API restriction, captures at desktop, tablet and phone sizes, and sign-in bounds at 320, 360 and 390 px with mobile dock navigation |
| Mobile | `npm run typecheck:mobile`, then Expo export on Node 22 | Shared contracts and static native application bundle |
| Load | `k6 run scripts/load.js` | Intended for a dedicated seeded gym. Checks dashboard reads, search and attendance. Thresholds are acceptance targets |

Browser captures go into `.cache/verification`. Browser tests start their own API and Vite processes. Their seeded data lives in `.cache/e2e.sqlite3` by default.

Remaining manual gates include signed builds, camera and notification tests on physical devices, live Razorpay, restore drills, WCAG audit, and production load runs.

