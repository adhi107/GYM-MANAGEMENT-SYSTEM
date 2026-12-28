FROM ghcr.io/astral-sh/uv:0.10.7 AS uv
FROM python:3.12-slim AS build
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /app
COPY apps/api/pyproject.toml apps/api/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
FROM python:3.12-slim
RUN groupadd --system formline && useradd --system --gid formline --home-dir /app formline
WORKDIR /app
COPY --from=build /app/.venv /app/.venv
COPY --chown=formline:formline apps/api/formline ./formline
COPY --chown=formline:formline packages/shared-types/fitness_zone_rates.json ./formline/fitness_zone_rates.json
COPY --chown=formline:formline apps/web/public/fitness-zone-attili-logo.jpg ./formline/fitness-zone-attili-logo.jpg
ENV PATH="/app/.venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER formline
EXPOSE 8000
CMD ["uvicorn","formline.main:app","--host","0.0.0.0","--port","8000","--no-access-log"]

