# Release Notes — ControlPro Cambiaso v1.1.0

**Fecha:** 2026-12-17  
**Rama:** `audit/integral`  
**Etiqueta previa:** `v1.0.0`

---

## Resumen de la versión

La versión **v1.1.0** incorpora mejoras de contraste y separadores difuminados en toda la interfaz, KPIs gerenciales por sección en el Dashboard (incluyendo mes crítico, desglose por tipo y rankings de ausencias y licencias), soporte nativo para matrices pegadas desde Excel/Outlook en el importador, exportación reparada de Carta Gantt en CSV, Excel (.xlsx) estilizado multi-hoja y PDF apaisado A4, además de edición por lotes mediante checkboxes en Carta Gantt, Importación IA y Trabajadores.

---

## Artefactos oficiales (`release/v1.1.0/`)

| Artefacto | Tamaño | SHA-256 |
|---|---|---|
| `ControlProCambiaso_v1.1.0_PORTABLE_ZERO_DEPENDENCIES.zip` | 53.59 MB | `94a1208c2df64dfe7d1d4bec454d7c20b2244f1a0467d1f2461dc5297a456dc9` |
| `ControlProCambiaso_v1.1.0_SETUP_ZERO_DEPENDENCIES.exe` | 53.79 MB | `be625713015d7c2462a9cdc026af5fa7055ad98e678f768dcd86435b626ca147` |
| `ControlProCambiaso_v1.1.0_DEBUG.zip` | 15.71 MB | `ccc2876b60034328800f1ebeb639b2dac9bce24b2c25606038fb1b77f537b316` |

### Verificación de integridad (PowerShell)

```powershell
Get-FileHash -Algorithm SHA256 .\ControlProCambiaso_v1.1.0_*
```

Comparar los resultados contra [checksums_sha256.txt](release/v1.1.0/checksums_sha256.txt).

## Evidencia de validación v1.1.0

- **Backend (`server/`):** `tsc --noEmit` (0 errores), **39/39 pruebas** Vitest + PGlite aprobadas, `tsc -p tsconfig.build.json` limpio, `0` vulnerabilidades de producción (`npm audit --omit=dev`).
- **Frontend:** `tsc --noEmit` (0 errores), **99/99 pruebas** Vitest aprobadas en 16 archivos (incluye matriz TSV pegada Extrusión Noviembre 2026, KPIs ejecutivos por sección y libro XLSX multi-hoja), `vite build` sin advertencias ni chunks propios > 500 kB, `0` vulnerabilidades de producción.
- **Pruebas E2E en navegador real (`http://localhost:3000`):** login Administrador con backend `API DB`, pegado completo de matriz TSV `ASISTENCIA SECCION EXTRUSION NOVIEMBRE 2026`, edición batch con checkboxes en Importación IA/Trabajadores/Gantt, verificación visual de KPIs en Dashboard en modo claro/oscuro, y descargas reales desde Carta Gantt de `Carta_Gantt_2026-11.csv` (1.859 B), `Carta_Gantt_2026-11.xlsx` (5.379 B) y `Carta_Gantt_2026-11.pdf` (105.034 B) con `0` errores de consola.
- **Empaquetado Windows limpio (`scripts/verify-packages.ps1 -Version "1.1.0"`):** SHA-256 verificados, ejecución autónoma Portable sin Node/PG en PATH, persistencia tras reinicio, Setup silencioso `/S`, `DisplayVersion = 1.1.0` en Registro de Windows, actualización conservando BD y desinstalación limpia con `0` procesos residuales.

---

# Historial: Release Notes v1.0.0

La versión **v1.0.0** consolida la auditoría técnica integral de seguridad, integridad relacional, lógica de asistencia chilena, optimización de rendimiento frontend/backend, accesibilidad UI y empaquetado autónomo para Windows x64 (**Zero Dependencies**).

No requiere instalación previa de Node.js, PostgreSQL ni Docker para operar en equipos de usuario final mediante los paquetes **Portable** o **Setup**.

---

## Artefactos oficiales (`release/v1.0.0/`)

| Artefacto | Tamaño | SHA-256 |
|---|---|---|
| `ControlProCambiaso_v1.0.0_PORTABLE_ZERO_DEPENDENCIES.zip` | 53.58 MB | `ea6deef64fb938e4e2d00338c7b1b3bfec1a9410f78ad7156d03781adcd76be7` |
| `ControlProCambiaso_v1.0.0_SETUP_ZERO_DEPENDENCIES.exe` | 53.78 MB | `53375539da4e25688ffe4979a48c0e7dd95939ddfb1754150f7712b0eaa55343` |
| `ControlProCambiaso_v1.0.0_DEBUG.zip` | 15.70 MB | `e858cebef7c43741cc61d40c03d87f2234dece67f05b4dfcd39e89a28589eeea` |

### Verificación de integridad (PowerShell)

```powershell
Get-FileHash -Algorithm SHA256 .\ControlProCambiaso_v1.0.0_*
```

Comparar los resultados contra [checksums_sha256.txt](release/v1.0.0/checksums_sha256.txt).

---

## Guía rápida de instalación y uso

### 1. Instalador Zero Dependencies (`SETUP_ZERO_DEPENDENCIES.exe`)
- **Instalación interactiva:** Ejecutar doble clic sobre `ControlProCambiaso_v1.0.0_SETUP_ZERO_DEPENDENCIES.exe` y elegir destino (por defecto `%LocalAppData%\ControlProCambiaso`). No solicita elevación de administrador ni dependencias externas.
- **Instalación silenciosa (despliegue TI):**
  ```powershell
  .\ControlProCambiaso_v1.0.0_SETUP_ZERO_DEPENDENCIES.exe /S --dir="C:\Apps\ControlProCambiaso"
  ```
- **Actualización segura:** Al ejecutar una nueva versión sobre la carpeta existente, la base de datos en `data\` y registros en `logs\` se conservan intactos.
- **Desinstalación:** Desde *Configuración → Aplicaciones* o ejecutando `Uninstall.exe` (incluye opción explícita para conservar o purgar `data\` y modo silencioso `/S`).

### 2. Portable Zero Dependencies (`PORTABLE_ZERO_DEPENDENCIES.zip`)
1. Descomprimir el `.zip` en cualquier carpeta con permisos de escritura.
2. Ejecutar `ControlProCambiaso.exe`.
3. Se iniciará automáticamente el servidor local en `http://127.0.0.1:4173` (o puerto disponible), abriendo el navegador con la base PostgreSQL embebida en `data\pglite`.
4. Para detener de forma ordenada el servidor asegurando el volcado completo de base de datos, presionar **"Detener Servidor y Salir"** en la ventana o cerrar la ventana de control.

### 3. Distribución Debug (`DEBUG.zip`)
Incluye código compilado ESM con mapas fuente (`.js.map`), fuentes TypeScript del servidor, migraciones SQL `0000..0005`, build estático `web/`, `.env.debug.example` y script `Iniciar_Debug.ps1` con `--enable-source-maps`.

---

## Evidencia de validación previa al lanzamiento

- **Backend (`server/`):** `tsc --noEmit` (0 errores), **39/39 pruebas** Vitest + PGlite aprobadas (incluyendo integración SubQ Savant 1.4, aislamiento `STATIC_WEB_DIR` y redacción médica), `tsc -p tsconfig.build.json` limpio.
- **Frontend:** `tsc --noEmit` (0 errores), **96/96 pruebas** Vitest aprobadas, `vite build` sin advertencias ni chunks por encima de 500 kB.
- **Vulnerabilidades runtime (`npm audit --omit=dev`):** **0** vulnerabilidades reportadas tanto en raíz como en `server/`.
- **Pruebas en entorno limpio Windows (`scripts/verify-packages.ps1`):** SHA-256 verificado, arranque autónomo con `PATH` limpio sin Node.js/PostgreSQL globales, escritura y persistencia comprobada tras reinicio completo, actualización in-place conservando base de datos, y desinstalación `/S` sin residuos ni procesos huérfanos.
