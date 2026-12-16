import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Solo las pruebas del frontend; el backend tiene su propio paquete en server/.
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
