import { randomUUID } from 'node:crypto';
import { hashPassword, type Db } from '@controlpro/platform';

/**
 * Crea el administrador inicial solo si la base no tiene usuarios.
 * La contraseña proviene de ADMIN_PASSWORD (nunca se almacena en el repositorio).
 */
export const ensureBootstrapAdmin = async (db: Db): Promise<void> => {
  const existing = await db.query<{ count: string }>('SELECT count(*)::text AS count FROM users');
  if (Number(existing.rows[0]?.count ?? 0) > 0) return;

  const password = process.env.ADMIN_PASSWORD;
  const username = (process.env.ADMIN_USERNAME ?? 'admin').toLowerCase();
  const email = process.env.ADMIN_EMAIL ?? 'admin@controlpro.local';
  if (!password) {
    console.warn('[identity] Base sin usuarios: define ADMIN_PASSWORD para crear el administrador inicial');
    return;
  }
  if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    console.warn('[identity] ADMIN_PASSWORD no cumple la política: 10+ caracteres, una letra y un número');
    return;
  }
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.query("SELECT set_config('app.user_id', '', true)");
    await tx.query(
      `SELECT sp_user_create($1::uuid, $2, $3, $4, $5, 'ADMIN', NULL, '{}'::uuid[], NULL)`,
      [randomUUID(), username, email, 'Administrador del Sistema', passwordHash],
    );
  });
  console.log(`[identity] Administrador inicial creado: ${username}`);
};
