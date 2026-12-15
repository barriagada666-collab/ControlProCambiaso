/** Matriz RBAC única, compartida por gateway y servicios. */

export type Role = 'ADMIN' | 'SUPERVISOR' | 'VIEWER';
export type PrincipalRole = Role | 'SERVICE';

export const ROLES: readonly Role[] = ['ADMIN', 'SUPERVISOR', 'VIEWER'];

export const PERMISSIONS = [
  'auth:read',
  'workers:read',
  'workers:write',
  'attendance:read',
  'attendance:write',
  'absences:read',
  'absences:write',
  'absences:approve',
  'calendar:read',
  'calendar:write',
  'imports:read',
  'imports:write',
  'ai:read',
  'ai:run',
  'reports:read',
  'reports:export',
  'users:manage',
  'catalogs:manage',
  'audit:read',
  'settings:manage',
  'backup:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const VIEWER_PERMISSIONS: readonly Permission[] = [
  'auth:read',
  'workers:read',
  'attendance:read',
  'absences:read',
  'calendar:read',
  'imports:read',
  'ai:read',
  'reports:read',
];

const SUPERVISOR_PERMISSIONS: readonly Permission[] = [
  ...VIEWER_PERMISSIONS,
  'attendance:write',
  'absences:write',
  'absences:approve',
  'ai:run',
  'reports:export',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS,
  SUPERVISOR: SUPERVISOR_PERMISSIONS,
  VIEWER: VIEWER_PERMISSIONS,
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrador',
  SUPERVISOR: 'Supervisor',
  VIEWER: 'Visualizador',
};

export const isRole = (value: unknown): value is Role =>
  typeof value === 'string' && (ROLES as readonly string[]).includes(value);

export const isPermission = (value: unknown): value is Permission =>
  typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value);

export const permissionsForRole = (role: Role): readonly Permission[] => ROLE_PERMISSIONS[role];

/**
 * Matriz de permisos por perfil. SERVICE no es un perfil de negocio: el acceso
 * interno se autoriza explícitamente por ruta (requirePermission en /internal/*),
 * nunca otorgando todos los permisos al portador del token interno.
 */
export const roleHasPermission = (role: PrincipalRole, permission: Permission): boolean =>
  role !== 'SERVICE' && ROLE_PERMISSIONS[role].includes(permission);

export const hasPermission = (
  principal: { role: PrincipalRole; permissions?: readonly string[] } | undefined,
  permission: Permission,
): boolean => {
  if (!principal) return false;
  if (principal.permissions) return principal.permissions.includes(permission);
  return roleHasPermission(principal.role, permission);
};
