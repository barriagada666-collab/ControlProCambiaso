# ControlProCambiaso

<p align="center">
  <img src="assets/logo.svg" alt="Logo de la aplicación" width="110" />
</p>

[![React](https://img.shields.io/badge/React-0891b2?style=for-the-badge&labelColor=164e63&logo=react&logoColor=white)](https://react.dev) [![Vite](https://img.shields.io/badge/Vite-646cff?style=for-the-badge&labelColor=1e1b4b&logo=vite&logoColor=white)](https://vite.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=for-the-badge&labelColor=1e3a8a&logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06b6d4?style=for-the-badge&labelColor=164e63&logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![Node](https://img.shields.io/badge/Node-339933?style=for-the-badge&labelColor=14532d&logo=node.js&logoColor=white)](https://nodejs.org)

Aplicación web de **control de asistencia interna** para gestionar trabajadores,
marcar asistencia/ausencias, importar planillas y exportar reportes PDF.

## Características

- **Roles**: Administrador, Supervisor y Visualizador, con rutas y acciones por permiso.
- **Dashboard y Módulo Gerencial `Informes`**:
  - KPIs de dotación, asistencia/puntualidad, inasistencias (`%` y conteos), licencias, permisos, vacaciones, atrasos y variación por período.
  - Filtros combinables en tiempo real (año, mes, rango de fechas, día puntual, trabajador, RUT, sección, departamento, tipo de novedad, justificación y responsable).
  - Gráficos interactivos SVG (evolución mensual por líneas, comparativa de secciones en barras, distribución circular/donut por novedad, rankings de inasistencia) con navegación directa al detalle (*drill-down*) y exportación a **Excel (`.xlsx` multi-hoja), CSV, PDF e Impresión**.
- **Catálogo Administrable de Novedades (`Novedades`)**: creación, edición y activación/desactivación de novedades configurables (`Presente`, `Inasistencia`, `Inasistencia justificada`, `Licencia médica`, `Permiso administrativo`, `Vacaciones`, `Atraso`, `Permiso sin goce`, `Comisión de servicio`, `Capacitación`, `Suspensión`, `Otro` y personalizadas) con colores y siglas propias.
- **Asistencia, Carta Gantt Mensual y Modal Diario**:
  - **Carta Gantt mensual interactiva**: navegación por mes/año, agrupación por sección o departamento, filtros combinados, totales diarios y mensuales, y exportación `.xlsx`/`.csv`.
  - **Modal de registro diario**: carga automática de datos del trabajador y sección desde BD (con cambio manual), catálogo completo de novedades, **motivo**, **documento justificativo**, **usuario responsable**, confirmación previa al guardar/modificar y pestaña de **Historial de cambios**.
  - **Pase de lista (Lote)** y registro por **rango de fechas** (opcional omitir fines de semana/feriados).
- **Importador Inteligente Outlook & Multi-Formato (`Importar`)**:
  - **Modalidad A (Pegado directo desde Outlook)**: extrae fechas, rangos, nombres, RUT en formatos variados, retiros con horario, licencias (`L/M`), atrasos y permisos; detecta duplicados, conflictos contra BD, registros incompletos y anomalías de fecha proponiendo correcciones sin tocar la BD sin confirmación humana.
  - **Modalidad B (Archivos)**: soporta `.xlsx`, `.xls` (BIFF8 y HTML/XML), `.csv`, `.pdf`, `.docx`, `.txt`, `.eml` y `.msg` incluyendo extracción de archivos adjuntos de correos.
  - Transacciones atómicas con **Auditoría de Lotes** y **Rollback** por Administrador, más cola persistente **Registros no importados**.
- **Menú CRUD integral (`Gestión CRUD`)**: administración de Trabajadores (incluyendo departamento y cambios masivos), Secciones (con cascada), Asistencias, No importados y **Respaldo / Recuperación JSON** + bitácora global.
- **Persistencia dual (API PostgreSQL / Local)**:
  - Cuando la API en `server/` está disponible (proxy `/api` en Vite o Caddy), autentica con JWT y persiste en PostgreSQL de forma transaccional (incluidos lotes masivos).
  - Si se ejecuta sin backend, funciona automáticamente con `localStorage` validado.
- **Exportación PDF** del reporte diario.
- **Modo claro/oscuro**, diseño responsive y menú móvil.
- **Manejo de errores**: ErrorBoundary por vista, validación de almacenamiento y
  avisos al usuario.

## Requisitos

- Node.js `20.19+` o `22.12+` (requisito de Vite 8).

## Ejecución local

```sh
npm install
npm run dev
```

Abre <http://localhost:3000>.

## Scripts

```sh
npm run dev        # servidor de desarrollo
npm run build      # build de producción en dist/
npm run preview    # previsualiza el build
npm test           # pruebas unitarias (Vitest)
npm run typecheck  # verificación de tipos estricta
npm run check      # typecheck + tests + build
```

## API y backend (opcional)

El frontend funciona por sí solo con `localStorage`, pero el repositorio incluye una
API real en `server/` (Fastify + Drizzle + PostgreSQL) con autenticación JWT/Keycloak,
validación Zod, migraciones SQL y pruebas de integración.

```sh
# Sin Docker ni PostgreSQL: API en memoria (PGlite)
cd server
npm install
npm run dev:memory   # http://localhost:3001

# Con Docker (PostgreSQL, Valkey, MinIO, API y web)
cp .env.example .env
docker compose up --build
# web: http://localhost:3000 · api: http://localhost:3001 · minio: http://localhost:9001
```

Más detalles, variables de entorno y endpoints en [`server/README.md`](server/README.md).

## Estructura

```
index.tsx             Punto de entrada de React
index.html            HTML base
src/
  components/         UI, layout y ErrorBoundary
  config/             Configuración y reglas de negocio
  context/            Estado global, persistencia validada y notificaciones
  features/           Login, personal, asistencia, importación y dashboard
    attendance/       Calendario, carta Gantt y utilidades de mapeo
    imports/          ImportsView (UI) + importParser (lógica pura)
  hooks/              useSections, useToast
  services/           Cliente HTTP tipado (`apiClient`) y exportación PDF
  utils/              RUT, fechas, feriados, estadísticas, imágenes, logger y storage
public/               Recursos estáticos
server/               API (Fastify + Drizzle + PostgreSQL) y sus pruebas
docker-compose.yml    Infraestructura OSS completa
Dockerfile.web        Imagen de la web (build Vite + Caddy)
vite.config.ts        Configuración de Vite
tsconfig.json         TypeScript en modo estricto
```
