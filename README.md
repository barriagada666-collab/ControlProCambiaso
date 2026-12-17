<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./src/assets/branding/cambiaso-logo-dark.jpg" />
  <source media="(prefers-color-scheme: light)" srcset="./src/assets/branding/cambiaso-logo-black.jpg" />
  <img alt="Cambiaso S.A.C. — Desde 1875" src="./src/assets/branding/cambiaso-logo-black.jpg" width="320" />
</picture>

# ControlPro Cambiaso

**Sistema Integral de Control de Asistencia, Turnos, Carta Gantt, Importación Inteligente IA (SubQ Savant 1.4) y Analítica Gerencial**  
*Cambiaso S.A.C. · División Industrial · Placilla, Valparaíso*

<br/>

[![CI & Release (main)](https://img.shields.io/github/actions/workflow/status/barriagada666-collab/ControlProCambiaso/ci-release.yml?branch=main&style=for-the-badge&logo=githubactions&logoColor=white&label=CI%20%26%20Release&color=025e87)](https://github.com/barriagada666-collab/ControlProCambiaso/actions/workflows/ci-release.yml?query=branch%3Amain)
[![Último Release](https://img.shields.io/github/v/release/barriagada666-collab/ControlProCambiaso?style=for-the-badge&logo=github&logoColor=082840&label=Release&color=c8a878)](https://github.com/barriagada666-collab/ControlProCambiaso/releases/latest)
[![Descargas Totales](https://img.shields.io/github/downloads/barriagada666-collab/ControlProCambiaso/total?style=for-the-badge&logo=windows&logoColor=white&label=Descargas%20Windows&color=1684a5)](https://github.com/barriagada666-collab/ControlProCambiaso/releases)
[![Licencia Corporativa](https://img.shields.io/badge/Cambiaso%201875-Uso%20Corporativo-082840?style=for-the-badge&logo=shield&logoColor=c8a878)](#-arquitectura-general)

[![React 19](https://img.shields.io/badge/React-19.3-0ea5e9?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite 8](https://img.shields.io/badge/Vite-8.4-7c3aed?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Fastify 5](https://img.shields.io/badge/Fastify-5.12-0f172a?style=for-the-badge&logo=fastify&logoColor=white)](https://fastify.dev/)
[![PostgreSQL / PGlite](https://img.shields.io/badge/PostgreSQL-Drizzle%20%2B%20PGlite-336791?style=for-the-badge&logo=postgresql&logoColor=white)](https://orm.drizzle.team/)
[![SubQ Savant 1.4](https://img.shields.io/badge/IA-SubQ%20Savant%201.4-6366f1?style=for-the-badge&logo=openai&logoColor=white)](https://docs.subq.ai/)

[![Pruebas Backend](https://img.shields.io/badge/Backend%20Tests-45%2F45%20OK-16a34a?style=for-the-badge&logo=vitest&logoColor=white)](#verificación-integral-y-pruebas-automatizadas)
[![Pruebas Frontend](https://img.shields.io/badge/Frontend%20Tests-108%2F108%20OK-16a34a?style=for-the-badge&logo=vitest&logoColor=white)](#verificación-integral-y-pruebas-automatizadas)
[![Auditoría de Seguridad](https://img.shields.io/badge/Prod%20Audit-0%20Vulnerabilidades-059669?style=for-the-badge&logo=dependabot&logoColor=white)](#verificación-integral-y-pruebas-automatizadas)
[![Accesibilidad](https://img.shields.io/badge/Contrast-WCAG%202.2%20AA-0284c7?style=for-the-badge&logo=accessibility&logoColor=white)](#identidad-visual-y-uxui)
[![Windows Zero Deps](https://img.shields.io/badge/Windows%20x64-Zero%20Dependencies-10b981?style=for-the-badge&logo=windows11&logoColor=white)](#-distribución-y-empaquetado-windows-debug-portable-y-setup)

<br/>

<img src="./src/assets/branding/cambiaso-industrial-banner.jpg" alt="Cambiaso División Mantención Industrial — Placilla, Valparaíso" width="680" />

</div>

---

## Descargas Directas Oficiales — v1.2.2 (Windows x64)

Haz clic directamente en cualquiera de los paquetes oficiales para descargar el ejecutable o el instalador sin pasos previos:

[![Descargar Setup EXE](https://img.shields.io/badge/Descargar%20Setup%20(.exe)-Zero%20Dependencies-025e87?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_SETUP_ZERO_DEPENDENCIES.exe)
[![Descargar Portable ZIP](https://img.shields.io/badge/Descargar%20Portable%20(.zip)-Zero%20Dependencies-1684a5?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_PORTABLE_ZERO_DEPENDENCIES.zip)
[![Descargar Debug ZIP](https://img.shields.io/badge/Descargar%20Debug%20(.zip)-Node.js%2022%2B-082840?style=for-the-badge&logo=visualstudiocode&logoColor=c8a878)](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_DEBUG.zip)
[![Verificar SHA-256](https://img.shields.io/badge/SHA--256-checksums__sha256.txt-059669?style=for-the-badge&logo=letsencrypt&logoColor=white)](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/checksums_sha256.txt)

| Archivo Oficial (`v1.2.2`) | Descripción | Requisitos externos | Descarga Directa |
|---|---|---|---|
| **Setup Zero Dependencies (`.exe`)** | Instalador nativo .NET 4 x64 con interfaz gráfica Cambiaso, soporte silencioso `/S --dir=<ruta>`, registro de desinstalación y actualización preservando `data/`. | Ninguno | [`ControlProCambiaso_v1.2.2_SETUP_ZERO_DEPENDENCIES.exe`](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_SETUP_ZERO_DEPENDENCIES.exe) |
| **Portable Zero Dependencies (`.zip`)** | Ejecutar `ControlProCambiaso.exe` directamente desde cualquier carpeta con persistencia automática en `data\pglite` y logs en `logs\`. | Ninguno | [`ControlProCambiaso_v1.2.2_PORTABLE_ZERO_DEPENDENCIES.zip`](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_PORTABLE_ZERO_DEPENDENCIES.zip) |
| **Distribución Debug (`.zip`)** | Build compilado ESM con `.js.map`, fuentes `server/src`, migraciones `0000..0006`, SPA compilada e `Iniciar_Debug.ps1`. | Node.js `>= 22` | [`ControlProCambiaso_v1.2.2_DEBUG.zip`](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/ControlProCambiaso_v1.2.2_DEBUG.zip) |
| **`checksums_sha256.txt`** | Hash SHA-256 de todos los artefactos oficiales generados por CI y validados en entorno limpio. | — | [`checksums_sha256.txt`](https://github.com/barriagada666-collab/ControlProCambiaso/releases/download/v1.2.2/checksums_sha256.txt) |

> **Nota sobre GitHub:** Los archivos descargables están publicados en [**GitHub Releases → Assets (`v1.2.2 Latest`)**](https://github.com/barriagada666-collab/ControlProCambiaso/releases/tag/v1.2.2) y en los botones superiores. El panel lateral **Packages** corresponde únicamente a registros Docker/npm y no se utiliza para instaladores Windows.

---

## Control de Asistencia e Inasistencia en Planta

<div align="center">
  <img src="./src/assets/branding/control-asistencia-planta.png" alt="Control de asistencia e inasistencia en planta — División Mantención Industrial, Placilla, Valparaíso" width="320" />
  <p><em>Control de asistencia e inasistencia en planta · División Mantención Industrial · Placilla, Valparaíso</em></p>
</div>

- **Asistencia en planta:** marcación diaria por trabajador con los códigos oficiales `P` (presente), `AT` (atraso), `PP` (retiro anticipado o permiso) y `PC` (pacto compensatorio).
- **Inasistencia:** `AS` (ausente sin aviso) y `AC` (ausente con aviso); `LIC` (licencia médica) y `VAC` (vacaciones) se registran como ausencia justificada, mientras que `PE` (permiso especial) y `LIB` (libre programado) no suman inasistencia.
- **Estado del trabajador:** solo los trabajadores activos aparecen en los selectores de marcación, asignaciones, importaciones y reportes operativos. Al desactivar un trabajador se conservan sus registros históricos, y al reactivarlo vuelve a estar disponible de inmediato.
- **Trazabilidad:** cada cambio de asistencia queda en el historial con usuario, fecha, hora y origen; las importaciones quedan auditadas y pueden revertirse por lote.
- **Salidas:** calendario mensual, carta Gantt, informes por sección y exportaciones **CSV / XLSX / PDF A4 apaisado**.

---

## Identidad Visual y UX/UI

- Paleta corporativa oficial **Cambiaso 1875**: Azul Naval (`#082840`), Azul Petrol (`#025E87`), Cyan Industrial (`#1684A5`) y Dorado Corporativo (`#C8A878`).
- Tema **Claro y Oscuro** con cambio atómico sin parpadeos y contraste legible **WCAG AA**.
- Separadores difuminados (`.divider-fade`, `.divider-fade-v`) y tarjetas `.surface-card` consistentes en todos los módulos.
- Iconos corporativos de alta resolución (`256×256 px` ICO para Windows Explorer/Setup, SVG vectorial y `180×180 px` Apple Touch Icon en `public/`).

---

## Arquitectura general

- **Frontend (`src/`):** React 19 + TypeScript estricto + Vite 8 + Tailwind CSS 4.
  - Módulos con carga diferida (`React.lazy`) y división optimizada de bundles (`react-vendor`, `spreadsheet-vendor`, `pdf-vendor`), trazabilidad `X-Request-Id` y registro estructurado en navegador.
  - **7 módulos integrados:**
    1. **Inicio (Dashboard):** KPIs ejecutivos por sección, dotación activa/total, mes con más ausencias, **Evolución Mensual y Anual**, **Distribución por Tipo de Novedad**, rankings de ausentismo, atrasos y licencias médicas.
    2. **Calendario & Carta Gantt:** Vista mensual por sección/turno/jornada, validaciones horarias de atrasos (`AT`), salidas anticipadas (`PP`), pactos compensatorios (`PC`) y turnos que cruzan medianoche, edición masiva por checkboxes con vista previa y descargas **CSV / XLSX / PDF A4 apaisado**.
    3. **Trabajadores:** Directorio y tarjetas, fichas individuales, asignación histórica de turnos y secciones, vista tabla responsiva, edición CRUD masiva por checkboxes con confirmación previa, activación/desactivación individual y masiva, y eliminación controlada (lógica o definitiva) con vista previa de dependencias, respaldo previo, transacción y auditoría.
    4. **Importación IA:** Pegado directo de correos Outlook y matrices TSV pegadas desde Excel (Extrusión/Sellado), archivos `.xlsx`, `.xls`, `.csv`, `.pdf`, `.docx`, `.doc`, `.txt`, `.eml`, `.msg`, pipeline híbrido CSV + **SubQ Savant 1.4**, detección del origen por hoja o estructura, clasificación de coincidencias por RUT y nombre completo contra la base de datos, revisión con checkbox para asociar, reactivar, crear o excluir registros, cancelación en vivo (`AbortSignal`), minimización de PII (`AMB_*`), previsualización editable por lotes y rollback transaccional.
    5. **Informes:** Filtros combinables en tiempo real, gráficos donut y comparativas, navegación drill-down y exportación **XLSX con múltiples hojas** (con fórmulas `SUM`/`IF`) / CSV / PDF.
    6. **Mantenedores:** Secciones con color único, matriz semanal de jornadas (`Mañana`, `Tarde`, `Noche`), turnos rotativos oficiales (`Turno A`, `Turno B`, `Turno C`, `Turno D` — `TOD` bloqueado), feriados de Chile y catálogo central de novedades.
    7. **Administración:** Configuración cifrada `AES-256-GCM` de **SubQ Savant 1.4**, usuarios/roles/permisos, parámetros globales, respaldos JSON y tabla de auditoría inmutable (`configuration_audit_logs`, incluyendo registro de exportaciones **XLSX / CSV / PDF**).
- **Backend (`server/`):** Fastify 5 + TypeScript ESM (`NodeNext`) + Drizzle ORM + PostgreSQL / PGlite embebido.
  - Cliente oficial **SubQ Savant 1.4** (`subq-savant-1.4`) con protección anti-SSRF, caché SHA-256 acotado (5 min, máx. 60 entradas), detección de truncamiento y validación JSON estricta.
- **Empaquetado Windows Zero Dependencies (`packaging/`):** Lanzador (`ControlProLauncher.cs`), instalador GUI y `/S` (`ControlProSetup.cs`) y desinstalador seguro (`ControlProUninstall.cs`) compilados nativamente con .NET Framework 4 x64 embebiendo Node.js + PostgreSQL PGlite + SPA Vite.

---

## Catálogo Oficial de Asistencia (Regla Centralizada)

| Código | Significado | Clasificación estadística | Color |
|---|---|---|---|
| `P` | Presente | Asistencia | ![#10b981](https://img.shields.io/badge/P-Presente-10b981?style=flat-square) |
| `PP` | Presente c/ retiro anticipado o permiso | Asistencia con incidencia | ![#0d9488](https://img.shields.io/badge/PP-Salida%20c%2F%20Permiso-0d9488?style=flat-square) |
| `AT` | Atrasado | Asistencia con incidencia | ![#f97316](https://img.shields.io/badge/AT-Atrasado-f97316?style=flat-square) |
| `AS` | Ausente sin aviso | Inasistencia | ![#ef4444](https://img.shields.io/badge/AS-Sin%20Aviso-ef4444?style=flat-square) |
| `AC` | Ausente con aviso | Inasistencia | ![#f59e0b](https://img.shields.io/badge/AC-Con%20Aviso-f59e0b?style=flat-square) |
| `LIB` | Libre / Descanso programado | Descanso *(no suma inasistencia)* | ![#14b8a6](https://img.shields.io/badge/LIB-Libre-14b8a6?style=flat-square) |
| `LIC` | Licencia médica *(normaliza `L/C`, `L/M`, `L`)* | Ausencia justificada | ![#ec4899](https://img.shields.io/badge/LIC-Licencia-ec4899?style=flat-square) |
| `VAC` | Vacaciones *(normaliza `V`, `VA`)* | Ausencia justificada | ![#3b82f6](https://img.shields.io/badge/VAC-Vacaciones-3b82f6?style=flat-square) |
| `PE` | Permiso especial *(Matrimonio, Fallecimiento, Nacimiento, `C/P`)* | Permiso especial *(no suma inasistencia)* | ![#8b5cf6](https://img.shields.io/badge/PE-Permiso%20Especial-8b5cf6?style=flat-square) |
| `PC` | Pacto compensatorio | Acuerdo compensatorio | ![#0284c7](https://img.shields.io/badge/PC-Pacto%20Comp.-0284c7?style=flat-square) |

---

## Requisitos para desarrollo

- **Node.js** `22.12+` (verificado localmente en `v26.14.0` y en CI Linux/Windows sobre Node `22`).
- **PostgreSQL 15+** opcional (en desarrollo local se ejecuta con `dev:memory` / PGlite en memoria sin base externa).
- En entornos Windows corporativos donde `cmd.exe` esté deshabilitado, definir en PowerShell:
  ```powershell
  $env:npm_config_script_shell = "pwsh"
  ```

---

## Instalación y ejecución en desarrollo

```powershell
# 1. Instalar dependencias de frontend y backend
npm ci
Push-Location server; npm ci; Pop-Location

# 2. Arrancar backend en memoria (PGlite) en http://127.0.0.1:3001
Push-Location server
npm run dev:memory
Pop-Location

# 3. En otra terminal, arrancar frontend Vite en http://localhost:3000
npm run dev
```

Para producción con PostgreSQL externo, revisar [server/README.md](server/README.md) y [docker-compose.yml](docker-compose.yml).

---

## Verificación integral y pruebas automatizadas

```powershell
# Backend (tsc --noEmit, Vitest 45 pruebas, tsc -p tsconfig.build.json)
Push-Location server
npm run check
npm audit --omit=dev --audit-level=moderate
Pop-Location

# Frontend (tsc --noEmit, Vitest 108 pruebas, Vite build)
npm run check
npm audit --omit=dev --audit-level=moderate
```

---

## Distribución y empaquetado Windows (Debug, Portable y Setup)

Genera en `release/v1.2.2/` los tres artefactos reproducibles y `checksums_sha256.txt`:

```powershell
& .\scripts\package-release.ps1 -Version "1.2.2"
```

Validación automatizada en entorno limpio aislado (`PATH` sin Node ni PostgreSQL globales, persistencia PGlite tras reinicio, actualización `/S` conservando `data/` y desinstalación `/S` sin procesos residuales):

```powershell
& .\scripts\verify-packages.ps1 -Version "1.2.2"
```

---

## Estructura del repositorio

```text
.
├── index.html & index.tsx    Entrada web, favicons multirresolución y captura global de errores
├── public/                   Favicon vectorial (.svg), ICO de múltiples tamaños (16..256px) y apple-touch-icon
├── src/                      Frontend modular (assets/branding, context, domain, features, services, utils)
├── server/                   API Fastify 5, Drizzle ORM, migraciones 0000..0006, SubQ 1.4 y standalone.ts
├── packaging/                Fuentes C# nativas (.NET 4 x64), wizard_banner HiDPI y cambiaso.ico 256px
├── scripts/                  Empaquetador reproducible y verificador en entorno limpio Windows
├── .github/workflows/        Pipeline CI/CD y publicación automática de Releases en main y tags v*
├── CHANGELOG.md              Registro histórico de cambios técnicos y auditoría
└── RELEASE_NOTES.md          Notas de lanzamiento e integridad SHA-256
```
