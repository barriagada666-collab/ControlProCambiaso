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
| `AUTH_SECRET` | Secreto HS256 para desarrollo (mín. 16 caracteres) | — |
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
| PATCH | `/api/workers/:id` | Admin, Supervisor | Actualizar |
| POST | `/api/workers/:id/archive` | Admin, Supervisor | Archivar |
| POST | `/api/workers/:id/restore` | Admin, Supervisor | Restaurar |
| GET | `/api/sections` | todos | Secciones |
| POST | `/api/sections` | Admin, Supervisor | Crear sección |
| DELETE | `/api/sections/:id` | Admin | Eliminar si no está en uso |
| GET | `/api/attendance?from=&to=&workerId=` | todos | Registros por rango |
| GET | `/api/attendance/summary?date=` | todos | KPIs del día |
| PUT | `/api/attendance/:workerId/:dateKey` | Admin, Supervisor | Crear/actualizar marca |
| DELETE | `/api/attendance/:workerId/:dateKey` | Admin, Supervisor | Borrar marca |

Errores: `{ "error": "mensaje", "details": ... }` con códigos 400, 401, 403, 404, 409 y 500.

## Base de datos

- Esquema: `src/db/schema.ts` (Drizzle).
- Migraciones SQL: `drizzle/` (generadas con `npm run db:generate`).
- Se aplican con un runner idempotente y se registran en `_migrations`.

## Pruebas

```sh
npm test
```

12 pruebas de integración con PGlite (PostgreSQL real en memoria): migraciones, auth, roles, CRUD de trabajadores, duplicados, asistencia, resumen y secciones.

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
