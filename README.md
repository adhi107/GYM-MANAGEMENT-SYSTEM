# Formline

**Multi-tenant gym management for platform admins, owners, trainers, and members.**

[Quick start](#quick-start) · [Separate terminals](#run-frontend-and-backend-in-separate-terminals) · [Demo accounts](#demo-accounts) · [Mobile](#mobile-app) · [Linux deployment](#deployment)

![Athlete beside a strength-training rack](frontend/public/gym.webp)

Formline connects a branded public membership site, an installable web workspace, and a native Expo app to one API. Each gym has its own workspace, branches, pricing, and member records. Platform admins manage gym subscriptions and module access from a separate console.

**Fitness Zone Attili** ships with a public catalogue based on its rate flyer. **Elite Fitness** is a separate demo gym with synthetic members, visits, payments, and training records.

## Quick start

### Prerequisites

- **Node.js 22.22.0 or newer in the Node 22 line**, with npm. The repository pins the version in [`.nvmrc`](.nvmrc).
- **Python 3.12** and [uv](https://docs.astral.sh/uv/) for the backend. Run `uv python install 3.12` if Python 3.12 is missing.
- **Docker Engine and Docker Compose** if you use the containerized setup.

Run npm commands from the **repository root**, the folder containing `package.json`, `frontend/`, `backend/`, and `mobile/`. npm installs the frontend, Expo app, and shared workspace packages together.

### Run both services with one command

```sh
npm ci
npm run dev
```

Run `npm ci` on the first setup and whenever the root lockfile changes. The launcher starts or reuses the backend and starts the frontend when the API is ready. It enables demo accounts and mock payments when it starts a development backend.

| Service | Address |
| --- | --- |
| Frontend | [http://127.0.0.1:5173](http://127.0.0.1:5173/) |
| Backend readiness | [http://127.0.0.1:8000/health](http://127.0.0.1:8000/health) |
| Backend Swagger UI | [http://127.0.0.1:8000/api/docs](http://127.0.0.1:8000/api/docs) |

Press **Ctrl+C** in the terminal to stop the services started by the launcher. A fresh local backend stores its SQLite database in `backend/formline.sqlite3`.

### Run frontend and backend in separate terminals

Start the backend in the first terminal and leave it running. Start the frontend from the repository root in a second terminal.

#### Terminal 1 · Backend (FastAPI)

From `backend/`, with the backend Python environment active, run:

```sh
uvicorn main:app --reload
```

For a fresh backend environment, run `uv sync --locked` once from `backend/`. Activate it with `.\.venv\Scripts\Activate.ps1` in PowerShell or `source .venv/bin/activate` on macOS and Linux.

Uvicorn serves the API at `127.0.0.1:8000` and reloads it when Python files change. [Backend health](http://127.0.0.1:8000/health) · [Swagger UI](http://127.0.0.1:8000/api/docs)

To enable the [demo accounts](#demo-accounts) and mock payments, add these lines to a local `backend/.env` file and restart Uvicorn.

```dotenv
FORMLINE_DEMO=true
FORMLINE_PAYMENT_PROVIDER=mock
```

#### Terminal 2 · Frontend (React and Vite)

Run `npm ci` if you still need to install dependencies, then start the web workspace.

```sh
npm run dev --workspace @formline/web -- --port 5173 --strictPort
```

Vite serves the frontend on port **5173** and forwards `/api` and `/health` to `http://127.0.0.1:8000`. If you enabled demo mode in the backend, sign in with one of the [demo accounts](#demo-accounts). [Open the frontend](http://127.0.0.1:5173/)

#### Change ports or troubleshoot startup

- **Port in use.** In `backend/`, run `uvicorn main:app --reload --port 8001`. In the frontend terminal, set `$env:API_PROXY = "http://127.0.0.1:8001"` in PowerShell or `export API_PROXY=http://127.0.0.1:8001` in Bash, then start Vite. With the combined launcher, set `FORMLINE_WEB_PORT` or `FORMLINE_API_PORT` before running `npm run dev`.
- **Frontend opens but the API is unavailable.** Check the backend terminal and open its `/health` endpoint. If it is ready, check the frontend’s `API_PROXY` and restart Vite after changing it.
- **A demo account fails to sign in.** Confirm that the backend started with `FORMLINE_DEMO=true` and that the selected workspace code matches the username in the [demo table](#demo-accounts).
- **Vite is not recognized.** Run `npm ci` from the repository root and wait for it to finish. Once installed, you can run `npm run dev` directly from `frontend/` to start Vite on port 5173.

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

Module access depends on the gym’s subscription, overrides, and the signed-in user’s role. [Feature matrix](FEATURE_MATRIX.md) · [Known limitations](docs/LIMITATIONS.md)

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

Start the backend first, then run Expo from the repository root after installing the npm dependencies.

```sh
npm run mobile
```

Set `EXPO_PUBLIC_FORMLINE_API` before starting Expo when you need to override the API URL.

| Device | API URL |
| --- | --- |
| Android emulator | `http://10.0.2.2:8000/api/v1` by default |
| iOS simulator on the backend host | `http://127.0.0.1:8000/api/v1` |
| Physical device or release build | An API URL reachable from the device, such as `https://gym.example.com/api/v1` |

The Expo app uses secure token storage and supports native workflows such as QR scanning, sign-in, and member activity. [Android and iOS build guide](mobile/README.md)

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
| [`frontend/`](frontend) | React pages, Vite configuration, public assets, and the frontend Dockerfile. |
| [`backend/`](backend) | FastAPI, Celery jobs, Python dependencies, API tests, backend tools, and the backend Dockerfile. |
| [`mobile/`](mobile) | React Native screens, Expo configuration, app assets, and EAS build profiles. |
| [`packages/shared-types`](packages/shared-types), [`packages/api-client`](packages/api-client), [`packages/design-tokens`](packages/design-tokens) | TypeScript models, shared requests, and design tokens. |
| [`infrastructure/`](infrastructure), [`scripts/`](scripts), [`tests/e2e/`](tests/e2e) | Deployment and gateway configuration, shared development commands, and browser tests. |

See [architecture and tenant isolation](ARCHITECTURE.md), [database schema](docs/DATABASE.md), and [API conventions](docs/API.md).

## Configuration

| Variable | Purpose |
| --- | --- |
| `FORMLINE_ENVIRONMENT`, `FORMLINE_DEMO` | Environment and demo account mode. Production requires demo mode off. |
| `FORMLINE_DATABASE_URL`, `FORMLINE_DATABASE_NAME` | Storage connection and database name. New local launches default to `backend/formline.sqlite3`. Older checkouts can still use an existing database in the repository root. |
| `FORMLINE_REDIS_URL`, `FORMLINE_JWT_SECRET` | Redis connection and signing secret. Production requires Redis and a signing secret of at least 32 characters. |
| `FORMLINE_ALLOWED_ORIGINS` | Comma-separated browser origins. Set these to the deployed web origins. |
| `FORMLINE_BOOTSTRAP_USER`, `FORMLINE_BOOTSTRAP_PASSWORD` | Private credentials for creating the first platform admin. |
| `FORMLINE_SEED_FITNESS_ZONE` | Override automatic Fitness Zone workspace seeding. Seeding defaults to on in production. |
| `FORMLINE_PAYMENT_PROVIDER` | Mock for local testing or Razorpay with configured credentials. |
| `EXPO_PUBLIC_FORMLINE_API` | API base URL for Expo clients, including `/api/v1`. |

Keep production credentials in deployment secrets or a private environment file. See [API configuration](backend/formline/config.py), [the local environment example](.env.example), and [security controls](SECURITY.md).

## Deployment

Install Docker Engine, the Compose plugin, and OpenSSL on your Linux server. Run the commands below from the project root with your domain in place of `gym.example.com`.

```sh
sh infrastructure/aws/init-env.sh gym.example.com
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml up --build --wait
curl -fsS http://127.0.0.1:18080/health
```

This starts the frontend, backend, authenticated MongoDB and Redis, and Celery on one server. The gateway listens on loopback. Enable HTTPS with the included Caddy profile or point your server’s existing HTTPS proxy at the gateway. GitHub Actions runs checks for both Compose configurations.

If the domain already points to this server and ports **80** and **443** are available, start the included Caddy service.

```sh
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml --profile tls up --wait
curl -fsS https://gym.example.com/health
```

Sign in over HTTPS with the bootstrap account from the server’s private environment file and workspace code `_platform`. Change its temporary password. The backend seeds **Fitness Zone Attili** on first production startup. [HTTPS options, upgrades, and backups](docs/DEPLOYMENT.md) · [Mobile builds](mobile/README.md) · [Known limitations](docs/LIMITATIONS.md)

## Development and verification

Run from the repository root after installing the project dependencies.

```sh
npm test
npm run build
npm run typecheck:mobile

uv sync --project backend --python 3.12 --locked
uv run --project backend --locked python -m pytest backend/tests -q
uv run --project backend --locked python backend/scripts/generate_contract.py --check

npx playwright install chromium
npm run test:e2e
```

The web build is written to `frontend/dist/`. Browser tests launch a test API and web app with isolated demo data. To regenerate TypeScript API contracts after a schema change, rerun the contract command without `--check`. [Test plan](TEST_PLAN.md) · [Verification report](docs/VERIFICATION.md) · [CI workflow](.github/workflows/ci.yml)

## Further reading

- [Feature matrix](FEATURE_MATRIX.md) · [Implementation plan](IMPLEMENTATION_PLAN.md)
- [Architecture](ARCHITECTURE.md) · [Database schema](docs/DATABASE.md) · [API conventions](docs/API.md)
- [Deployment and recovery](docs/DEPLOYMENT.md) · [Mobile builds](mobile/README.md) · [Security](SECURITY.md)
- Nutrition reference data comes from USDA FoodData Central Foundation Foods, SR Legacy, and FNDDS 2021–2023. Rebuild it with the backend import script and the USDA dataset downloads. [Reference import script](backend/scripts/import_food_reference.py) · [USDA datasets](https://fdc.nal.usda.gov/download-datasets/)

