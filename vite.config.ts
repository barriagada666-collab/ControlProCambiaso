import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://127.0.0.1:3001';

export default defineConfig({
	server: {
		port: 3000,
		host: '0.0.0.0',
		proxy: {
			'/api': {
				target: apiProxyTarget,
				changeOrigin: true,
			},
			'/health': {
				target: apiProxyTarget,
				changeOrigin: true,
			},
		},
	},
	build: {
		rolldownOptions: {
			// Módulos opcionales de jsPDF que no se usan en reportes tabulares.
			external: ['canvg', 'html2canvas', 'dompurify'],
		},
	},
	plugins: [react()],
});
