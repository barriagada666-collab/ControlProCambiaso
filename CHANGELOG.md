# Changelog — ControlPro Cambiaso

Todos los cambios relevantes posteriores a la etiqueta base `pre-audit-v1.0.0` (`95cfb2a`) se documentan aquí siguiendo el formato *Keep a Changelog*.

## [1.3.0] — 2026-12-17

### Trabajadores: CRUD Masivo y Estados
- Selección múltiple en el mantenedor con contador de seleccionados, selección de todos los resultados filtrados y descarte de los no visibles al cambiar de filtro.
- Acciones masivas de activar, desactivar y eliminar seleccionados con vista previa de dependencias, confirmación explícita y auditoría.
- Los trabajadores inactivos desaparecen de selectores y registros operativos, pero permanecen consultables en el mantenedor y en los históricos.

### Base de Datos: Limpieza Guiada
- Nueva tarjeta **Limpiar base de datos** en Administración (solo `ADMIN`) con vista previa de tablas afectadas y conservadas, modalidades *datos operativos* y *restablecimiento total*.
- Respaldo verificado previo, frase exacta de confirmación, ejecución transaccional y registro de auditoría; el respaldo queda descargable desde la interfaz.

### Catálogo de Asistencia Normalizado
- Incorporación de `A` (ausencia genérica), `C/P` (con permiso) y `C/T` (cambio de turno) como categorías propias, sin convertirlas en `AS`, `PE` ni `P`.
- Alias históricos centralizados: `A/T → AT`, `V → VAC`, `L/M → LIC`, `L → LIC`, `P/P → PP`. `CP` y `CT` quedan sin equivalencia automática.
- Importador, parser de IA, calendario, Gantt, dashboard, informes y exportador Excel consumen el catálogo central; migración `0007_attendance_legend_codes.sql` siembra los códigos nuevos de forma idempotente.

### Verificación
- Typecheck frontend y backend sin errores; `109/109` pruebas frontend y `47/47` pruebas backend aprobadas.

## [1.2.2] — 2026-12-17

### Releases Visibles en GitHub y Descargas Directas
- Generación automática de cuerpo conciso (`release_body.md`) en `.github/workflows/ci-release.yml` con enlaces directos en 1 clic a `SETUP_ZERO_DEPENDENCIES.exe`, `PORTABLE_ZERO_DEPENDENCIES.zip`, `DEBUG.zip` y `checksums_sha256.txt`, `make_latest: true`, tamaños reales de CI y SHA-256 sin ocultar la sección nativa `Assets` debajo del historial largo.
- Incorporación de badges de descarga directa (`SETUP.exe`, `PORTABLE.zip`, `DEBUG.zip`, `SHA-256`) y tabla con enlaces directos en la portada de `README.md`.

## [1.2.1] — 2026-12-17

### Consolidación en `main`, Identidad Corporativa y Badges
- Consolidación directa en la rama principal `main` (eliminación de ramas de auditoría/worktrees temporales manteniendo historial lineal y Releases verificados).
- Actualización de íconos y activos corporativos Cambiaso 1875: `cambiaso.ico` y `public/favicon.ico` multi-resolución hasta `256×256 px` en Navy corporativo `#082840`, `public/favicon.svg`, `public/apple-touch-icon.png` (`180×180`), banner HiDPI `packaging/assets/wizard_banner.bmp` y variantes claro/oscuro de logotipo (`cambiaso-logo-dark.jpg`, `cambiaso-logo-black.jpg`).
- Renovación del `README.md` con cabecera visual adaptativa `<picture>`, badges de colores (`CI & Release`, versión, pruebas `39/39` + `105/105`, seguridad, stack, catálogo oficial de 10 códigos) y enlaces directos a Releases oficiales en GitHub.
- Ajuste del flujo [.github/workflows/ci-release.yml](.github/workflows/ci-release.yml) para publicar directamente desde `main` y etiquetas `v*`.

## [1.2.0] — 2026-12-17

### SubQ Savant 1.4, Privacidad (PII) y Cancelación
- Caché acotado por hash SHA-256 (TTL 5 min, máx. 60 entradas), detección/alerta de truncamiento de prompt (`> 48.000` chars) y propagación de `AbortSignal` desde `ImportsView.tsx` y `AppContext.tsx` hacia `POST /api/ai/parse`, incorporando botón **Cancelar análisis IA** y medición de latencia real + consumo de tokens en `OutlookAiPreview.tsx`.
- Omisión de consulta de nómina PII en backend durante modo tabular híbrido `[MODO_NORMALIZACION_TABULAR_CSV]` y reemplazo de nombres/RUT en `FILAS_TEXTO_AMBIGUO_CSV` por identificadores opacos `AMB_*` rehidratados localmente en el navegador (`outlookAiParser.ts`).

### Auditoría Inmutable y Endurecimiento de Exportaciones XLSX / CSV / PDF
- Registro de trazabilidad en `configuration_audit_logs` para secciones (`CREATE`/`UPDATE`/`DELETE`), catálogo de novedades, usuarios, roles, parámetros, respaldos JSON, configuración IA y descargas **XLSX / CSV / PDF** (`POST /api/admin/audit/export`), con tabla dedicada en `Administración → Auditoría`.
- Endurecimiento de `excelExportService.ts` (soporte nativo de fórmulas `SUM`/`IF` con formato `0.0%`, estilos totales, ajuste de texto, saneamiento XML 1.0, dedup de nombres `<= 31` chars, `<dimension>` y `<autoFilter>`) y `pdfExportService.ts` (saneamiento WinAnsi/Unicode, dimensiones matemáticas para 31 días y manejo de estado vacío/títulos extensos).

### UX/UI, Validaciones y Prevención de Doble Envío
- Eliminación de backdrops `fixed inset-0` interceptores en `TopBar.tsx` (cierre por clic externo con `mousedown`), eliminación del desfase visual blanco-sobre-blanco al alternar modo claro/oscuro (`index.html`, `AppLayout.tsx`, `Sidebar.tsx`, `UiComponents.tsx`), y ajuste compacto de tabla en `WorkersHubView.tsx` con `0 px` de desbordamiento horizontal.
- Bloqueos anti doble-envío (`isLoading`/`disabled`), confirmación previa con vista previa del alcance en cambios masivos de `WorkersHubView`, `AttendanceGantt`, `OutlookAiPreview`, `ImportsView`, `CatalogView`, `MaintainersView`, `PlanningMaintainerTabs` y `AdminView`, además de validación horaria coherente para `AT`/`PP`/`PC` y turnos que cruzan medianoche (`AttendanceCalendar.tsx`).

### Dashboard y Analítica
- Nuevos gráficos **Evolución Mensual y Anual** y **Distribución por Tipo de Novedad**, contadores de dotación activa/total y registros `AT`/`PC`, más ranking de atrasos sincronizado con el período y sección seleccionados (`statsUtils.ts`, `Dashboard.tsx`).

## [1.1.0] — 2026-12-17

### Interfaz, Contraste y Líneas Difuminadas
- Renovación transversal de contraste visual en modo claro y oscuro (`src/index.css`, `UiComponents.tsx`, `Sidebar.tsx`, `TopBar.tsx`, `Dashboard.tsx`, `AttendanceGantt.tsx`, `AttendanceCalendar.tsx`, `OutlookAiPreview.tsx`, `WorkersHubView.tsx`).
- Incorporación de utilidades CSS `.divider-fade`, `.divider-fade-v` y `.surface-card` para separadores horizontales/verticales difuminados y bordes modernos sin cortes ni saturación visual.
- Ajuste de columna `Acciones` fija a la derecha y espaciado compacto en la tabla de Trabajadores (`WorkersHubView.tsx`) para evitar recorte horizontal a 1280px.

### Dashboard Ejecutivo y KPIs por Sección
- Nueva función `calculateExecutiveSectionInsights` (`src/utils/statsUtils.ts`) y rediseño gerencial en `Dashboard.tsx`: selector histórico por mes (`YYYY-MM` o todos), tarjeta **Mes con Más Ausencias**, desglose por tipo de ausencia/novedad (`AS`, `AC`, `LIC`, `VAC`, `PE`, `AT`, `PP`, `LIB`, `PC`), ranking de trabajadores con más inasistencias, ranking de trabajadores con más días de licencia médica (`LIC`) y matriz comparativa completa por sección.

### Importador Inteligente (Matrices Pegadas desde Excel/Outlook + SubQ Savant 1.4)
- Soporte nativo para matrices TSV pegadas directamente desde Excel/Outlook (`parsePastedTsvMatrixToSheets` en `src/features/imports/outlookAiParser.ts`, conectado tanto al motor local como al modo híbrido CSV de SubQ Savant 1.4 en `ImportsView.tsx`).
- Herencia de cabeceras apiladas para columnas resumen (`DIAS DE AUSENCIA`, `DIAS LIBRES`, `PORCENTAJE AUSENCIA`) en `importParser.ts`, normalización de variantes `C/P -> PE`, `C/T -> P`, `L/M -> LIC`, `V -> VAC`, `A -> AS`, ignorado automático de tokens `*` y filas totales (`0,6 %`), y coincidencia de sección insensible a acentos (`Extrusion` -> `Extrusión`).

### Exportaciones de Calendario y Edición por Lotes con Checkboxes
- Reparación integral de descarga de blobs en navegador (`triggerBlobDownload` diferido 1500ms con anclaje al DOM en `excelExportService.ts`), aplicada en Carta Gantt, Dashboard, Informes e Importaciones.
- Mejora de libros `.xlsx` (`buildXlsxBytes`: anchos automáticos, congelamiento de cabeceras y columnas de identificación, paleta cromática por código de asistencia, bordes finos y hoja `Resumen por Sección` en Carta Gantt).
- Nuevo exportador **PDF Horizontal A4** para **Calendario → Carta Gantt** (`generateGanttPdfReport` en `src/services/pdfExportService.ts`), con colores por estado, totales diarios y pie paginado.
- Edición CRUD masiva mediante **checkboxes** implementada en Carta Gantt (aplicar/borrar rango de fechas por lotes), en la vista previa de Importación IA (`OutlookAiPreview.tsx`) y en la vista de tarjetas y tabla del directorio de Trabajadores (`WorkersHubView.tsx`).

### Empaquetado Dinámico
- Versión centralizada en `ControlProBuildInfo` generada por `scripts/package-release.ps1` para sincronizar `DisplayVersion` en Registro Windows, Setup, Launcher y Uninstaller en todas las versiones.

## [1.0.0] — 2026-12-17

### Seguridad y Control de Acceso
- Validación activa de usuarios y sincronización de degradación de rol contra `app_users` en la verificación JWT (`server/src/plugins/auth.ts`), además de expiración limpia de contadores de intentos fallidos (`loginHits`).
- Bloqueo SSRF reforzado en el cliente de SubQ (`server/src/modules/ai/subqClient.ts`), rechazando rangos loopback, CGNAT `100.64/10`, ULA IPv6, link-local, hostnames numéricos/internos y deshabilitando redirecciones automáticas (`redirect: 'manual'`).
- Protección de secreto IA en producción (prohíbe secreto de desarrollo fijo), validación contra cambio de `endpointUrl` al probar claves almacenadas y guardas contra polución de prototipo (`__proto__`) en mapeo de respuestas IA.
- Redacción consistente de información médica confidencial para el rol `VIEWER`, incluyendo registros legacy `LICENSE` tanto en consultas de asistencia como en el historial.
- Acceso restringido de `GET /api/imports` a roles `ADMIN` y `SUPERVISOR`; ocultamiento de `auditLogs` de planificación para rol `VIEWER`; restricción exclusiva a `ADMIN` para eliminar feriados irrenunciables.
- Redacción automática de `res.headers["set-cookie"]` y `req.body.apiKey` en logs del servidor; `trustProxy` deshabilitado por defecto salvo `TRUST_PROXY=true`; `AUTH_ALLOW_DEV_LOGIN=${AUTH_ALLOW_DEV_LOGIN:-false}` en `docker-compose.yml`.

### Integridad de Base de Datos y Lógica de Negocio
- Migración `server/drizzle/0005_audit_integrity_security.sql`: integra formalmente `legacy_tod_archive` al esquema Drizzle, incorpora restricciones `CHECK` e índices faltantes (`schedule_exceptions_worker_id_idx`, `attendance_history_date_changed_idx`, índices funcionales `lower(section)` y `lower(department)`).
- Lock distribuido `pg_advisory_lock` y transacción compartidos sobre un único `PoolClient` en `server/src/db/migrate-cli.ts`.
- Unificación de `setNotFoundHandler` en `server/src/app.ts` (eliminando colisión al habilitar `STATIC_WEB_DIR` para ejecución autónoma).
- Cascada transaccional completa al renombrar secciones (`workers`, `attendance_records`, `section_schedules`, `worker_assignments`, `schedule_exceptions`, `configuration_audit_logs`) y validación referencial antes de eliminar secciones.
- Bloqueo atómico `UPDATE ... WHERE status='APPLIED' RETURNING *` en rollback de importaciones y transacciones de protección de último administrador activo en `server/src/modules/admin/routes.ts`.
- Búsqueda de trabajadores en backend compatible con RUT ingresado con o sin puntos/guiones (`workers/repository.ts`).
- Cierre ordenado de `standalone.ts` y `PGlite` mediante señal `SHUTDOWN` / `STDIN_EOF` desde el lanzador Windows para garantizar persistencia completa de transacciones en disco.
- Preservación íntegra de campos extendidos (`scheduleCode`, `rotatingShiftCode`, `typeCode`, metadata `PP`/`AT`/`AC`/`PC`) en `GET /api/backup/export` y `POST /api/backup/restore`.

### Arquitectura, Rendimiento y Calidad
- Compilación nativa backend a JavaScript ESM (`server/tsconfig.build.json`, `tsc -p tsconfig.build.json`), ejecución multi-stage en `server/Dockerfile`, y eliminación de `@electric-sql/pglite` desde `devDependencies` hacia `dependencies` para soportar modo autónomo sin dependencias externas.
- Optimización de bundle frontend mediante división de módulos en `vite.config.ts` (`react-vendor`, `spreadsheet-vendor`, `pdf-vendor`) e importación dinámica tipada de `pdfjs-dist`, logrando construcción en ~1.4–1.6s sin fragmentos propios superiores a 500 kB y cero advertencias de Vite.
- Eliminación de archivo huérfano `cambiaso-logo-light.jpg`, código muerto (`getEffectiveWorkDaysInMonth`, `StorageResult`, `removeSection`, `resetSections`, `updateSectionName`), y configuración estricta en `tsconfig.json`.
- Trazabilidad de extremo a extremo con `X-Request-Id` entre `apiClient.ts` y Fastify + captura global de errores no controlados (`window` `error` / `unhandledrejection`).

### Experiencia de Usuario (UX/UI) y Accesibilidad
- Prevención de condiciones de carrera al cerrar sesión (`sessionEpochRef` en `AppContext.tsx`) y al cambiar de trabajador en historial diario (`historyReqIdRef` en `AttendanceCalendar.tsx`).
- Reseteo automático de selecciones masivas obsoletas al cambiar filtros o pestañas en `WorkersHubView.tsx` y `AttendanceCalendar.tsx`.
- Accesibilidad de teclado (`role="button"`, `tabIndex`, `Enter`/`Space`), foco encapsulado en modales con restauración de foco al cerrar (`BaseModal` y `ConfirmationModal`), atributos `aria-label` / `htmlFor` y mejoras de contraste en modo oscuro (`Gantt`, `Dashboard`, `ReportsView`, `WorkersHubView`, `AdminView`, `ImportsView`, `OutlookAiPreview`).

### Empaquetado y CI/CD
- Creación de suite nativa Windows Zero Dependencies (`ControlProLauncher.cs`, `ControlProSetup.cs`, `ControlProUninstall.cs`), scripts `scripts/package-release.ps1` y `scripts/verify-packages.ps1`, artefactos `DEBUG`, `PORTABLE_ZERO_DEPENDENCIES`, `SETUP_ZERO_DEPENDENCIES.exe`, `checksums_sha256.txt` y pipeline `.github/workflows/ci-release.yml`.
