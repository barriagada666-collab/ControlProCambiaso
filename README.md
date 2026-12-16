# ControlProCambiaso

<p align="center">
  <img src="assets/logo.svg" alt="Logo de la aplicación" width="110" />
</p>

[![React](https://img.shields.io/badge/React-0891b2?style=for-the-badge&labelColor=164e63&logo=react&logoColor=white)](https://react.dev) [![Vite](https://img.shields.io/badge/Vite-646cff?style=for-the-badge&labelColor=1e1b4b&logo=vite&logoColor=white)](https://vite.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=for-the-badge&labelColor=1e3a8a&logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06b6d4?style=for-the-badge&labelColor=164e63&logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![Node](https://img.shields.io/badge/Node-339933?style=for-the-badge&labelColor=14532d&logo=node.js&logoColor=white)](https://nodejs.org)

Aplicación web de **control de asistencia interna** para gestionar trabajadores,
marcar asistencia/ausencias, importar planillas y exportar reportes PDF.

## Características

- **Roles**: Administrador, Supervisor y Visualizador, con rutas y acciones por permiso.
- **Personal**: alta, edición, archivado/restauración, búsqueda sin acentos, foto
  comprimida antes de guardarse.
- **Asistencia**: calendario mensual con presente, ausente, atraso, licencia,
  vacaciones y permiso; comentarios obligatorios en casos justificados y
  confirmación al sobrescribir o borrar.
- **Carta Gantt mensual**: trabajadores agrupados por sección con los días del
  mes (día y número) y los tipos `AS` ausencia sin aviso, `AC` ausencia con
  aviso, `V` vacaciones, `PP` presente con permiso, `AT` atrasado,
  `PE` permiso especial y `L` licencia.
- **Importación inteligente** de Excel (`.xlsx`) y CSV (`.csv`):
  - Detecta la fila de encabezados aunque el archivo traiga títulos arriba.
  - Reconoce columnas de nombre, RUT, sección, fecha y tipo de ausencia.
  - Soporta formato largo (una fila por marca) y ancho (una columna por día).
  - Fechas en múltiples formatos (serial de Excel, ISO, dd/mm/aaaa, meses en español).
  - Coincidencia de trabajadores por RUT, nombre exacto o similitud por tokens sin ambigüedades.
  - Valida RUT, evita duplicados y genera un log de errores descargable (con protección CSV).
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
