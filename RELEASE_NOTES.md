# Release Notes — ControlPro Cambiaso v1.3.0

**Fecha:** 2026-12-17  
**Rama:** `main`  
**Etiqueta previa:** `v1.2.2`

## Qué cambia en v1.3.0

- **Gestión masiva de trabajadores:** checkbox por fila, contador de seleccionados, selección de todos los resultados filtrados y acciones masivas de **activar**, **desactivar** y **eliminar** con vista previa de dependencias, confirmación y auditoría. Los inactivos salen de los selectores operativos y siguen visibles en mantenedor e históricos.
- **Limpieza de base de datos:** tarjeta administrativa con vista previa de tablas afectadas/conservadas, modalidades *datos operativos* y *restablecimiento total*, respaldo verificado y descargable, frase de confirmación, transacción y registro de auditoría.
- **Catálogo de asistencia normalizado:** `A`, `C/P` y `C/T` pasan a ser categorías propias; equivalencias centralizadas (`A/T → AT`, `V → VAC`, `L/M → LIC`, `L → LIC`, `P/P → PP`) aplicadas en importador, IA, calendario, Gantt, dashboard, informes y exportaciones. `CP` y `CT` quedan pendientes de clasificación humana.
- **Migración `0007`:** siembra idempotente de los códigos nuevos del catálogo.
- **Verificación:** typecheck frontend/backend sin errores, `109/109` pruebas frontend y `47/47` pruebas backend.

---

# Release Notes — ControlPro Cambiaso v1.2.2

**Fecha:** 2026-12-17  
**Rama:** `main`  
**Etiqueta previa:** `v1.2.1`

## Qué cambia en v1.2.2

- **Descargas directas visibles en 1 clic (`README.md` y GitHub Releases):**
  - Se añadieron badges de descarga directa (`.exe`, `.zip` Portable, `.zip` Debug y `checksums_sha256.txt`) en la parte superior de `README.md`, junto con nota aclaratoria diferenciando **GitHub Releases → Assets** del panel lateral *Packages*.
  - El workflow `.github/workflows/ci-release.yml` ahora genera `${{ runner.temp }}/release_body.md` con una tabla compacta de enlaces CDN directos, tamaños reales en MB y sumas SHA-256 reales de CI (`make_latest: true`), manteniendo visibles de inmediato los **Assets** descargables en la página del Release sin quedar ocultos tras el historial acumulado.
- **Verificación integral v1.2.2:**
  - **Backend (`@controlpro/api` v1.2.2):** `tsc --noEmit`, `39/39` pruebas Vitest OK, `tsc -p tsconfig.build.json` y `npm audit --omit=dev --audit-level=moderate` con `0` vulnerabilidades.
  - **Frontend (`controlpro-cambiaso` v1.2.2):** `tsc --noEmit`, `105/105` pruebas Vitest OK (`17` archivos), `vite build` limpio en `2.47s` y `npm audit --omit=dev --audit-level=moderate` con `0` vulnerabilidades.
  - **Endurecimiento del empaquetado Windows (`.NET 4 x64`):**
    - `ControlProCambiaso.exe --stop` ahora espera hasta la liberación real del mutex de PGlite (hasta `10s`) para evitar condiciones de carrera durante actualizaciones o desinstalaciones.
    - `Setup.exe`, `Uninstall.exe` y `scripts/verify-packages.ps1` esperan correctamente al cierre, reintentan eliminaciones/sobrescrituras transitorias, evitan retener el directorio de instalación y emiten `::error::` en fallos de CI.
  - **Artefactos locales Windows x64 (Node `v26.14.0`) verificados en entorno limpio aislado:**
    - `ControlProCambiaso_v1.2.2_DEBUG.zip` (`15.77 MB` / `16,540,262 B`) — SHA-256 `0d1e84f8fe95683fc0d499bee7f96306bb045c7650dfd3cf038625715f4a899f`
    - `ControlProCambiaso_v1.2.2_PORTABLE_ZERO_DEPENDENCIES.zip` (`53.67 MB` / `56,279,371 B`) — SHA-256 `87bbeb5fc55132e18f1de356ad4d1ffd787328af50666e858b4a7315904a44a3`
    - `ControlProCambiaso_v1.2.2_SETUP_ZERO_DEPENDENCIES.exe` (`54.36 MB` / `57,003,520 B`) — SHA-256 `7915510e77f30d490758a1d73f0d2ba0927c84d5954a304e98024a9786841ea1`
  - **Nota:** Los binarios publicados en GitHub Releases los genera GitHub Actions `windows-latest` sobre Node `22`, acompañados siempre de su `checksums_sha256.txt` verificado directamente en la misma página de Release.

---

# Release Notes — ControlPro Cambiaso v1.2.1

**Fecha:** 2026-12-17  
**Rama:** `main`  
**Etiqueta previa:** `v1.2.0`

---

## Resumen de la versión

La versión **v1.2.1** consolida todo el desarrollo directamente sobre la rama principal **`main`**, incorpora iconografía corporativa **Cambiaso 1875** de alta resolución (ICO multi-escala hasta `256×256 px`, SVG vectorial y `apple-touch-icon` `180×180`, banner HiDPI en el instalador), renueva el `README.md` corporativo con cabecera adaptativa claro/oscuro y badges de colores, y actualiza el flujo CI/CD sobre `main` para compilar y publicar automáticamente los artefactos de Release.

---

## Artefactos oficiales (`release/v1.2.1/`)

| Artefacto | Tamaño | SHA-256 |
|---|---|---|
| `ControlProCambiaso_v1.2.1_PORTABLE_ZERO_DEPENDENCIES.zip` | 53.67 MB | `46a58b5a425eb063a0df161f44311144061d9742150810a0f49d211e1099e48f` |
| `ControlProCambiaso_v1.2.1_SETUP_ZERO_DEPENDENCIES.exe` | 54.36 MB | `293d4541f2ef020aed2cb85429d21bae099ec13066db7270faeb5769b2c836f0` |
| `ControlProCambiaso_v1.2.1_DEBUG.zip` | 15.77 MB | `1bf8dd1dbc5d06e0d7f99510162b6171a58ab7b247f624f64e36202ac37c567a` |

### Verificación de integridad (PowerShell)

```powershell
Get-FileHash -Algorithm SHA256 .\ControlProCambiaso_v1.2.1_*
```

Comparar los resultados contra [checksums_sha256.txt](release/v1.2.1/checksums_sha256.txt).

## Evidencia de validación v1.2.1

- **Backend (`server/`):** `tsc --noEmit` (`0` errores), **39/39 pruebas** Vitest + PGlite aprobadas (4 archivos, `17.69s`), `tsc -p tsconfig.build.json` limpio, `0` vulnerabilidades (`npm audit --omit=dev`).
- **Frontend:** `tsc --noEmit` (`0` errores), **105/105 pruebas** Vitest aprobadas en 17 archivos (`8.63s`), `vite build` en `2.32s` incluyendo `public/` (`favicon.svg`, `favicon.ico` 256px, `apple-touch-icon.png`), `0` vulnerabilidades.
- **Empaquetado Windows limpio (`scripts/verify-packages.ps1 -Version "1.2.1"`):** SHA-256 verificados, arranque autónomo Portable con `PATH` limpio, persistencia PGlite tras reinicio, actualización Setup `/S` conservando datos y desinstalación limpia `/S` con `0` procesos residuales.

---

# Historial: Release Notes v1.2.0

**Fecha:** 2026-12-17  
**Rama:** `audit/integral`  
**Etiqueta previa:** `v1.1.0`

---

## Resumen de la versión

La versión **v1.2.0** consolida la auditoría integral multi-área de UX/UI, IA SubQ Savant 1.4, integridad de auditoría en base de datos y endurecimiento de exportaciones:

- **SubQ Savant 1.4 y Privacidad:** Caché acotado por SHA-256 (5 min, máx. 60 entradas), alerta de truncamiento de prompt (`> 48.000` caracteres), cancelación en vivo con `AbortController` (**Cancelar análisis IA**), telemetría de latencia y tokens en previsualización, y minimización de PII mediante identificadores opacos `AMB_*` sin enviar nombres ni RUT en filas ambiguas.
- **Trazabilidad y Auditoría Total (`configuration_audit_logs`):** Registro persistente en servidor para secciones (`CREATE`/`UPDATE`/`DELETE`), catálogo, usuarios, roles, parámetros, configuración IA, respaldos JSON y descargas **XLSX / CSV / PDF** (`POST /api/admin/audit/export`), visible en **Administración → Auditoría**.
- **Exportaciones Endurecidas:** Soporte de fórmulas reales (`SUM`, `IF` con formato `0.0%`), `wrapText`, saneamiento XML 1.0 y nombres de hoja únicos `<= 31` chars en Excel (`.xlsx`), además de saneamiento WinAnsi (`✓ → P`), ajuste automático de 31 días y manejo de estados vacíos en PDF apaisado Carta Gantt e Informes Gerenciales.
- **UX/UI, Contrastes y Estabilidad de Formularios:** Eliminación de backdrops `fixed inset-0` interceptores en `TopBar`, cambio instantáneo de tema claro/oscuro sin parpadeo, tabla de Trabajadores ajustada con `0 px` de desbordamiento horizontal, nuevos gráficos de **Evolución Mensual y Anual** y **Distribución por Tipo de Novedad** en Dashboard, validaciones horarias de `AT`/`PP`/`PC` y turnos nocturnos, más bloqueos anti doble-envío y confirmaciones con vista previa previa en todas las acciones por lote.

---

## Artefactos oficiales (`release/v1.2.0/`)

| Artefacto | Tamaño | SHA-256 |
|---|---|---|
| `ControlProCambiaso_v1.2.0_PORTABLE_ZERO_DEPENDENCIES.zip` | 53.60 MB | `42eb81f93eed8269b724146c01c90a0095a73522050d27741ad802e976f379d8` |
| `ControlProCambiaso_v1.2.0_SETUP_ZERO_DEPENDENCIES.exe` | 53.80 MB | `4f8433da4f3645907e4d019653a28e8e4d86fe9d47fa4190b11cbecaaabc62e` |
| `ControlProCambiaso_v1.2.0_DEBUG.zip` | 15.72 MB | `7c3ee57bb616e56f0647e98be90050402b7eb20b5289cd5de01927e3e360e730` |

### Verificación de integridad (PowerShell)

```powershell
Get-FileHash -Algorithm SHA256 .\ControlProCambiaso_v1.2.0_*
```

Comparar los resultados contra [checksums_sha256.txt](release/v1.2.0/checksums_sha256.txt).

## Evidencia de validación v1.2.0

- **Backend (`server/`):** `tsc --noEmit` (0 errores), **39/39 pruebas** Vitest + PGlite aprobadas (4 archivos, 16.67s), `tsc -p tsconfig.build.json` limpio, `0` vulnerabilidades de producción (`npm audit --omit=dev`).
- **Frontend:** `tsc --noEmit` (0 errores), **105/105 pruebas** Vitest aprobadas en 17 archivos (8.25s; incluye fórmulas/saneamiento XLSX y benchmark 500×31, generación real PDF Carta Gantt 31 días y Gerencial, minimización PII `AMB_*` y análisis de matriz TSV Extrusión Noviembre 2026), `vite build` en 2.56s sin advertencias, `0` vulnerabilidades de producción.
- **Pruebas E2E en navegador real (`http://localhost:3000`):** `0` errores de consola en todo el recorrido; login Administrador `API DB`; clics reales de puntero en TopBar (Notificaciones, Menú de usuario y alternancia instantánea Claro/Oscuro); tabla de Trabajadores con `0 px` de desbordamiento horizontal; importación de matriz TSV (`108` novedades válidas persistidas, `4` trabajadores creados, `60` filas incompletas retenidas); validación horaria `AT`; vista previa de lotes en Gantt y Trabajadores; descargas reales verificadas (`Carta_Gantt_2026-11.csv` 1.267 B, `Carta_Gantt_2026-11.xlsx` 4.961 B, `Carta_Gantt_2026-11.pdf` 63.102 B, `Asistencia_2026-12-17.csv` 393 B, `Reporte_2026-12-17_CambiasoControlPro.pdf` 9.934 B, `Informe_2026-12-17.xlsx` 13.178 B e `Informe_Gerencial_2026-12-17.pdf` 292.309 B) reflejadas en **Administración → Auditoría**.
- **Empaquetado Windows limpio (`scripts/verify-packages.ps1 -Version "1.2.0"`):** SHA-256 verificados, ejecución autónoma Portable sin Node/PG en PATH, persistencia tras reinicio, actualización Setup `/S` conservando BD y desinstalación limpia con `0` procesos residuales.

---

# Historial: Release Notes v1.1.0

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
