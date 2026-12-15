import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
	server: {
		port: 3000,
		host: '0.0.0.0'
	},
	plugins: [react()],
	test: {
		// La prueba de extremo a extremo levanta procesos y se ejecuta aparte: npm run test:e2e
		exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
		// Cada archivo abre instancias PGlite (PostgreSQL en WASM): limitar los
		// workers evita agotar memoria y timeouts falsos por contención.
		maxWorkers: 2
	}
});
