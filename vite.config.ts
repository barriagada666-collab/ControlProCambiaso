import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:3001';
const OPTIONAL_PDF_DEPS = new Set(['canvg', 'html2canvas', 'dompurify']);

// En modo dev, vite:import-analysis falla sobre imports dinámicos opcionales de jsPDF que no están instalados.
const stubOptionalPdfDeps = (): Plugin => ({
	name: 'stub-optional-pdf-deps',
	apply: 'serve',
	resolveId(id) {
		if (OPTIONAL_PDF_DEPS.has(id)) return `\0virtual:${id}`;
	},
	load(id) {
		if (id.startsWith('\0virtual:')) return 'export default {};';
	},
});

export default defineConfig({
	server: {
		port: 3000,
		host: '0.0.0.0',
		proxy: {
			'/api': {
				target: apiProxyTarget,
				changeOrigin: true,
				timeout: 180_000,
				proxyTimeout: 180_000,
			},
			'/health': {
				target: apiProxyTarget,
				changeOrigin: true,
				timeout: 30_000,
				proxyTimeout: 30_000,
			},
		},
	},
	build: {
		rolldownOptions: {
			// Módulos opcionales de jsPDF que no se usan en reportes tabulares.
			external: ['canvg', 'html2canvas', 'dompurify'],
			output: {
				manualChunks(id) {
					if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
						return 'react-vendor';
					}
					if (id.includes('node_modules/read-excel-file/') || id.includes('node_modules/fflate/') || id.includes('node_modules/cfb/')) {
						return 'spreadsheet-vendor';
					}
				},
			},
		},
	},
	plugins: [react(), stubOptionalPdfDeps()],
});
