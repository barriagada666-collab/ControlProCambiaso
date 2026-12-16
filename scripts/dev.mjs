#!/usr/bin/env node
/**
 * Levanta todo el sistema en desarrollo: los ocho microservicios, el API
 * Gateway y la SPA (Vite).
 *
 *   node scripts/dev.mjs
 *
 * Variables opcionales:
 *   ADMIN_PASSWORD  contraseña del administrador inicial (10+ caracteres,
 *                   una letra y un número). Solo se usa si Identity crea la
 *                   base por primera vez.
 *   NO_WEB=1        no inicia la SPA.
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const node = process.execPath;
const tsx = resolve(root, 'node_modules/tsx/dist/cli.mjs');
const vite = resolve(root, 'node_modules/vite/bin/vite.js');

const services = ['identity', 'workers', 'attendance', 'absences', 'calendar', 'imports', 'reports', 'audit'];
const ports = {
  gateway: 4000,
  identity: 4001,
  workers: 4002,
  attendance: 4003,
  absences: 4004,
  calendar: 4005,
  imports: 4006,
  reports: 4007,
  audit: 4008,
};

const children = [];
let stopping = false;

const start = (name, args) => {
  const child = spawn(node, args, {
    cwd: root,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const prefix = `[${name}]`;
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line.trim()) console.log(`${prefix} ${line}`);
      }
    });
  }
  child.on('exit', (code) => {
    const index = children.findIndex((entry) => entry.child === child);
    if (index >= 0) children.splice(index, 1);
    if (!stopping) {
      console.log(`${prefix} terminó con código ${code}`);
      if (children.length === 0) process.exit(code ?? 1);
    }
  });
  children.push({ name, child });
  return child;
};

const shutdown = () => {
  if (stopping) return;
  stopping = true;
  for (const { child } of children) child.kill();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const waitFor = async (url, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // el servicio todavía no escucha
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`Timeout esperando ${url}`);
};

const main = async () => {
  for (const name of services) start(name, [tsx, `services/${name}/src/index.ts`]);
  await Promise.all(services.map((name) => waitFor(`http://127.0.0.1:${ports[name]}/health`)));
  start('gateway', [tsx, 'services/gateway/src/index.ts']);
  await waitFor(`http://127.0.0.1:${ports.gateway}/health`);
  if (process.env.NO_WEB !== '1') start('web', [vite]);

  console.log('');
  console.log('Sistema en ejecución:');
  console.log('  SPA:      http://localhost:3000');
  console.log('  Gateway:  http://127.0.0.1:4000');
  console.log('  Swagger:  http://127.0.0.1:4000/docs');
  console.log('Ctrl+C detiene todo.');
  console.log('');
};

main().catch((error) => {
  console.error(error.message);
  shutdown();
});
