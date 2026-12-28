# Deployment and recovery

## Local Compose

```sh
docker compose up --build -d
```

Use `docker compose --profile monitoring up -d` for Grafana at http://127.0.0.1:3000. Use the `mail` profile for Mailpit at http://127.0.0.1:8025. MinIO, MongoDB, Redis, Prometheus, and the direct API remain on the internal network by default. The gateway is at http://127.0.0.1:8080.

The root Compose file uses development settings. GitHub Actions builds and verifies the project and publishes images to GHCR when a version tag is pushed.

## Deploy to a Linux server

The Compose stack in `infrastructure/aws` also runs on other Linux hosts. It builds the frontend and backend, runs authenticated MongoDB and Redis, and starts Celery for reminders. MongoDB, Redis, and the direct API have no published host ports. The production and development stacks use separate volumes.

Install Docker Engine, the Compose plugin, and OpenSSL on the host. An installer is included for a new Ubuntu host. Run the commands below from the project root with your public domain in place of `gym.example.com`. [Ubuntu installer](../infrastructure/aws/install-docker-ubuntu.sh)

```sh
sh infrastructure/aws/init-env.sh gym.example.com
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml up --build --wait
curl -fsS http://127.0.0.1:18080/health
```

The initializer creates a private environment file with database, Redis, signing, and first sign-in credentials. It preserves an existing file. Keep a protected copy of this configuration so you can recover the deployment and its data.

### HTTPS

If you already run an HTTPS proxy on the same host, route the domain to `http://127.0.0.1:18080`. Preserve the public host header, allow 2 MiB request bodies, and disable response buffering for API event streams. Set `FORMLINE_LOCAL_PORT` in the production environment file if you choose a different loopback port.

For a dedicated host, point your domain’s DNS to the server and allow TCP ports 80 and 443 through the firewall. Start Caddy with the TLS profile.

```sh
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml --profile tls up --wait
curl -fsS https://gym.example.com/health
```

## Fitness Zone production setup

The backend seeds Fitness Zone Attili, its branch, logo, brand accent, INR subscription, and nine flyer plans. The catalogue is at `/?gym=fitness-zone-attili#memberships`. Set `FORMLINE_SEED_FITNESS_ZONE=false` in the production environment file to skip creating that workspace on a fresh deployment.

Sign in over HTTPS with the bootstrap account and workspace code `_platform`, then change its temporary password. Clear both bootstrap variables in the private environment file and rerun the Compose startup command to apply the change. Invite the gym owner from **Gyms → Fitness Zone Attili → Owners**. Transfer existing private records through a database migration and verify the counts.

## Update a deployment

Back up the database, check out the release on the server, and rerun the same Compose startup command with `--build --wait`. Keep `--profile tls` if you use Caddy. The existing Compose project name and named volumes retain the database and Redis data across image updates. Check `/health` through public HTTPS and confirm that its `api_revision` meets [the frontend requirement](../packages/shared-types/api-revision.json).

```sh
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml ps
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml logs --tail=100 gateway web api celery-worker celery-beat
```

## Back up and restore on Linux

Pause application writes during the dump if you need the collections to reflect a single point in time. Run the backup from the project root.

```sh
umask 077
mkdir -p backups
archive="backups/formline-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml exec -T mongo sh -ec \
  'mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db formline --gzip --archive' \
  > "$archive.partial" && mv "$archive.partial" "$archive"
```

Store successful archives and the required recovery configuration in encrypted off-host storage. On a separate verification host running this Compose stack, set `archive` to the copied archive path. Restore it into an unused verification database before a production restore.

```sh
docker compose --env-file infrastructure/aws/.env -f infrastructure/aws/compose.yaml exec -T mongo sh -ec \
  'mongorestore --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --nsInclude "formline.*" --nsFrom "formline.*" --nsTo "formline_restore.*" --gzip --archive' \
  < "$archive"
```

Compare collection counts and inspect membership histories, tenant access, and payment totals before promoting recovered data. [MongoDB backup and restore options](https://www.mongodb.com/docs/database-tools/mongorestore/)

## Back up local development data

Run `./scripts/backup.ps1` from PowerShell against the Compose project. It writes a gzip MongoDB archive into `backups/` by default. Copy the archive to encrypted storage with restricted access. Never use a plain development archive as the sole backup for production records.

Restore first into a fresh verification database with `./scripts/restore.ps1 -Archive ./backups/<file>.archive.gz -TargetDatabase formline_restore`. Compare collection counts and inspect membership histories, entitlements and payment totals. Run a full tenant access and finance smoke check before promoting any recovered data. Schedule and verify object-store and Redis backups separately where persistent provider data or queues are introduced.

