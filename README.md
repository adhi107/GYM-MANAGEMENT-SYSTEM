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

To develop against MinIO, set `MINIO_IMAGE` in `.env` to an accessible MinIO server image, or tag a local build as `formline/minio:local`. Start it with `docker compose --profile object-storage up -d minio`.

If another application already uses port 8080, set `FORMLINE_GATEWAY_PORT=8082` before starting Compose and open the workspace on port 8082. If you set a custom `FORMLINE_ALLOWED_ORIGINS`, include the new browser origin there.

### Demo accounts

Open **Sign in** from the website header, then choose a demo account below the sign-in button or enter the credentials below. The shortcut cards show the workspace each account opens. Elite Fitness accounts use workspace code `elite-fitness`.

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

On the first production API startup, the seed creates the `fitness-zone-attili` workspace, the Attili branch, branding, an INR Professional subscription, and the nine flyer plans. Requests already stored for that workspace appear in the same inbox. Sign in as the platform administrator with workspace code `_platform` and use **Gyms → Fitness Zone Attili → Owners** to invite the gym owner.

Visitors can use **Change gym** in the membership catalogue. Each gym with public memberships enabled has its own link at `/?gym=<workspace-code>#memberships`. Owners and platform admins can open it from **View public membership page**.

## Running without Docker

Install Node 22 and [uv](https://docs.astral.sh/uv/). From the repository root, run `npm ci` on the first setup and then `npm run dev`. This starts or reuses the API on port 8000, waits for readiness, and starts the web development server on port 5173. The API reloads when its source changes. Local defaults enable demo accounts and mock checkout.

To run the API and web server in separate PowerShell terminals, start the API with:

```powershell
uv sync --project apps/api --python 3.12 --locked
$env:FORMLINE_DEMO = "true"
$env:FORMLINE_PAYMENT_PROVIDER = "mock"
uv run --project apps/api --locked uvicorn formline.main:app --app-dir apps/api --host 127.0.0.1 --port 8000 --reload --reload-dir apps/api/formline --no-access-log
```

In another terminal from the repository root run:

```powershell
npm run dev -w @formline/web
```

Open [API readiness through the web server](http://127.0.0.1:5173/health) to confirm the browser can reach the updated backend. On Windows, stop Vite and Expo before running `npm ci` again.

The API logs the request method, route, status, request ID, and duration in its terminal. After updating the web app, restart any separately launched API to load the new routes.

Open http://127.0.0.1:5173/#memberships. The flyer cards can display before the API is ready. Submitting requests and signing in require the API on port 8000. The API uses a local SQLite file when `FORMLINE_DATABASE_URL` is unset. Use a MongoDB connection string for the production storage adapter. Set credentials and other deployment parameters through environment variables. Leave the signing secret unset only for a temporary local instance.

## Demonstrated workflow

1. Start as Super Admin. Create a gym, select a subscription plan, and configure module access.
2. Give the provisioned owner their mobile number sign-in, workspace code, temporary password `12345`, and single-use setup code privately. The owner chooses a new password before opening the workspace. Create a membership plan, add a member with a mobile number, and assign the membership.
3. Sign in as that member. Replace the temporary password, check in, log a workout, check out, and record a progress measurement.
4. Open Attendance and Finances in the owner portal. Review visits, post a cash payment and an expense, download a receipt, and check the cash report.
5. Disable Progress in the platform portal. The member navigation refreshes, and the API denies direct Progress requests immediately.

### Owner, trainer, and member tools

- Add active or trial members using their mobile number. New gym owners and staff also sign in with their mobile number. Issue a fresh setup code for an existing account from the member profile, Staff accounts, or Owners. This replaces that account’s previous sign-in details and ends its old sessions. The setup code expires after 24 hours. Share it privately once you’ve verified the recipient.
- Open **Gym services → Equipment** to add your gym’s machines and accessories from the starter catalogue, view the guides, and assign equipment to members in the same branch. Members can read the instructions in **My equipment**. Use **Register equipment** to add items specific to your gym.
- Open **Nutrition & BMI** to browse USDA food entries and see values for 100 g, 250 g, 500 g, 1 kg, or a custom weight. In a meal plan, select the food by name and weigh the portion in grams. The editor calculates calories, protein, carbohydrates, and fat when the source reports those nutrients for each item. The adult BMI calculator uses CDC categories and keeps the entered measurements on the device.
- Open a member profile to deactivate, reactivate, archive, or change their trainer. Use the **Archived** status filter to find and restore archived profiles.
- Open **Workouts → Workout library** to create or edit daily, weekly, two-week, and four-week routines. Use the training-day picker to lay out exercises and leave rest days. When assigning a workout, choose a start date and how long it should repeat. Edits in **Member training** apply to upcoming sessions. Members use **Daily schedule** to check off exercises, mark sessions complete, and see how many are left.
- Open **Nutrition → Meal plan library** to create, import, copy, edit, or archive daily, weekly, and monthly meal templates. **Import plan** accepts Excel (`.xlsx`, `.xls`), CSV, TSV, and JSON files up to 2 MB. For spreadsheets, download the sample with `Day`, `Meal`, `Food`, `Grams`, and `FDC ID` columns, or use a `Day` column with meal columns such as `Breakfast` and `Lunch`. Review any foods that need a USDA match or measured portion before saving. **Member meal plans** shows assignments and lets staff apply updates to upcoming meals. Members can browse their schedule, download a grocery list on the web, and mark meals complete or skipped.
- Open **Group classes → Schedule class** to reserve seats for selected members, set a duration and reminder, and optionally make the class invite-only. Members with an account receive reservations, reminders, and schedule changes in their in-app inbox when Notifications is enabled. The class schedule shows a live countdown to the start or end.
- Long lists show page controls as records grow. Switch page size on the web for visit histories, member directories, ledgers, and data tables. Filters and exports apply to the full result set.

### Super admin controls

- Open **Gyms** to compare member seats, active members, subscriptions, and renewal dates. Select a gym to see registered, trial, inactive, suspended, and archived counts or open a filtered member directory. Archiving releases a seat while preserving the record.
- Use **Modules** in a gym’s control panel to inherit its subscription settings or override individual modules. Overrides can expire automatically. Use **Module access** to compare a module across gyms.
- **Subscription plans** can be shared or reserved for one gym. **Membership catalogue** controls the selected gym’s prices, joining fees, descriptions, and available plans.
- Upload a PNG, JPEG, or WebP under **Branding** to display it on that gym’s sign-in, public catalogue, and workspace. The default mark appears when a gym has no uploaded logo.
- **Branches** shows member counts by location. **Owners** creates accounts with temporary passwords. **Platform activity** records member-access changes, logo uploads, and other platform administration changes.
- Select an overview metric to open its records with the date, branch, or status filter applied. Use **Finances → Cash flow analysis** to inspect payments and expenses by category, and use the expense ledger to repeat, correct, or export records.
- Open **Memberships → Plans & pricing → Edit plan & pricing** to change a plan’s rate, joining fee, public description, inclusions, or availability. Prices apply to new sales, and price history records the previous rate and fee. Plans with the same public plan family appear together as duration options on that gym’s catalogue.
- Use **Import membership plans** to upload a flyer, price list, or spreadsheet, or paste the plan details. Review the extracted names, prices, durations, and offers, then publish to the gym’s catalogue. Super admins can import from **Gyms → Membership catalogue** for the selected gym. Use **Edit plan & pricing** or the platform **Edit plan** to update offers later.

## Documentation

- Food data is bundled from [USDA FoodData Central](https://fdc.nal.usda.gov/download-datasets/) Foundation Foods, SR Legacy, and FNDDS 2021–2023. Rebuild the reference with `python scripts/import_food_reference.py <USDA JSON ZIP paths>`.
- [Architecture](ARCHITECTURE.md) and [database schema](docs/DATABASE.md)
- [Implementation plan](IMPLEMENTATION_PLAN.md) and [feature status](FEATURE_MATRIX.md)
- [Test plan](TEST_PLAN.md), [API conventions](docs/API.md) and [verification report](docs/VERIFICATION.md)
- [Deployment, backups and restore](docs/DEPLOYMENT.md) and [Android and iOS builds](docs/ANDROID.md)
- [Security controls and release checklist](SECURITY.md) and [known limitations](docs/LIMITATIONS.md)

