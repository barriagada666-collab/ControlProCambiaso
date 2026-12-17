# Release Notes — ControlPro Cambiaso v1.0.0

**Fecha:** 2026-12-17  
**Rama:** `audit/integral`  
**Etiqueta base previa:** `pre-audit-v1.0.0` (`95cfb2a`)

---

## Resumen de la versión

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
