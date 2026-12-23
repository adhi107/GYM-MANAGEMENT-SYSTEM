# Deployment and recovery

## Local Compose

```sh
docker compose up --build -d
```

Use `docker compose --profile monitoring up -d` for Grafana at http://127.0.0.1:3000. Use the `mail` profile for Mailpit at http://127.0.0.1:8025. MinIO, MongoDB, Redis, Prometheus, and the direct API remain on the internal network by default. The gateway is at http://127.0.0.1:8080.

The included Compose file is intended for local development. Production must supply authenticated managed data services, encrypted backups, stable secrets, HTTPS ingress and correct public origins. External payment and notification providers require controlled service egress. GitHub Actions builds and verifies the project, and publishes images to GHCR only when a version tag is pushed.

## Back up and restore

Run `./scripts/backup.ps1` from PowerShell against the Compose project. It writes a gzip MongoDB archive into `backups/` by default. Copy the archive to encrypted storage with restricted access. Never use a plain development archive as the sole backup for production records.

Restore first into a fresh verification database with `./scripts/restore.ps1 -Archive ./backups/<file>.archive.gz -TargetDatabase formline_restore`. Compare collection counts and inspect membership histories, entitlements and payment totals. Run a full tenant access and finance smoke check before promoting any recovered data. Schedule and verify object-store and Redis backups separately where persistent provider data or queues are introduced.

