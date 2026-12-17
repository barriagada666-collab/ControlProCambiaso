# ControlPro Cambiaso — Sistema Integral de Control de Asistencia

Aplicación web full-stack y distribución autónoma **Zero Dependencies** para Windows x64 destinada al control de asistencia, jornadas, turnos rotativos (`A`/`B`/`C`/`D`), feriados chilenos, Carta Gantt mensual, importador inteligente desde Outlook/Excel/PDF/DOCX/CSV/EML con **SubQ Savant 1.4**, reportes gerenciales con KPI y exportación **XLSX / CSV / PDF**.

---

## Arquitectura general

- **Frontend:** React 19 + TypeScript (modo estricto) + Vite 8 + Tailwind CSS (`src/`).
  - División de módulos mediante carga diferida (`React.lazy`) y `manualChunks` (`react-vendor`, `spreadsheet-vendor`, `pdf-vendor`) con trazabilidad `X-Request-Id` y registro estructurado en cliente.
- **Backend:** Fastify 5 + TypeScript ESM (`NodeNext`) + Drizzle ORM + PostgreSQL / PGlite embebido (`server/`).
  - Catálogo centralizado oficial de 10 códigos (`P`, `PP`, `AS`, `AC`, `LIB`, `LIC`, `PE`, `VAC`, `AT`, `PC`) compartido entre dominio backend/frontend, importador, calendario, informes y exportaciones.
  - Integración real backend con **SubQ Savant 1.4** (`subq-savant-1.4`, clave cifrada AES-256-GCM en base de datos, protección anti-SSRF y validación JSON estricta).
- **Empaquetado Windows Zero Dependencies:** Lanzador nativo .NET Framework 4 x64 (`packaging/ControlProLauncher.cs`), instalador con interfaz corporativa Cambiaso y modo silencioso `/S` (`packaging/ControlProSetup.cs`), y desinstalador seguro (`packaging/ControlProUninstall.cs`), empaquetando Node.js embebido + PostgreSQL PGlite persistente + frontend estático compilado.

---

## Requisitos para desarrollo

- **Node.js** `22.12+` (verificado en `v26.14.0`).
- **PostgreSQL 15+** opcional (en desarrollo local se puede ejecutar con `dev:memory` / PGlite sin base de datos externa).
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

# 3. En otra terminal, arrancar frontend Vite en http://127.0.0.1:5173
npm run dev
```

Para producción con PostgreSQL externo, revisar [server/README.md](server/README.md) y [docker-compose.yml](docker-compose.yml).

---

## Verificación integral y pruebas automatizadas

```powershell
# Backend (tsc --noEmit, Vitest 39 pruebas, tsc -p tsconfig.build.json)
Push-Location server
npm run check
Pop-Location

# Frontend (tsc --noEmit, Vitest 96 pruebas, Vite build)
npm run check
```

---

## Distribución y empaquetado Windows (Debug, Portable y Setup)

Genera en `release/v1.0.0/` los tres artefactos reproducibles y `checksums_sha256.txt`:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-release.ps1 -Version "1.0.0"
```

Validación automatizada en entorno limpio aislado (`PATH` sin Node ni PostgreSQL globales, pruebas de persistencia tras reinicio, actualización conservando `data/` y desinstalación `/S`):

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-packages.ps1 -Version "1.0.0"
```

### Formatos entregados

1. **`ControlProCambiaso_v1.0.0_PORTABLE_ZERO_DEPENDENCIES.zip`** — Descomprimir y ejecutar `ControlProCambiaso.exe`. No requiere Node.js ni PostgreSQL instalados. Persiste datos en `data/` y logs en `logs/`.
2. **`ControlProCambiaso_v1.0.0_SETUP_ZERO_DEPENDENCIES.exe`** — Instalador Windows (GUI y modo silencioso `/S --dir=<ruta>`). Conserva intacta la carpeta `data/` al actualizar y registra desinstalador en Agregar o quitar programas.
3. **`ControlProCambiaso_v1.0.0_DEBUG.zip`** — Compilación servidor + source maps `.js.map` + fuentes + web estática + `Iniciar_Debug.ps1` para depuración local.

---

## Estructura del repositorio

```text
.
├── index.tsx                 Punto de entrada React + captura global de errores
├── src/                      Frontend modular (context, domain, features, services, utils)
├── server/                   API Fastify 5, Drizzle ORM, migraciones 0000..0005 y standalone.ts
├── packaging/                Fuentes C# nativas (.NET 4 x64) y recursos visuales corporativos
├── scripts/                  Empaquetador reproducible y verificador en entorno limpio
├── .github/workflows/        Pipeline CI/CD y release en GitHub Actions
├── CHANGELOG.md              Registro de cambios técnicos y de auditoría
└── RELEASE_NOTES.md          Notas de lanzamiento e integridad SHA-256
```
