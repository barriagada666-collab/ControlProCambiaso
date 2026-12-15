import { Permission, User, UserRole, Worker } from '../types/domain';

/**
 * Matriz de permisos por perfil. Es la única fuente de verdad:
 * la UI y la capa de datos consultan las mismas funciones.
 */
export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  [UserRole.ADMIN]: [
    'workers:read', 'workers:write',
    'attendance:read', 'attendance:write',
    'imports:read', 'imports:write',
    'ai:read', 'ai:run',
    'reports:read', 'reports:export',
    'users:manage', 'catalogs:manage',
    'audit:read', 'settings:manage', 'backup:manage',
  ],
  [UserRole.SUPERVISOR]: [
    'workers:read',
    'attendance:read', 'attendance:write',
    'imports:read',
    'ai:read', 'ai:run',
    'reports:read', 'reports:export',
  ],
  [UserRole.VIEWER]: [
    'workers:read',
    'attendance:read',
    'ai:read',
    'reports:read',
  ],
};

export const ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.ADMIN]: 'Administrador',
  [UserRole.SUPERVISOR]: 'Supervisor',
  [UserRole.VIEWER]: 'Visualizador',
};

export const can = (user: User | null | undefined, permission: Permission): boolean => {
  if (!user) return false;
  if (user.active === false) return false;
  return ROLE_PERMISSIONS[user.role]?.includes(permission) ?? false;
};

/** Un supervisor solo ve los departamentos de su ámbito; el resto ve todo. */
export const isWorkerVisible = (user: User | null | undefined, worker: Worker): boolean => {
  if (!user) return false;
  if (user.role !== UserRole.SUPERVISOR) return true;
  const scope = user.sectionScope ?? [];
  if (scope.length === 0) return true;
  return scope.includes(worker.section);
};

export const scopeWorkers = (user: User | null | undefined, workers: Worker[]): Worker[] =>
  workers.filter(worker => isWorkerVisible(user, worker));
