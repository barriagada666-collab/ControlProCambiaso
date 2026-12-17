# API de ControlProCambiaso (`@controlpro/api` v1.0.0)

Backend HTTP del sistema de control de asistencia: **Fastify 5 + TypeScript ESM (`NodeNext`) + Drizzle ORM + PostgreSQL / PGlite**.

## Requisitos

- Node.js `22.12+` (verificado en `v26.14.0`).
- PostgreSQL `15+` para despliegue multiusuario en servidor, o ejecución autónoma mediante `standalone.js` con **PGlite** persistente en disco.

## Instalación y scripts principales

```powershell
cd server
npm ci
cp .env.example .env      # Ajustar DATABASE_URL, AUTH_SECRET y AI_ENCRYPTION_SECRET

npm run db:migrate        # Aplica migraciones transaccionales (pg_advisory_lock)
npm run db:seed           # Datos iniciales opcionales
npm run dev:memory        # Arranca API en memoria con PGlite (http://127.0.0.1:3001)
npm run check             # typecheck + vitest (39 tests) + build ESM (dist/)
npm run standalone        # Inicia build compilado autónomo (API + web estático + PGlite)
```

## Variables de entorno

| Variable | Descripción | Default |
|---|---|---|
| `PORT` | Puerto HTTP | `3001` (`4173` en `standalone`) |
| `HOST` | Interfaz de escucha | `0.0.0.0` (`127.0.0.1` en `standalone`) |
| `DATABASE_URL` | Cadena de conexión PostgreSQL | `postgres://controlpro:controlpro@localhost:5432/controlpro` |
| `PGLITE_DATA_DIR` | Carpeta persistente PGlite en modo autónomo | `../../data/pglite` |
| `STATIC_WEB_DIR` | Carpeta del build estático Vite servido por Fastify | `../web` en `standalone` |
| `CORS_ORIGIN` | Orígenes permitidos separados por coma | `http://localhost:3000` |
| `AUTH_SECRET` | Secreto JWT HS256 (mín. 32 chars en producción) | Autogenerado en `standalone` (`0o600`) |
| `AUTH_ALLOW_DEV_LOGIN` | Habilita `/api/auth/dev-login` (`true`\|`false`) | `false` en producción Docker |
| `AI_ENCRYPTION_SECRET` | Clave maestra AES-256-GCM para cifrar API Key IA | Autogenerado en `standalone` (`0o600`) |
| `APP_TIMEZONE` | Zona horaria operativa | `America/Santiago` |
| `TRUST_PROXY` | Habilita confianza de cabecera proxy (`true`\|`false`) | `false` |
| `LOG_LEVEL` | `fatal`…`silent` | `info` |

## Módulos y endpoints principales

Todas las rutas `/api/*` requieren `Authorization: Bearer <token>`. El servidor valida en base de datos (`app_users`) el estado activo y rol vigente del usuario y asigna/propaga la cabecera `X-Request-Id`.

- **`/health`**: estado de API y verificación real `select 1` sobre base de datos.
- **`/api/workers`**: CRUD completo, validación estricta de RUT módulo-11 y fecha, búsqueda insensible a acentos/puntos/guiones, paginación y operaciones masivas (`bulk`).
- **`/api/sections`**: mantenedor con color corporativo, renombrado en cascada transaccional (`workers`, `attendance_records`, `section_schedules`, `worker_assignments`, `schedule_exceptions`, audit logs) y bloqueo de eliminación cuando existen referencias activas.
- **`/api/schedules`**: jornadas (`MANANA`, `TARDE`, `NOCHE` con soporte nocturno `crossesMidnight`), turnos rotativos (`A`, `B`, `C`, `D`, prohibiendo explícitamente `TOD`), matriz semanal por sección, asignaciones individuales, feriados chilenos y excepciones.
- **`/api/attendance`**: registro individual/masivo con historial completo, catálogo oficial centralizado (`AS`, `AC`, `LIB`, `LIC`, `P`, `PP`, `PE`, `VAC`, `AT`, `PC`, `A`, `C/P`, `C/T`), metadata específica y redacción automática de información médica confidencial para rol `VIEWER`.
- **`/api/imports`**: registro transaccional de lotes (`OUTLOOK_TEXT`, archivos) y rollback atómico exclusivo para `ADMIN`.
- **`/api/ai`**: configuración cifrada de SubQ Savant 1.4 (`subq-savant-1.4`), protección anti-SSRF en `endpointUrl`, prueba de conectividad y análisis estructurado con límite por minuto.
- **`/api/backup`**: exportación e importación transaccional de respaldos JSON (`controlpro-backup-v1`), protegiendo definiciones oficiales del catálogo.
- **`/api/admin`**: administración de usuarios (`app_users`), permisos de menú por rol, parámetros del sistema y resumen de auditoría.

## Esquema y migraciones SQL (`drizzle/`)

1. `0000_fixed_paibok.sql` — Tablas base de trabajadores, secciones y asistencia.
2. `0001_integrity_and_indexes.sql` — Índices y claves foráneas iniciales.
3. `0002_catalog_audit_outlook.sql` — Catálogo de novedades, historial de cambios e importaciones con rollback.
4. `0003_menus_ai_sections_colors.sql` — Usuarios, permisos, parámetros, configuración IA cifrada y color por sección.
5. `0004_schedules_shifts_holidays.sql` — Jornadas, turnos rotativos, feriados chilenos, excepciones y asignaciones.
6. `0005_audit_integrity_security.sql` — Tabla de respaldo `legacy_tod_archive`, restricciones `CHECK` adicionales e índices funcionales y de historial/excepciones.
