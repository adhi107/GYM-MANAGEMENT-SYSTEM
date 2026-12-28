#!/bin/sh
set -eu
umask 077

cd "$(dirname "$0")"
if [ "$#" -ne 1 ]; then
  printf '%s\n' 'Usage: sh infrastructure/aws/init-env.sh gym.example.com' >&2
  exit 1
fi
domain="$1"
if ! printf '%s\n' "$domain" | grep -Eq '^[a-z0-9]([a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$'; then
  printf '%s\n' 'Enter a lowercase public domain name.' >&2
  exit 1
fi

if [ -e .env ]; then
  printf '%s\n' 'infrastructure/aws/.env already exists. Its credentials were preserved.'
  exit 0
fi

temporary="$(mktemp .env.init.XXXXXX)"
trap 'rm -f "$temporary"' EXIT
jwt_secret="$(openssl rand -hex 48)"
mongo_root="$(openssl rand -hex 32)"
mongo_app="$(openssl rand -hex 32)"
redis_password="$(openssl rand -hex 32)"
bootstrap_password="$(openssl rand -hex 24)"
{
  printf 'FORMLINE_DOMAIN=%s\n' "$domain"
  printf 'FORMLINE_LOCAL_PORT=18080\n'
  printf 'FORMLINE_JWT_SECRET=%s\n' "$jwt_secret"
  printf 'MONGO_ROOT_PASSWORD=%s\n' "$mongo_root"
  printf 'MONGO_APP_PASSWORD=%s\n' "$mongo_app"
  printf 'REDIS_PASSWORD=%s\n' "$redis_password"
  printf 'FORMLINE_BOOTSTRAP_USER=platform-admin\n'
  printf 'FORMLINE_BOOTSTRAP_PASSWORD=%s\n' "$bootstrap_password"
} > "$temporary"
ln "$temporary" .env
printf '%s\n' 'Created infrastructure/aws/.env with first-run bootstrap credentials.'
