# Verification report

## Verified locally

- All eight FastAPI tests passed on SQLite, standalone MongoDB 8.2, and a single-member MongoDB 8.2 replica set. They exercised password hashing, access expiry, session rotation and revocation, tenant/branch isolation, CSV workflows, entitlement changes, attendance, memberships, progress, stock, class reservations, payment capture, PDF receipts and in-app renewals.
- The React production build succeeded. Three Vitest formatting tests passed. The browser passed gym provisioning, member onboarding, attendance, workouts, measurement history, finance, and module denial through both the interface and API.
- Chromium screenshots were captured and inspected at 1440 px, 820 px and 390 px. The phone sign-in was verified at 320, 360 and 390 px with the optional workspace field open. The bottom tabs, Escape dismissal of the navigation drawer, and card-based attendance were also verified.
- Expo TypeScript checking passed. Metro exported both Android and iOS Hermes bundles with Node 22.22.
- The OpenAPI request contracts were generated with `backend/scripts/generate_contract.py`. The CI workflow checks the generated file for drift.

Browser captures are saved under `.cache/verification`, including `login-phone.png`, `owner-phone.png`, and `attendance-phone.png`.

## External and production checks

The host's Docker daemon and Compose command were unavailable. Full-stack Compose boot, Nginx live proxying, Redis-backed Celery delivery, live monitoring and restore drills remain unverified here. The local API and browser verification run independently of that stack.

Provider-backed Razorpay checkout, physical camera and biometric use, push delivery, signed native builds, vulnerability review and high-load capacity measurements remain release checks. The load script contains no measured capacity claim.

## Workspace photography

The built-in ImageGen tool created the login and dashboard photograph used in [gym.webp](../frontend/public/gym.webp) and [the native sign-in image](../mobile/assets/gym.jpg).

> Photorealistic editorial fitness photography for a premium gym operations dashboard and sign in. Extra-wide landscape. Black and deep forest green grade with subdued yellow-green light on the far right. A fit athletic adult wearing a black sleeveless top is seen from behind, standing naturally between dark strength-training racks on the RIGHT third of the frame. Cinematic indoor gym with atmospheric light, dark weights and metal texture. Keep the left half near black with soft gym details and unobstructed negative space for user-interface text. Refined high-end sports campaign, realistic anatomy, dramatic but natural. No text, logos or watermarks.

