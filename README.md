# Formline

**Multi-tenant gym management for platform admins, owners, trainers, and members.**

[Quick start](#quick-start) · [Demo accounts](#demo-accounts) · [Membership catalogues](#membership-catalogues) · [Architecture](#architecture) · [Deployment](#deployment)

![Athlete beside a strength-training rack](apps/web/public/gym.webp)

Formline connects a branded public membership site, an installable web workspace, and a native Expo app to one API. Each gym has its own workspace, branches, pricing, and member records. Platform admins manage gym subscriptions and module access from a separate console.

**Fitness Zone Attili** ships with a public catalogue based on its rate flyer. **Elite Fitness** is a separate demo gym with synthetic members, visits, payments, and training records.

## What you can do

| Area | Workflows |
| --- | --- |
| **Public site** | Find a gym, compare plans and durations, view offers and joining fees, choose a location, and submit a membership or trial request where enabled. |
| **Memberships** | Import a flyer or price list, review and publish plans, edit pricing and offers, approve requests, and assign, renew, or freeze memberships. |
| **Members and staff** | Create or import members, onboard accounts by mobile number, assign trainers, manage member status, and configure staff roles and branch access. |
| **Attendance and classes** | Record manual or QR check-ins, track occupancy, correct visits, schedule group classes, reserve seats, and send in-app reminders. |
| **Training and nutrition** | Assign workouts and meal plans, track completion and progress, calculate nutrients for measured portions, and manage equipment instructions. |
| **Finance and operations** | Record payments and expenses, issue PDF receipts, review cash flow, export ledgers, and manage leads, inventory, lockers, and wellness logs. |
| **Platform administration** | Provision gyms and owners, manage subscriptions and module overrides, compare member seats by gym or branch, upload logos, and review audit activity. |

Module access depends on the gym’s subscription, overrides, and the signed-in user’s role. Consult the [feature matrix](FEATURE_MATRIX.md) and [known limitations](docs/LIMITATIONS.md) for scope and integration status.

## Quick start

### Run without Docker

Use Node.js **22.22+ in the Node 22 line**, Python **3.12**, and [uv](https://docs.astral.sh/uv/). The project pins Node in [`.nvmrc`](.nvmrc).

```sh
npm ci
npm run dev
```

Open [the web app](http://127.0.0.1:5173/). The launcher starts or reuses the API on port **8000**, waits for readiness, then starts Vite on port **5173**. Local development uses SQLite, demo accounts, and mock payments by default. Set `FORMLINE_WEB_PORT` or `FORMLINE_API_PORT` if a port is in use.

### Run frontend and backend in separate terminals

Start both services from the repository root. Keep the backend running while you work in the frontend terminal.

#### Terminal 1 · Backend (FastAPI)

**Windows PowerShell**

```powershell
uv sync --project apps/api --python 3.12 --locked
$env:FORMLINE_ENVIRONMENT = "development"
$env:FORMLINE_DEMO = "true"
$env:FORMLINE_PAYMENT_PROVIDER = "mock"
uv run --project apps/api --python 3.12 --locked uvicorn formline.main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --reload --reload-dir apps/api/formline
```

**macOS or Linux**

```sh
uv sync --project apps/api --python 3.12 --locked
FORMLINE_ENVIRONMENT=development FORMLINE_DEMO=true FORMLINE_PAYMENT_PROVIDER=mock \
  uv run --project apps/api --python 3.12 --locked uvicorn formline.main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --reload --reload-dir apps/api/formline
```

The backend starts on port **8000**. Open its [health endpoint](http://127.0.0.1:8000/health) or [Swagger UI](http://127.0.0.1:8000/api/docs).

#### Terminal 2 · Frontend (React and Vite)

```sh
npm ci
npm run dev -w @formline/web -- --port 5173 --strictPort
```

Open the [frontend](http://127.0.0.1:5173/) on port **5173**. Vite proxies `/api` and `/health` to the backend. If you use another backend address, set `API_PROXY` in this terminal before starting Vite. On Windows, stop Vite and Expo before reinstalling dependencies with `npm ci`.

### Run with Docker Compose

```sh
docker compose up --build -d
docker compose ps
```

Open [the Compose gateway](http://127.0.0.1:8080/). The stack includes Nginx, the web app, the API, MongoDB, Redis, and Celery workers. Copy [`.env.example`](.env.example) to `.env` to override development defaults. Set `FORMLINE_GATEWAY_PORT` to change port 8080 and update any custom `FORMLINE_ALLOWED_ORIGINS` accordingly.

Follow the frontend, backend, and gateway logs with `docker compose logs -f web api nginx`. Stop the stack with `docker compose down`.

| Open | Vite development | Docker Compose |
| --- | --- | --- |
| Fitness Zone Attili memberships | [View plans](http://127.0.0.1:5173/?gym=fitness-zone-attili#memberships) | [View plans](http://127.0.0.1:8080/?gym=fitness-zone-attili#memberships) |
| Elite Fitness memberships | [View plans](http://127.0.0.1:5173/?gym=elite-fitness#memberships) | [View plans](http://127.0.0.1:8080/?gym=elite-fitness#memberships) |
| Swagger UI | [API docs](http://127.0.0.1:5173/api/docs) | [API docs](http://127.0.0.1:8080/api/docs) |
| OpenAPI schema | [View JSON](http://127.0.0.1:5173/api/openapi.json) | [View JSON](http://127.0.0.1:8080/api/openapi.json) |
| Readiness | [Check status](http://127.0.0.1:5173/health) | [Check status](http://127.0.0.1:8080/health) |

For optional monitoring, mail and object-storage profiles, see [deployment and recovery](docs/DEPLOYMENT.md).

## Demo accounts

Select **Sign in**, then choose **Try a demo account** or enter a username and workspace code. All demo accounts use the local development password `12345`.

| Portal | Username | Workspace code |
| --- | --- | --- |
| Fitness Zone owner | `fitness-zone-owner` | `fitness-zone-attili` |
| Elite Fitness owner | `owner` | `elite-fitness` |
| Trainer | `trainer` | `elite-fitness` |
| Member | `customer` | `elite-fitness` |
| Super admin | `superadmin` | `_platform` |

A quick end-to-end demo is to submit a plan request from the Fitness Zone catalogue, approve it in the Fitness Zone owner’s **Overview**, and check the new term in **Memberships**.

## Membership catalogues

### Give each gym its own page

Share `/?gym=<workspace-code>#memberships`. Visitors can use **Change gym** to find another gym by name or workspace code. The selected gym supplies the logo, currency, branches, plans, and offers. Owners and super admins can copy the address from **View public membership page**.

### Import, edit, and publish plans

| Role | Where to start |
| --- | --- |
| Gym owner | **Memberships → Plans & pricing → Import membership plans** |
| Super admin | **Gyms → select a gym → Membership catalogue → Import membership plans** |

1. Upload a PDF, PNG, JPEG, WebP, Word (`.docx`), Excel (`.xlsx` or `.xls`), CSV, TSV, JSON, or text file. You can also paste a price list or download the CSV example.
2. Review the extracted draft. Confirm each plan’s name, duration, price, joining fee, family, description, inclusions, and offer. Correct unclear scan results, and add or remove rows before publishing.
3. Publish the reviewed plans to the selected gym’s catalogue. Visitors can see them when the gym has public memberships enabled. Use **Edit plan & pricing** or the super admin’s **Edit plan** for later changes.

Imports support files up to **2 MB**, PDFs up to **four pages**, and **30 plans per batch**. A shared plan family groups durations on the public page. Price changes apply to new sales, while existing memberships and submitted requests keep their recorded rates.

### Review membership requests

Customers choose a term and location, then submit their details. The owner reviews the request in **Overview → Membership requests** and approves it with a start date and a new or existing member record. The approval appears in **History**, and calendar-month plans use calendar months for their end dates. This public checkout sends a request for the gym to review and arrange payment.

## Daily workflows by role

- **Owners and staff** use member profiles to manage access, assign trainers, track visits, and review financial activity. Open **Gym services → Equipment** to register equipment or assign it to members in the same branch. Account setup codes are single-use and expire after 24 hours.
- **Trainers** use **Workouts → Workout library** to build daily, weekly, two-week, and four-week routines. Assign a start date and repeat period, then use **Member training** to update upcoming sessions.
- **Nutrition staff** use **Nutrition → Meal plan library** to build, copy, or import meal templates. The importer accepts Excel, CSV, TSV, and JSON up to 2 MB. Use the CSV example and confirm foods that need a catalogue match or a measured portion before saving.
- **Members** can check in, follow workouts and meals, mark sessions complete, view their progress, and read assigned equipment guides. The web meal-plan view can produce a grocery list.
- **Super admins** use **Gyms** to compare usage and renewals, **Modules** to inherit or override subscription access, **Branding** to set gym logos, and **Platform activity** to review administrative changes.

## Mobile app

```sh
npm ci
npm run mobile
```

Set `EXPO_PUBLIC_FORMLINE_API` to the API address including `/api/v1`. Android emulators default to `http://10.0.2.2:8000/api/v1`. Use an API address reachable from the device when testing on a phone.

The Expo app uses secure token storage and supports native workflows such as QR scanning, sign-in, and member activity. For Expo development builds, signing, EAS profiles and device checks, see [Android and iOS builds](docs/ANDROID.md).

## Architecture

```mermaid
flowchart LR
    Web["React web app and public sites"] --> Gateway["Nginx or Vite proxy"]
    Gateway --> API["FastAPI"]
    Mobile["Expo mobile app"] --> API
    API --> Mongo[("MongoDB in production")]
    API --> SQLite[("SQLite for local development")]
    API --> Redis[("Redis")]
    Beat["Celery Beat"] --> Redis
    Redis --> Worker["Celery worker"]
    Worker --> Mongo
```

The web and mobile apps share TypeScript models and an API client. FastAPI derives gym scope from the authenticated session and enforces role, branch, and module access on protected endpoints. Platform records use the reserved `_platform` workspace. Money is stored in integer minor units, and membership dates follow each gym’s timezone.

| Path | What lives there |
| --- | --- |
| [`apps/web`](apps/web) | React, TypeScript and Vite. Public catalogues, gym workspaces, and platform console. |
| [`apps/mobile`](apps/mobile) | React Native and Expo. Member and staff screens. |
| [`apps/api`](apps/api) | FastAPI service, storage adapters, checkout, imports, and background jobs. |
| [`packages/shared-types`](packages/shared-types), [`packages/api-client`](packages/api-client), [`packages/design-tokens`](packages/design-tokens) | TypeScript models, shared requests, and design tokens. |
| [`infrastructure`](infrastructure), [`scripts`](scripts), [`tests/e2e`](tests/e2e) | Containers, development and maintenance commands, and browser tests. |

See [architecture and tenant isolation](ARCHITECTURE.md), [database schema](docs/DATABASE.md), and [API conventions](docs/API.md).

## Configuration

| Variable | Purpose |
| --- | --- |
| `FORMLINE_ENVIRONMENT`, `FORMLINE_DEMO` | Environment and demo account mode. Production requires demo mode off. |
| `FORMLINE_DATABASE_URL`, `FORMLINE_DATABASE_NAME` | Storage connection and database name. Local launches default to `formline.sqlite3`. |
| `FORMLINE_REDIS_URL`, `FORMLINE_JWT_SECRET` | Redis connection and signing secret. Production requires Redis and a signing secret of at least 32 characters. |
| `FORMLINE_ALLOWED_ORIGINS` | Comma-separated browser origins. Set these to the deployed web origins. |
| `FORMLINE_BOOTSTRAP_USER`, `FORMLINE_BOOTSTRAP_PASSWORD` | Private credentials for creating the first platform admin. |
| `FORMLINE_SEED_FITNESS_ZONE` | Override automatic Fitness Zone workspace seeding. Seeding defaults to on in production. |
| `FORMLINE_PAYMENT_PROVIDER` | Mock for local testing or Razorpay with configured credentials. |
| `EXPO_PUBLIC_FORMLINE_API` | API base URL for Expo clients, including `/api/v1`. |

Keep production credentials in deployment secrets or a private environment file. See [API configuration](apps/api/formline/config.py), [the local environment example](.env.example), and [security controls](SECURITY.md).

## Deployment

1. Configure authenticated MongoDB, Redis, HTTPS ingress, browser origins, and secrets. Use `FORMLINE_ENVIRONMENT=production` with demo mode and mock payments off.
2. Build and deploy the web and API together. GitHub Actions checks pushes and pull requests. Deploying to a running server is a separate step.
3. Check `/health` through the deployment gateway. A ready API reports `status: ready` and an `api_revision` that meets the web build’s [required revision](packages/shared-types/api-revision.json). If the site reports an older API, deploy the current API image and check the gateway again.

On first production startup, the seed creates the **Fitness Zone Attili** workspace if missing, including the Attili branch, logo, INR currency, Professional subscription, and nine flyer plans. It preserves existing gym settings and price edits. Sign in to `_platform` with the configured bootstrap account, change its temporary password, and invite the owner from **Gyms → Fitness Zone Attili → Owners**. Transfer private member and payment records through a database migration.

Public membership requests and in-app notifications are available. Live provider payments and messaging, signed store builds, restore drills, and load testing have separate release prerequisites. See [deployment and recovery](docs/DEPLOYMENT.md), [security controls](SECURITY.md), and [known limitations](docs/LIMITATIONS.md).

## Development and verification

Run from the repository root after installing the project dependencies.

```sh
npm test
npm run build
npm run typecheck:mobile

uv sync --project apps/api --python 3.12 --locked
uv run --project apps/api --locked pytest apps/api/tests -q
uv run --project apps/api --locked python scripts/generate_contract.py --check

npx playwright install chromium
npm run test:e2e
```

Browser tests launch a test API and web app with isolated demo data. To regenerate TypeScript API contracts after a schema change, rerun the contract command without `--check`. See the [test plan](TEST_PLAN.md), [verification report](docs/VERIFICATION.md), and [CI workflow](.github/workflows/ci.yml).

### Push a README update

From a local checkout on `main`, stage the README and push the commit to the configured GitHub remote.

```sh
git status --short --branch
git add README.md
git commit --only -m "Update README" -- README.md
git push origin main
```

## Further reading

- [Feature matrix](FEATURE_MATRIX.md) · [Implementation plan](IMPLEMENTATION_PLAN.md)
- [Architecture](ARCHITECTURE.md) · [Database schema](docs/DATABASE.md) · [API conventions](docs/API.md)
- [Deployment and recovery](docs/DEPLOYMENT.md) · [Mobile builds](docs/ANDROID.md) · [Security](SECURITY.md)
- Nutrition reference data comes from USDA FoodData Central Foundation Foods, SR Legacy, and FNDDS 2021–2023. To rebuild it, use [the reference import script](scripts/import_food_reference.py) with the [USDA dataset downloads](https://fdc.nal.usda.gov/download-datasets/).

