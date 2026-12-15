import { describe, expect, it } from 'vitest';
import {
  addDays,
  createDb,
  eachDate,
  formatRut,
  hashPassword,
  isValidRut,
  normalizeRut,
  roleHasPermission,
  runMigrations,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  type Migration,
} from '../src/index.js';

const migrations: Migration[] = [
  {
    id: '001_base',
    sql: `CREATE TABLE workers (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, rut TEXT UNIQUE NOT NULL);`,
  },
];

describe('plataforma: base de datos y migraciones', () => {
  it('consulta, transacción confirmada y rollback real', async () => {
    const db = await createDb();
    try {
      const one = await db.query<{ value: number }>('SELECT 1 AS value');
      expect(one.rows[0]?.value).toBe(1);

      await db.transaction(async (tx) => {
        await tx.exec('CREATE TABLE committed (id INT)');
        await tx.query('INSERT INTO committed VALUES ($1)', [7]);
      });

      await expect(
        db.transaction(async (tx) => {
          await tx.query('INSERT INTO committed VALUES ($1)', [8]);
          throw new Error('falla simulada');
        }),
      ).rejects.toThrow('falla simulada');

      const rows = await db.query<{ id: number }>('SELECT id FROM committed ORDER BY id');
      expect(rows.rows.map((row) => row.id)).toEqual([7]);
    } finally {
      await db.close();
    }
  });

  it('aplica migraciones una sola vez y detecta cambios posteriores', async () => {
    const db = await createDb();
    try {
      expect(await runMigrations(db, migrations)).toEqual(['001_base']);
      expect(await runMigrations(db, migrations)).toEqual([]);
      await expect(
        runMigrations(db, [{ id: '001_base', sql: 'SELECT 1' }]),
      ).rejects.toThrow(/otro contenido/);
      const table = await db.query<{ name: string | null }>("SELECT to_regclass('public.workers') AS name");
      expect(table.rows[0]?.name).toBe('workers');
    } finally {
      await db.close();
    }
  });
});

describe('plataforma: seguridad', () => {
  it('firma y verifica JWT, y rechaza tokens manipulados', async () => {
    const secret = 'secreto-de-prueba-con-longitud-suficiente';
    const token = await signAccessToken(
      {
        sub: 'usuario-1',
        username: 'ana.admin',
        role: 'ADMIN',
        permissions: ['workers:read'],
        departmentIds: ['dep-1'],
      },
      secret,
    );
    const claims = await verifyAccessToken(token, secret);
    expect(claims).toMatchObject({ sub: 'usuario-1', username: 'ana.admin', role: 'ADMIN' });
    await expect(verifyAccessToken(`${token}x`, secret)).rejects.toThrow();
  });

  it('respeta la matriz RBAC de los tres perfiles', () => {
    expect(roleHasPermission('ADMIN', 'users:manage')).toBe(true);
    expect(roleHasPermission('SUPERVISOR', 'attendance:write')).toBe(true);
    expect(roleHasPermission('SUPERVISOR', 'users:manage')).toBe(false);
    expect(roleHasPermission('VIEWER', 'workers:read')).toBe(true);
    expect(roleHasPermission('VIEWER', 'attendance:write')).toBe(false);
  });

  it('hashea contraseñas con sal y verifica sin exponerlas', async () => {
    const hash = await hashPassword('Clave-Segura-2026');
    expect(hash).not.toContain('Clave-Segura-2026');
    expect(await verifyPassword('Clave-Segura-2026', hash)).toBe(true);
    expect(await verifyPassword('otra-clave', hash)).toBe(false);
    expect(await verifyPassword('Clave-Segura-2026', 'formato-invalido')).toBe(false);
  });

  it('valida RUT chileno con dígito verificador', () => {
    expect(isValidRut('12.345.678-5')).toBe(true);
    expect(isValidRut('11111111-1')).toBe(true);
    expect(isValidRut('12.345.678-9')).toBe(false);
    expect(isValidRut('sin-rut')).toBe(false);
    expect(formatRut('123456785')).toBe('12.345.678-5');
    expect(normalizeRut('12345678-5')).toBe('12345678-5');
  });
});

describe('plataforma: fechas', () => {
  it('enumera rangos inclusivos y avanza días sin desfase de zona horaria', () => {
    expect(eachDate('2026-03-01', '2026-03-03')).toEqual(['2026-03-01', '2026-03-02', '2026-03-03']);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(eachDate('2026-03-03', '2026-03-01')).toEqual([]);
    expect(eachDate('2026-02-30', '2026-03-01')).toEqual([]);
  });
});
