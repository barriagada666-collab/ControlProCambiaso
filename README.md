# ControlProCambiaso

<p align="center">
  <img src="assets/logo.svg" alt="Logo de la aplicación" width="110" />
</p>

[![React](https://img.shields.io/badge/React-0891b2?style=for-the-badge&labelColor=164e63&logo=react&logoColor=white)](https://react.dev) [![Vite](https://img.shields.io/badge/Vite-646cff?style=for-the-badge&labelColor=1e1b4b&logo=vite&logoColor=white)](https://vite.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=for-the-badge&labelColor=1e3a8a&logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06b6d4?style=for-the-badge&labelColor=164e63&logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![Node](https://img.shields.io/badge/Node-339933?style=for-the-badge&labelColor=14532d&logo=node.js&logoColor=white)](https://nodejs.org)

Aplicación web de **control de asistencia interna** para gestionar trabajadores,
marcar asistencia/ausencias, importar planillas y exportar reportes PDF.

## Características

- **Roles**: Administrador, Supervisor y Visualizador.
- **Personal**: alta, edición, archivado/restauración y búsqueda de trabajadores.
- **Asistencia**: calendario mensual con registro de presente, ausente, atraso,
  licencia, vacaciones y permiso.
- **Importación inteligente** de Excel/CSV:
  - Detecta la fila de encabezados aunque el archivo traiga títulos arriba.
  - Reconoce columnas de nombre, RUT, sección, fecha y tipo de ausencia.
  - Soporta formato largo (una fila por marca) y formato ancho (una columna por día).
  - Valida RUT, evita duplicados y genera un log de errores descargable.
- **Persistencia local** de trabajadores, asistencia, secciones y tema.
- **Exportación PDF** del reporte diario.
- **Modo claro/oscuro** y diseño responsive.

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
npm run dev      # servidor de desarrollo
npm run build    # build de producción en dist/
npm run preview  # previsualiza el build
npx tsc --noEmit # verificación de tipos
```

## Estructura

```
index.tsx             Punto de entrada de React
index.html            HTML base
src/                  Código fuente (React + TypeScript)
  components/         UI y layout
  context/            Estado global y persistencia
  features/           Login, personal, asistencia, importación, dashboard
  services/           Exportación PDF
  utils/              RUT, fechas, estadísticas
public/               Recursos estáticos
vite.config.ts        Configuración de Vite
```
