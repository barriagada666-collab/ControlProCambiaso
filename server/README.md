# API de ControlProCambiaso

Backend HTTP del sistema de asistencia: **Fastify 5 + TypeScript + Drizzle ORM + PostgreSQL**.

## Requisitos

- Node.js `20.19+` o `22.12+`
- PostgreSQL 15+ (para producción). Las pruebas usan **PGlite**, un PostgreSQL real embebido, sin instalar nada.

## Instalación y ejecución

```sh
cd server
npm install
cp .env.example .env    # ajusta DATABASE_URL y AUTH_SECRET

npm run db:migrate     # crea las tablas
npm run db:seed        # datos demo (opcional)
npm run dev            # http://localhost:3001
```

## Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto HTTP | `3001` |
| `HOST` | Interfaz de escucha | `0.0.0.0` |
| `DATABASE_URL` | Conexión PostgreSQL | `postgres://controlpro:controlpro@localhost:5432/controlpro` |
| `CORS_ORIGIN` | Orígenes permitidos (separados por coma) | `http://localhost:3000` |
| `AUTH_SECRET` | Secreto HS256 (mín. 16 chars en dev; mín. 32 en producción) | — |
| `AUTH_ALLOW_DEV_LOGIN` | Habilita `/api/auth/dev-login` (`true`/`false`) | `true` fuera de prod |
| `APP_TIMEZONE` | Zona horaria para cálculo de fecha actual | `America/Santiago` |
| `AUTH_JWKS_URL` | JWKS de Keycloak (producción) | — |
| `AUTH_ISSUER` / `AUTH_AUDIENCE` | Validación del token | — |
| `LOG_LEVEL` | `fatal`…`silent` | `info` |

La configuración se valida con Zod al arrancar: si falta algo, el proceso falla con un mensaje claro.

## Autenticación

- **Desarrollo:** `POST /api/auth/dev-login` con `{ "role": "ADMIN" | "SUPERVISOR" | "VIEWER" }` devuelve un JWT.
- **Producción:** Keycloak (u otro OIDC) emite el token; la API valida firma con `AUTH_JWKS_URL`, más `issuer`/`audience`. Los roles se leen de `realm_access.roles` o `roles`.

Roles: `ADMIN`, `SUPERVISOR`, `VIEWER`.

## Endpoints

Todas las rutas `/api/*` requieren `Authorization: Bearer <token>`.

| Método | Ruta | Roles | Descripción |
|---|---|---|---|
| GET | `/health` | público | Estado de la API y la base de datos |
| POST | `/api/auth/dev-login` | público (no producción) | Token de desarrollo |
| GET | `/api/workers?active=&section=&search=&page=&pageSize=` | todos | Lista paginada |
| GET | `/api/workers/:id` | todos | Detalle |
| POST | `/api/workers` | Admin, Supervisor | Crear (valida RUT y duplicados) |
| POST | `/api/workers/bulk` | Admin, Supervisor | Importación masiva transaccional (hasta 2.000) |
| PATCH | `/api/workers/bulk` | Admin, Supervisor | Actualización masiva de sección, turno o estado (hasta 500) |
| PATCH | `/api/workers/:id` | Admin, Supervisor | Actualizar |
| DELETE | `/api/workers/:id` | Admin | Eliminar trabajador definitivamente (cascada asistencia) |
| POST | `/api/workers/:id/archive` | Admin, Supervisor | Archivar |
| POST | `/api/workers/:id/restore` | Admin, Supervisor | Restaurar |
| GET | `/api/sections` | todos | Secciones |
| POST | `/api/sections` | Admin, Supervisor | Crear sección |
| PATCH | `/api/sections/:id` | Admin, Supervisor | Renombrar sección (cascada en trabajadores) |
| DELETE | `/api/sections/:id` | Admin | Eliminar si no está en uso |
| GET | `/api/attendance?from=&to=&workerId=` | todos | Registros por rango (incluye tipo, sección, motivo y doc.) |
| GET | `/api/attendance/history?workerId=&dateKey=&limit=` | todos | Bitácora de cambios en asistencia |
| GET | `/api/attendance/summary?date=` | todos | KPIs del día |
| PUT | `/api/attendance/bulk` | Admin, Supervisor | Registro masivo transaccional (hasta 5.000) |
| DELETE | `/api/attendance/bulk` | Admin, Supervisor | Borrado masivo transaccional (hasta 2.000) |
| PUT | `/api/attendance/:workerId/:dateKey` | Admin, Supervisor | Crear/actualizar marca (registra historial) |
| DELETE | `/api/attendance/:workerId/:dateKey` | Admin, Supervisor | Borrar marca (registra historial) |
| GET | `/api/catalog?active=` | todos | Catálogo administrable de novedades |
| POST | `/api/catalog` | Admin, Supervisor | Crear tipo de novedad |
| PATCH | `/api/catalog/:id` | Admin, Supervisor | Actualizar tipo de novedad |
| POST | `/api/catalog/:id/toggle` | Admin, Supervisor | Activar/desactivar novedad |
| GET | `/api/imports` | todos | Auditoría e historial de lotes importados |
| POST | `/api/imports/commit` | Admin, Supervisor | Importación transaccional con snapshot de rollback |
| POST | `/api/imports/:id/rollback` | Admin | Revertir lote importado en transacción |
| GET | `/api/backup/export` | Admin | Exportar respaldo completo JSON |
| POST | `/api/backup/restore` | Admin | Restaurar respaldo JSON en transacción |

Errores: `{ "error": "mensaje", "details": ... }` con códigos 400, 401, 403, 404, 409, 429 y 500.

## Base de datos

- Esquema: `src/db/schema.ts` (Drizzle).
- Migraciones SQL: `drizzle/` (`0000_fixed_paibok.sql`, `0001_integrity_and_indexes.sql`, `0002_catalog_audit_outlook.sql`).
- Se aplican con un runner transaccional e idempotente (`pg_advisory_lock`) y se registran en `_migrations`.

## Pruebas

```sh
npm test
```

Pruebas de configuración e integración con PGlite (PostgreSQL real en memoria): migraciones, auth, roles, concurrencia, búsqueda, lotes, CRUD de trabajadores, duplicados, asistencia, resumen y secciones.

## Estructura

```
src/
  app.ts                Construcción de Fastify
  index.ts              Arranque y cierre ordenado
  config.ts             Variables de entorno validadas con Zod
  db/                   Cliente, esquema, migraciones y seed
  domain/               RUT, fechas y estados
  modules/              workers, sections, attendance (rutas + repositorio)
  plugins/              auth (JWT/Keycloak) y manejo de errores
  test/                 Helpers y pruebas de integración
```
