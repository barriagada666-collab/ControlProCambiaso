# ControlProCambiaso

<p align="center">
  <img src="assets/logo.svg" alt="Logo de la aplicación" width="110" />
</p>

[![React](https://img.shields.io/badge/React-0891b2?style=for-the-badge&labelColor=164e63&logo=react&logoColor=white)](https://react.dev) [![Vite](https://img.shields.io/badge/Vite-646cff?style=for-the-badge&labelColor=1e1b4b&logo=vite&logoColor=white)](https://vite.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=for-the-badge&labelColor=1e3a8a&logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06b6d4?style=for-the-badge&labelColor=164e63&logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![Node](https://img.shields.io/badge/Node-339933?style=for-the-badge&labelColor=14532d&logo=node.js&logoColor=white)](https://nodejs.org)

Aplicación web de **control de asistencia interna** para gestionar trabajadores,
marcar asistencia/ausencias, importar planillas y exportar reportes PDF.

## Características

- **Roles**: Administrador, Supervisor y Visualizador, con rutas y acciones por permiso.
- **Dashboard y analítica diaria**: KPIs de dotación, asistencia/puntualidad, atrasos, ausencias (incluyendo desglose `AS` sin aviso), cola de **Sin Registro Hoy** y exportación a PDF y CSV.
- **Personal**: alta, edición, archivado/restauración, búsqueda sin acentos, foto comprimida antes de guardarse.
- **Asistencia y Carta Gantt interactiva**:
  - Calendario mensual, vista de **Pase de lista (Lote)** con selección múltiple y registro rápido (`P`, `AT`, `AS`, `L`, `V`, `PE`), y registro por **rango de fechas** (opcional omitir fines de semana/feriados).
  - **Carta Gantt mensual** interactiva (celdas editables por clic), resumen mensual por trabajador (`P`, `AT`, `AUS`, `JUS`) y exportación CSV.
  - Comentarios obligatorios en casos justificados y confirmación al sobrescribir o borrar.
- **Importación inteligente y editor de no importados** (`.xlsx` multi-hoja y `.csv` UTF-8/Windows-1252):
  - Detecta la fila de encabezados, período (mes/año en títulos o nombre de hoja) y sección sugerida.
  - Soporta columnas de trabajador extendidas (Cargo, Turno, Fecha ingreso), RUT/Código, formato largo y ancho (`1..31`), y códigos de planilla (`PP`/`P/P`, `AS`, `AC`, `AT`/`A/T`, `PE`/`C/P`, `L`/`L/M`, `V`, `C/T`, `PC`, omitiendo días `LIB`).
  - **Edición en línea** de filas inválidas, creación rápida de trabajadores faltantes con revalidación automática y bandeja persistente **Registros no importados** para corregir y reintentar sin perder datos.
- **Menú CRUD integral (`Gestión CRUD`)**: administración centralizada de Trabajadores (CRUD + cambios masivos de sección/turno/estado + borrado definitivo Admin + carga demo), Secciones (crear, renombrar con cascada y eliminar), Asistencias (CRUD, filtro por rango, borrado masivo y CSV) y cola de No importados.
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
