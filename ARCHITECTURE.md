# Formline architecture

Formline is a modular monolith with a React web workspace, a native Expo client, an async FastAPI service, and Celery scheduling. The browser and mobile client share the TypeScript transport and core contracts. FastAPI publishes the authoritative request schema at `/api/openapi.json`.

```mermaid
flowchart LR
  Browser --> Gateway[Nginx]
  Gateway --> Web[Vite build]
  Gateway --> API[FastAPI]
  Mobile[Expo clients] --> API
  API --> Mongo[(MongoDB)]
  API --> Redis[(Redis)]
  Beat[Celery Beat] --> Redis
  Redis --> Worker[Celery worker]
  Worker --> Mongo
  API --> Prometheus
  Prometheus --> Grafana
```

## Workspace isolation

Global platform records use the reserved `_platform` partition. Gym-owned records use the gym's immutable workspace code as `tenant_id`. API dependencies resolve the partition from the signed token and confirm the associated database session and user before constructing an actor. Business methods query the actor's partition and check branch restrictions, direct member ownership, trainer assignment, consent, permission, and current entitlements as appropriate.

Super administrators manage platform metadata and per-tenant entitlements. They cannot use a platform session as a gym principal. A disabled feature is removed from the web navigation on identity refresh and rejected immediately by guarded business endpoints. Subscription expiry blocks entitled modules after the local grace date. Suspension blocks workspace access while preserving data.

## Consistency

Memberships and attendance use per-member aggregate documents. Each mutation uses optimistic compare-and-swap, preserving previous terms and completed sessions. Class bookings and inventory movements follow the same model. Unique tenant-scoped order IDs protect captured payments from duplicate processing. Verified payments are posted before membership fulfillment so a retry can resume from the captured ledger. Captures with disabled entitlements or inactive member records enter review.

Prices and cash movements are integer minor units. Report dates use tenant-local days. UTC timestamps identify events, and date-only membership terms use the selected gym timezone.

The SQLite adapter supports deterministic local runs when Docker is unavailable. Production configuration requires MongoDB and Redis. Development Compose includes a MongoDB replica set. MinIO is provisioned for future private file workflows.

## Components

| Component | Location |
| --- | --- |
| Auth, sessions and roles | `apps/api/formline/auth.py`, `platform.py` |
| Memberships, attendance, classes and training | `apps/api/formline/operations.py` |
| Finance and payment adapters | `apps/api/formline/finance.py` |
| Gym services and public catalogue | `apps/api/formline/extras.py` |
| Dashboard and occupancy streaming | `apps/api/formline/dashboard.py` |
| Scheduled in-app renewals | `apps/api/formline/worker.py` |
| Storage and indexes | `apps/api/formline/store.py` |
| Web and mobile | `apps/web`, `apps/mobile` |

See [database schema](docs/DATABASE.md), [security boundaries](SECURITY.md), and [verification coverage](FEATURE_MATRIX.md).

