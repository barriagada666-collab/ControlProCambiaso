# Operación

## Requisitos

- Node.js 20.19+ o 22.12+.
- PostgreSQL 15+ en producción (desarrollo y pruebas usan PGlite, PostgreSQL
  compilado a WebAssembly, sin servidor).

## Instalación y ejecución

```sh
npm install
cp .env.example .env

# SPA
npm run dev            # http://localhost:3000

# Servicios (cada uno en su propia terminal)
node node_modules/tsx/dist/cli.mjs services/identity/src/index.ts
node node_modules/tsx/dist/cli.mjs services/workers/src/index.ts
# ... attendance, absences, calendar, imports, reports, audit
node node_modules/tsx/dist/cli.mjs services/gateway/src/index.ts
```

El Gateway agrega la documentación al arrancar: inícialo después de los ocho
servicios para que el OpenAPI los incluya.

## Verificación

```sh
npm run typecheck      # SPA + servicios
npm test               # pruebas unitarias (SPA y servicios)
npm run test:e2e       # flujo completo con 8 servicios + gateway reales
npm run build          # build de la SPA
```

## Base de datos

- **Desarrollo/pruebas**: PGlite guarda cada base en `services/<servicio>/data`
  (ignorado por git). Borrar ese directorio reinicia la base.
- **Producción**: definir `DATABASE_URL` con un usuario dedicado por servicio,
  dueño únicamente de su base. No se deben compartir usuarios ni bases.
- Las migraciones se aplican automáticamente al iniciar cada servicio y se
  registran en la tabla de migraciones del servicio.

Configuración recomendada de PostgreSQL: UTF-8, `timestamptz`, pool de
conexiones acotado, timeouts de conexión y consulta, y `VACUUM`/`ANALYZE`
periódicos.

## Respaldos y restauración

```sh
# Respaldo por base
pg_dump --format=custom --file=respaldo_workers.dump workers_db

# Restauración
pg_restore --clean --if-exists --dbname=workers_db respaldo_workers.dump
```

Respaldar las ocho bases antes de una migración o actualización. En
desarrollo basta con copiar los directorios `services/*/data`.

## Seguridad

- `JWT_SECRET` e `INTERNAL_TOKEN` son obligatorios en producción y deben ser
  secretos largos y distintos entre entornos.
- Las bases de datos no deben exponerse públicamente; solo el Gateway atiende
  clientes externos.
- CORS se restringe con `CORS_ORIGIN`.
- No se deben confirmar planillas reales, RUT de trabajadores ni credenciales.
