# Fitness Zone Attili

Fitness Zone Attili has a public membership website, an installable web app, and a native Expo app. The gym’s membership options come from its rate flyer. The separate Elite Fitness workspace contains synthetic records for demonstrating the management tools.

## Docker development

```sh
docker compose up --build -d
```

| Surface | Address |
| --- | --- |
| Workspace | http://127.0.0.1:8080 |
| Fitness Zone Attili catalogue | http://127.0.0.1:8080/?gym=fitness-zone-attili |
| Swagger UI | http://127.0.0.1:8080/api/docs |
| OpenAPI JSON | http://127.0.0.1:8080/api/openapi.json |
| Public Elite Fitness catalogue | http://127.0.0.1:8080/?gym=elite-fitness |
| Readiness | http://127.0.0.1:8080/health |

Copy `.env.example` to `.env` to override Compose defaults. See [deployment](docs/DEPLOYMENT.md) for service profiles, backup and restore.

### Demo accounts

Open **Sign in** from the website header, then choose a demo account or enter the credentials below. Elite Fitness accounts use workspace code `elite-fitness`.

| Portal | Username | Password |
| --- | --- | --- |
| Gym owner | `owner` | `12345` |
| Fitness Zone owner | `fitness-zone-owner` | `12345` |
| Member | `customer` | `12345` |
| Trainer | `trainer` | `12345` |
| Platform administrator | `superadmin` | `12345` |

Use workspace code `fitness-zone-attili` for the Fitness Zone owner. Demo mode is for local development. The production configuration rejects demo accounts and mock payments.

### Fitness Zone membership requests

1. Select a plan and term on the website or mobile app, then submit your details from checkout.
2. Open **Membership requests** in the owner’s Overview. Approve with a start date and an existing member or a new member record. Reject a request to close it without issuing a membership.
3. The approval appears in **History**, and the membership becomes active on its start date. Month-based plans use calendar months. Checkout records a request for the gym to review and arrange payment.

For production, sign in as the platform administrator with workspace code `_platform`. Use **Create gym** with workspace code `fitness-zone-attili`, branch name `Attili`, INR, and a subscription with Members, Memberships, Public booking, and CRM enabled. Provisioning loads the flyer plans and connects the owner’s dashboard to requests already submitted for that workspace.

## Running without Docker

Install Node 22 and [uv](https://docs.astral.sh/uv/). In one PowerShell terminal run:

```powershell
uv sync --project apps/api --python 3.12 --locked
$env:FORMLINE_DEMO = "true"
$env:FORMLINE_PAYMENT_PROVIDER = "mock"
uv run --project apps/api uvicorn formline.main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --no-access-log
```

In another terminal from the repository root run:

```powershell
npm ci
if ($LASTEXITCODE -eq 0) { npm run dev }
```

For later runs, use `npm run dev`. On Windows, stop Vite and Expo before running `npm ci` again.

Open http://127.0.0.1:5173/#memberships. The flyer cards can display before the API is ready. Submitting requests and signing in require the API on port 8000. The API uses a local SQLite file when `FORMLINE_DATABASE_URL` is unset. Use a MongoDB connection string for the production storage adapter. Set credentials and other deployment parameters through environment variables. Leave the signing secret unset only for a temporary local instance.

## Demonstrated workflow

1. Start as Super Admin. Create a gym, select a subscription plan, and configure module access.
2. Sign in as the provisioned gym owner. Replace the temporary password, create a membership plan, add a member with login credentials, and assign the membership.
3. Sign in as that member. Replace the temporary password, check in, log a workout, check out, and record a progress measurement.
4. Open Attendance and Finances in the owner portal. Review visits, post a cash payment and an expense, download a receipt, and check the cash report.
5. Disable Progress in the platform portal. The member navigation refreshes, and the API denies direct Progress requests immediately.

## Documentation

- [Architecture](ARCHITECTURE.md) and [database schema](docs/DATABASE.md)
- [Implementation plan](IMPLEMENTATION_PLAN.md) and [feature status](FEATURE_MATRIX.md)
- [Test plan](TEST_PLAN.md), [API conventions](docs/API.md) and [verification report](docs/VERIFICATION.md)
- [Deployment, backups and restore](docs/DEPLOYMENT.md) and [Android and iOS builds](docs/ANDROID.md)
- [Security controls and release checklist](SECURITY.md) and [known limitations](docs/LIMITATIONS.md)

