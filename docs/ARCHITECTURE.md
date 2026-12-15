# Arquitectura

Sistema de control de asistencia e inasistencia compuesto por una SPA React y
un backend de microservicios independientes sobre PostgreSQL.

```mermaid
flowchart LR
  SPA["SPA React (Vite)"] --> GW["API Gateway :4000"]
  GW --> ID["Identity :4001"]
  GW --> WK["Workers :4002"]
  GW --> AT["Attendance :4003"]
  GW --> AB["Absences :4004"]
  GW --> CA["Calendar :4005"]
  GW --> IM["Import AI :4006"]
  GW --> RE["Reports :4007"]
  GW --> AU["Audit :4008"]
  ID --- D1[("auth_db")]
  WK --- D2[("workers_db")]
  AT --- D3[("attendance_db")]
  AB --- D4[("absences_db")]
  CA --- D5[("calendar_db")]
  IM --- D6[("imports_db")]
  RE --- D7[("reports_db")]
  AU --- D8[("audit_db")]
```

## Principios

- **Independencia real**: cada servicio es un proceso Fastify con su propio
  `package.json`, pruebas y base de datos. No comparten tablas ni conexiones.
- **Sin claves foráneas entre bases**: las referencias externas son
  identificadores de dominio validados por API (por ejemplo Reports consulta
  Workers y Attendance con el contexto del usuario).
- **RBAC en el backend**: el Gateway valida el JWT y propaga la identidad; cada
  servicio vuelve a autorizar cada ruta. Ocultar botones no es seguridad.
- **Auditoría**: los servicios envían eventos al Audit Service, que solo acepta
  inserciones (registro inmutable e idempotente).
- **Migraciones versionadas**: cada servicio aplica sus migraciones SQL al
  arrancar y registra la versión aplicada.

## Servicios

| Servicio | Puerto | Responsabilidad |
|---|---|---|
| Gateway | 4000 | Enrutamiento, JWT, límite de peticiones, OpenAPI agregado |
| Identity | 4001 | Usuarios, sesiones, perfiles y permisos |
| Workers | 4002 | Trabajadores, departamentos, áreas, cargos, horarios |
| Attendance | 4003 | Asistencias, atrasos y resumen de cumplimiento |
| Absences | 4004 | Inasistencias, permisos, licencias y vacaciones |
| Calendar | 4005 | Turnos, asignaciones, feriados y Carta Gantt |
| Import AI | 4006 | Importación inteligente, análisis y resolución de conflictos |
| Reports | 4007 | Estadísticas, informes y exportación CSV |
| Audit | 4008 | Bitácora de auditoría de solo agregar |

## Estados oficiales

`P` presente, `AC` ausente con aviso, `AS` ausente sin aviso, `AT` atraso,
`PE` permiso, `LIC` licencia, `LB` libre, `FE` feriado, `Vac` vacaciones.
`P` y `AT` cuentan como asistencia; `LB` y `FE` no son jornadas programadas y
no se incluyen en los porcentajes.

## Perfiles

- **ADMIN**: control total, incluida administración de usuarios y catálogos.
- **SUPERVISOR**: gestión operativa limitada a sus departamentos; no administra
  usuarios ni permisos globales.
- **VIEWER**: solo lectura.

## Documentación de la API

Con el Gateway en ejecución:

- OpenAPI agregado: <http://127.0.0.1:4000/openapi.json>
- Swagger UI: <http://127.0.0.1:4000/docs>
