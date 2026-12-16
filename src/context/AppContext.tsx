import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AttendanceData, AttendanceStatus, SectionItem, User, UserRole, Worker } from '../types/domain';
import { APP_CONFIG } from '../config/appConfig';
import { formatDateKey, isValidDateKey } from '../utils/dateUtils';
import { cleanRut } from '../utils/rutUtils';
import { logEvent } from '../utils/logger';
import { useSections } from '../hooks/useSections';
import type { ImportRow } from '../features/imports/importParser';
import {
  ApiClientError,
  bulkCreateWorkersApi,
  bulkDeleteAttendanceApi,
  bulkUpdateWorkersApi,
  bulkUpsertAttendanceApi,
  checkBackendHealth,
  createSectionApi,
  createWorkerApi,
  deleteAttendanceApi,
  deleteSectionApi,
  deleteWorkerApi,
  devLoginApi,
  fetchInitialBackendData,
  fetchSectionsApi,
  renameSectionApi,
  toggleWorkerActiveApi,
  updateWorkerApi,
  upsertAttendanceApi,
} from '../services/apiClient';
import {
  clearAuthSession,
  loadAttendance,
  loadAuthSession,
  loadSections,
  loadTheme,
  loadWorkers,
  saveAttendance,
  saveAuthSession,
  saveTheme,
  saveWorkers,
  Theme,
} from './appStorage';

export type BackendMode = 'api' | 'local';

export interface LoginOutcome {
  ok: boolean;
  requiresToken?: boolean;
  message?: string;
}

export interface BulkAttendanceItem {
  workerId: string;
  dateKey: string;
  status: AttendanceStatus;
  comment?: string;
}

export interface BulkAttendanceDeleteItem {
  workerId: string;
  dateKey: string;
}

// --- ESTADO GLOBAL ---
interface AppState {
  user: User | null;
  theme: Theme;
  backendMode: BackendMode;
  workers: Worker[];
  attendance: AttendanceData;
  sections: string[];
  sectionItems: SectionItem[];
  unimportedRows: ImportRow[];
  storageError: string | null;
  login: (role: UserRole, options?: { forceLocal?: boolean }) => Promise<LoginOutcome>;
  loginWithToken: (token: string) => Promise<LoginOutcome>;
  logout: () => void;
  toggleTheme: () => void;
  addWorker: (w: Omit<Worker, 'id' | 'active'>) => Promise<boolean>;
  updateWorker: (w: Worker) => Promise<boolean>;
  deleteWorker: (id: string) => Promise<boolean>;
  bulkUpdateWorkers: (ids: string[], patch: { section?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean }) => Promise<number>;
  toggleWorkerActive: (id: string) => Promise<boolean>;
  markAttendance: (workerId: string, dateKey: string, status: AttendanceStatus | null, comment?: string) => Promise<boolean>;
  bulkMarkAttendance: (items: BulkAttendanceItem[]) => Promise<number>;
  bulkDeleteAttendance: (items: BulkAttendanceDeleteItem[]) => Promise<number>;
  importWorkers: (data: Omit<Worker, 'id'>[]) => Promise<number>;
  addSection: (name: string) => Promise<boolean>;
  renameSection: (currentName: string, nextName: string) => Promise<boolean>;
  deleteSection: (name: string) => Promise<boolean>;
  loadDemoData: () => Promise<number>;
  setUnimportedRows: (rows: ImportRow[] | ((prev: ImportRow[]) => ImportRow[])) => void;
  clearUnimportedRows: () => void;
  dismissStorageError: () => void;
}

const AppContext = createContext<AppState | undefined>(undefined);

const createId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const DEMO_WORKERS: Worker[] = [
  { id: '1', name: 'Juan Pérez', rut: '12.345.678-5', section: 'Extrusión', jobTitle: 'Operador', hireDate: '2022-01-01', active: true, shift: 'Mañana' },
  { id: '2', name: 'María Soto', rut: '98.765.432-5', section: 'Sellado', jobTitle: 'Supervisora', hireDate: '2021-05-10', active: true, shift: 'Tarde' },
  { id: '3', name: 'Carlos Díaz', rut: '15.666.777-3', section: 'Alusa', jobTitle: 'Ayudante', hireDate: '2023-08-15', active: true, shift: 'Mañana' },
  { id: '4', name: 'Ana Rojas', rut: '18.999.000-6', section: 'Bodega', jobTitle: 'Encargada', hireDate: '2020-03-20', active: true, shift: 'Tarde' },
  { id: '5', name: 'Pedro Silva', rut: '11.222.333-9', section: 'Mantenimiento', jobTitle: 'Técnico', hireDate: '2019-11-11', active: true, shift: 'Mañana' },
];

const today = formatDateKey(new Date());

const DEMO_ATTENDANCE: AttendanceData = {
  '1': { [today]: { dateKey: today, status: AttendanceStatus.PRESENT, updatedAt: Date.now() } },
  '2': { [today]: { dateKey: today, status: AttendanceStatus.LATE, updatedAt: Date.now() } },
};

const roleLabel = (role: UserRole): string =>
  role === UserRole.ADMIN ? 'Administrador' : role === UserRole.SUPERVISOR ? 'Supervisor' : 'Visualizador';

const canWriteRole = (role?: UserRole): boolean =>
  role === UserRole.ADMIN || role === UserRole.SUPERVISOR;

const decodeJwtPayload = (token: string): Record<string, unknown> | null => {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
};

const extractRoleFromToken = (token: string): UserRole => {
  const payload = decodeJwtPayload(token);
  if (!payload) return UserRole.VIEWER;
  const realmRoles =
    typeof payload.realm_access === 'object' && payload.realm_access !== null
      ? (payload.realm_access as { roles?: unknown }).roles
      : undefined;
  const set = new Set(
    [
      ...(Array.isArray(realmRoles) ? realmRoles : []),
      ...(Array.isArray(payload.roles) ? payload.roles : []),
      payload.role,
    ].filter((r): r is UserRole => typeof r === 'string' && Object.values(UserRole).includes(r as UserRole))
  );
  if (set.has(UserRole.ADMIN)) return UserRole.ADMIN;
  if (set.has(UserRole.SUPERVISOR)) return UserRole.SUPERVISOR;
  return UserRole.VIEWER;
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialSession = useMemo(() => loadAuthSession(), []);
  const [user, setUser] = useState<User | null>(initialSession?.mode === 'local' ? initialSession.user : null);
  const [authToken, setAuthToken] = useState<string | null>(initialSession?.token ?? null);
  const [backendMode, setBackendMode] = useState<BackendMode>(initialSession?.mode ?? 'local');
  const [theme, setTheme] = useState<Theme>(() => loadTheme());
  const [storageError, setStorageError] = useState<string | null>(null);
  const { sections, addSection: addLocalSection, replaceSections } = useSections(backendMode === 'local');
  const [apiSections, setApiSections] = useState<SectionItem[]>([]);
  const [unimportedRows, setUnimportedRows] = useState<ImportRow[]>([]);

  const [workers, setWorkers] = useState<Worker[]>(() => loadWorkers(DEMO_WORKERS));
  const [attendance, setAttendance] = useState<AttendanceData>(() => loadAttendance(DEMO_ATTENDANCE));

  const sectionItems = useMemo<SectionItem[]>(
    () => (backendMode === 'api' ? apiSections : sections.map(name => ({ id: name, name }))),
    [backendMode, apiSections, sections]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (backendMode !== 'local') return;
    if (!saveWorkers(workers)) {
      setStorageError('No se pudieron guardar los trabajadores: almacenamiento lleno o bloqueado.');
    }
  }, [workers, backendMode]);

  useEffect(() => {
    if (backendMode !== 'local') return;
    if (!saveAttendance(attendance)) {
      setStorageError('No se pudo guardar la asistencia: almacenamiento lleno o bloqueado.');
    }
  }, [attendance, backendMode]);

  // Restaurar sesión API existente al recargar la pestaña.
  useEffect(() => {
    if (!initialSession || initialSession.mode !== 'api' || !initialSession.token) return;
    let cancelled = false;
    void fetchInitialBackendData(initialSession.token)
      .then(data => {
        if (cancelled) return;
        setWorkers(data.workers);
        setApiSections(data.sectionItems);
        replaceSections(data.sections);
        setAttendance(data.attendance);
        setUser(initialSession.user);
      })
      .catch(error => {
        if (cancelled) return;
        logEvent('warn', 'AppContext', 'restoreSession', 'No se pudo restaurar sesión API', { err: error });
        clearAuthSession();
        setAuthToken(null);
        setBackendMode('local');
      });
    return () => { cancelled = true; };
  }, [initialSession, replaceSections]);

  const handleApiError = useCallback((operation: string, error: unknown): void => {
    if (error instanceof ApiClientError) {
      if (error.status === 401) {
        clearAuthSession();
        setAuthToken(null);
        setUser(null);
        setStorageError('Tu sesión expiró o no es válida. Inicia sesión nuevamente.');
        return;
      }
      setStorageError(error.message);
      return;
    }
    logEvent('error', 'AppContext', operation, 'Error inesperado de API', { err: error });
    setStorageError('Ocurrió un error al comunicarse con el servidor.');
  }, []);

  const syncSectionsFromWorkers = useCallback((list: Worker[]) => {
    const missing = list
      .map(w => w.section.trim())
      .filter(s => s && !sections.some(existing => existing.toLowerCase() === s.toLowerCase()));
    if (missing.length > 0) {
      replaceSections([...sections, ...missing]);
    }
  }, [sections, replaceSections]);

  const loginWithToken = useCallback(async (rawToken: string): Promise<LoginOutcome> => {
    const token = rawToken.trim();
    if (!token) return { ok: false, message: 'El token es obligatorio.' };
    try {
      const data = await fetchInitialBackendData(token);
      const role = extractRoleFromToken(token);
      const payload = decodeJwtPayload(token);
      const username = typeof payload?.preferred_username === 'string' ? payload.preferred_username.slice(0, 80) : role.toLowerCase();
      const nextUser: User = { username, name: roleLabel(role), role };

      setAuthToken(token);
      setBackendMode('api');
      setWorkers(data.workers);
      setApiSections(data.sectionItems);
      replaceSections(data.sections);
      setAttendance(data.attendance);
      setUser(nextUser);
      setStorageError(null);
      saveAuthSession({ user: nextUser, token, mode: 'api' });
      logEvent('info', 'AppContext', 'loginWithToken', 'Sesión API iniciada con token', { role });
      return { ok: true };
    } catch (error) {
      const message = error instanceof ApiClientError ? error.message : 'Token inválido o servidor no disponible.';
      return { ok: false, message };
    }
  }, [replaceSections]);

  const login = useCallback(async (role: UserRole, options?: { forceLocal?: boolean }): Promise<LoginOutcome> => {
    if (!options?.forceLocal) {
      const apiAvailable = await checkBackendHealth();
      if (apiAvailable) {
        try {
          const auth = await devLoginApi(role);
          const data = await fetchInitialBackendData(auth.token);
          const nextUser: User = {
            username: auth.user.username,
            name: roleLabel(auth.user.role),
            role: auth.user.role,
          };
          setAuthToken(auth.token);
          setBackendMode('api');
          setWorkers(data.workers);
          setApiSections(data.sectionItems);
          replaceSections(data.sections);
          setAttendance(data.attendance);
          setUser(nextUser);
          setStorageError(null);
          saveAuthSession({ user: nextUser, token: auth.token, mode: 'api' });
          logEvent('info', 'AppContext', 'login', 'Sesión iniciada en modo API', { role });
          return { ok: true };
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 403) {
            return {
              ok: false,
              requiresToken: true,
              message: 'El servidor exige token OIDC/JWT (el login de desarrollo está deshabilitado).',
            };
          }
          return {
            ok: false,
            message: error instanceof Error ? error.message : 'No se pudo iniciar sesión en el servidor.',
          };
        }
      }
    }

    const nextUser: User = { username: role.toLowerCase(), name: roleLabel(role), role };
    setAuthToken(null);
    setBackendMode('local');
    setApiSections([]);
    setWorkers(loadWorkers(DEMO_WORKERS));
    replaceSections(loadSections(APP_CONFIG.defaultSections));
    setAttendance(loadAttendance(DEMO_ATTENDANCE));
    setUser(nextUser);
    saveAuthSession({ user: nextUser, token: null, mode: 'local' });
    logEvent('info', 'AppContext', 'login', 'Sesión iniciada en modo local', { role });
    return { ok: true };
  }, [replaceSections]);

  const logout = useCallback(() => {
    clearAuthSession();
    setAuthToken(null);
    setApiSections([]);
    setUnimportedRows([]);
    setUser(null);
    setStorageError(null);
  }, []);

  const refreshSectionsFromApi = useCallback(async (token: string) => {
    try {
      const items = await fetchSectionsApi(token);
      setApiSections(items);
      replaceSections(items.map(s => s.name));
    } catch {
      // No bloquear si el catálogo secundario falla temporalmente.
    }
  }, [replaceSections]);

  const toggleTheme = useCallback(() => setTheme(prev => (prev === 'light' ? 'dark' : 'light')), []);
  const dismissStorageError = useCallback(() => setStorageError(null), []);

  const addWorker = useCallback(async (worker: Omit<Worker, 'id' | 'active'>): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'addWorker', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const rut = cleanRut(worker.rut);
    if (!rut || workers.some(w => cleanRut(w.rut) === rut)) return false;

    if (backendMode === 'api' && authToken) {
      try {
        const created = await createWorkerApi(authToken, worker);
        setWorkers(prev => [...prev, created]);
        syncSectionsFromWorkers([created]);
        void refreshSectionsFromApi(authToken);
        return true;
      } catch (error) {
        handleApiError('addWorker', error);
        return false;
      }
    }

    const newWorker: Worker = { ...worker, id: createId(), active: true };
    setWorkers(prev => [...prev, newWorker]);
    addLocalSection(worker.section);
    return true;
  }, [user?.role, workers, backendMode, authToken, handleApiError, syncSectionsFromWorkers, refreshSectionsFromApi, addLocalSection]);

  const updateWorker = useCallback(async (updated: Worker): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'updateWorker', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const rut = cleanRut(updated.rut);
    if (!rut || workers.some(w => w.id !== updated.id && cleanRut(w.rut) === rut)) return false;

    if (backendMode === 'api' && authToken) {
      try {
        const saved = await updateWorkerApi(authToken, updated);
        setWorkers(prev => prev.map(w => (w.id === saved.id ? saved : w)));
        syncSectionsFromWorkers([saved]);
        void refreshSectionsFromApi(authToken);
        return true;
      } catch (error) {
        handleApiError('updateWorker', error);
        return false;
      }
    }

    setWorkers(prev => prev.map(w => (w.id === updated.id ? updated : w)));
    addLocalSection(updated.section);
    return true;
  }, [user?.role, workers, backendMode, authToken, handleApiError, syncSectionsFromWorkers, refreshSectionsFromApi, addLocalSection]);

  const deleteWorker = useCallback(async (id: string): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) {
      logEvent('warn', 'AppContext', 'deleteWorker', 'Solo Administrador puede eliminar definitivamente', { role: user?.role });
      return false;
    }
    if (backendMode === 'api' && authToken) {
      try {
        await deleteWorkerApi(authToken, id);
      } catch (error) {
        handleApiError('deleteWorker', error);
        return false;
      }
    }
    setWorkers(prev => prev.filter(w => w.id !== id));
    setAttendance(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    return true;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const bulkUpdateWorkers = useCallback(async (
    ids: string[],
    patch: { section?: string; shift?: 'Mañana' | 'Tarde'; active?: boolean }
  ): Promise<number> => {
    if (!canWriteRole(user?.role) || ids.length === 0) return 0;

    if (backendMode === 'api' && authToken) {
      try {
        const updated = await bulkUpdateWorkersApi(authToken, ids, patch);
        const byId = new Map(updated.map(w => [w.id, w]));
        setWorkers(prev => prev.map(w => byId.get(w.id) ?? w));
        if (patch.section) void refreshSectionsFromApi(authToken);
        return updated.length;
      } catch (error) {
        handleApiError('bulkUpdateWorkers', error);
        return 0;
      }
    }

    const idSet = new Set(ids);
    if (patch.section) addLocalSection(patch.section);
    let count = 0;
    setWorkers(prev =>
      prev.map(w => {
        if (!idSet.has(w.id)) return w;
        count++;
        return {
          ...w,
          ...(patch.section !== undefined ? { section: patch.section } : {}),
          ...(patch.shift !== undefined ? { shift: patch.shift } : {}),
          ...(patch.active !== undefined ? { active: patch.active } : {}),
        };
      })
    );
    return count;
  }, [user?.role, backendMode, authToken, handleApiError, refreshSectionsFromApi, addLocalSection]);

  const toggleWorkerActive = useCallback(async (id: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'toggleWorkerActive', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const current = workers.find(w => w.id === id);
    if (!current) return false;

    if (backendMode === 'api' && authToken) {
      try {
        const saved = await toggleWorkerActiveApi(authToken, id, !current.active);
        setWorkers(prev => prev.map(w => (w.id === saved.id ? saved : w)));
        return true;
      } catch (error) {
        handleApiError('toggleWorkerActive', error);
        return false;
      }
    }

    setWorkers(prev => prev.map(w => (w.id === id ? { ...w, active: !w.active } : w)));
    return true;
  }, [user?.role, workers, backendMode, authToken, handleApiError]);

  const markAttendance = useCallback(async (
    workerId: string,
    dateKey: string,
    status: AttendanceStatus | null,
    comment?: string
  ): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'markAttendance', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    if (!workers.some(w => w.id === workerId) || !isValidDateKey(dateKey)) return false;
    if (status !== null && !Object.values(AttendanceStatus).includes(status)) return false;

    if (backendMode === 'api' && authToken) {
      try {
        if (status === null) {
          await deleteAttendanceApi(authToken, workerId, dateKey);
          setAttendance(prev => {
            const workerRecord = { ...(prev[workerId] || {}) };
            delete workerRecord[dateKey];
            return { ...prev, [workerId]: workerRecord };
          });
        } else {
          const saved = await upsertAttendanceApi(authToken, workerId, dateKey, status, comment);
          setAttendance(prev => ({
            ...prev,
            [workerId]: { ...(prev[workerId] || {}), [dateKey]: saved },
          }));
        }
        return true;
      } catch (error) {
        handleApiError('markAttendance', error);
        return false;
      }
    }

    setAttendance(prev => {
      const workerRecord = { ...(prev[workerId] || {}) };
      if (status === null) {
        delete workerRecord[dateKey];
      } else {
        workerRecord[dateKey] = {
          dateKey,
          status,
          comment: comment?.trim().slice(0, APP_CONFIG.limits.maxCommentLength) || undefined,
          updatedAt: Date.now(),
          updatedBy: user?.username,
        };
      }
      return { ...prev, [workerId]: workerRecord };
    });
    return true;
  }, [user, workers, backendMode, authToken, handleApiError]);

  const bulkMarkAttendance = useCallback(async (items: BulkAttendanceItem[]): Promise<number> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'bulkMarkAttendance', 'Intento sin permisos', { role: user?.role });
      return 0;
    }
    const validWorkerIds = new Set(workers.map(w => w.id));
    const filtered = items.filter(
      item =>
        validWorkerIds.has(item.workerId) &&
        isValidDateKey(item.dateKey) &&
        Object.values(AttendanceStatus).includes(item.status)
    );
    if (filtered.length === 0) return 0;

    if (backendMode === 'api' && authToken) {
      try {
        const saved = await bulkUpsertAttendanceApi(authToken, filtered);
        setAttendance(prev => {
          const next: AttendanceData = { ...prev };
          for (const { workerId, record } of saved) {
            next[workerId] = { ...(next[workerId] || {}), [record.dateKey]: record };
          }
          return next;
        });
        return saved.length;
      } catch (error) {
        handleApiError('bulkMarkAttendance', error);
        return 0;
      }
    }

    const now = Date.now();
    setAttendance(prev => {
      const next: AttendanceData = { ...prev };
      for (const item of filtered) {
        const workerRecords = next[item.workerId] ? { ...next[item.workerId] } : {};
        workerRecords[item.dateKey] = {
          dateKey: item.dateKey,
          status: item.status,
          comment: item.comment?.trim().slice(0, APP_CONFIG.limits.maxCommentLength) || undefined,
          updatedAt: now,
          updatedBy: user?.username,
        };
        next[item.workerId] = workerRecords;
      }
      return next;
    });
    return filtered.length;
  }, [user, workers, backendMode, authToken, handleApiError]);

  const bulkDeleteAttendance = useCallback(async (items: BulkAttendanceDeleteItem[]): Promise<number> => {
    if (!canWriteRole(user?.role) || items.length === 0) return 0;

    if (backendMode === 'api' && authToken) {
      try {
        const deleted = await bulkDeleteAttendanceApi(authToken, items);
        setAttendance(prev => {
          const next: AttendanceData = { ...prev };
          for (const item of items) {
            if (!next[item.workerId]) continue;
            const copy = { ...next[item.workerId] };
            delete copy[item.dateKey];
            next[item.workerId] = copy;
          }
          return next;
        });
        return deleted;
      } catch (error) {
        handleApiError('bulkDeleteAttendance', error);
        return 0;
      }
    }

    let removed = 0;
    setAttendance(prev => {
      const next: AttendanceData = { ...prev };
      for (const item of items) {
        if (!next[item.workerId]?.[item.dateKey]) continue;
        const copy = { ...next[item.workerId] };
        delete copy[item.dateKey];
        next[item.workerId] = copy;
        removed++;
      }
      return next;
    });
    return removed;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const importWorkers = useCallback(async (data: Omit<Worker, 'id'>[]): Promise<number> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'importWorkers', 'Intento sin permisos', { role: user?.role });
      return 0;
    }
    const existing = new Set(workers.map(w => cleanRut(w.rut)));
    const batch = new Set<string>();
    const accepted: Omit<Worker, 'id'>[] = [];
    for (const worker of data) {
      const rut = cleanRut(worker.rut);
      if (!rut || existing.has(rut) || batch.has(rut)) continue;
      batch.add(rut);
      accepted.push(worker);
    }
    if (accepted.length === 0) return 0;

    if (backendMode === 'api' && authToken) {
      try {
        const created = await bulkCreateWorkersApi(authToken, accepted);
        if (created.length > 0) {
          setWorkers(prev => [...prev, ...created]);
          syncSectionsFromWorkers(created);
          void refreshSectionsFromApi(authToken);
        }
        return created.length;
      } catch (error) {
        handleApiError('importWorkers', error);
        return 0;
      }
    }

    accepted.forEach(w => addLocalSection(w.section));
    setWorkers(prev => [
      ...prev,
      ...accepted.map(w => ({ ...w, id: createId(), active: true, shift: w.shift || 'Mañana' })),
    ]);
    return accepted.length;
  }, [user?.role, workers, backendMode, authToken, handleApiError, syncSectionsFromWorkers, refreshSectionsFromApi, addLocalSection]);

  const addSection = useCallback(async (name: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'addSection', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed || sections.some(s => s.toLowerCase() === trimmed.toLowerCase())) return false;

    if (backendMode === 'api' && authToken) {
      try {
        const created = await createSectionApi(authToken, trimmed);
        setApiSections(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es')));
        replaceSections([...sections, created.name]);
        return true;
      } catch (error) {
        handleApiError('addSection', error);
        return false;
      }
    }

    return addLocalSection(trimmed);
  }, [user?.role, sections, backendMode, authToken, handleApiError, replaceSections, addLocalSection]);

  const renameSection = useCallback(async (currentName: string, nextName: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    const trimmed = nextName.trim().slice(0, 80);
    if (!trimmed) return false;
    if (sections.some(s => s.toLowerCase() === trimmed.toLowerCase() && s.toLowerCase() !== currentName.toLowerCase())) {
      setStorageError('Ya existe otra sección con ese nombre.');
      return false;
    }

    if (backendMode === 'api' && authToken) {
      const target = apiSections.find(s => s.name.toLowerCase() === currentName.toLowerCase());
      if (!target) return false;
      try {
        const updated = await renameSectionApi(authToken, target.id, trimmed);
        setApiSections(prev =>
          prev.map(s => (s.id === updated.id ? updated : s)).sort((a, b) => a.name.localeCompare(b.name, 'es'))
        );
        replaceSections(sections.map(s => (s === target.name ? updated.name : s)));
        setWorkers(prev => prev.map(w => (w.section === target.name ? { ...w, section: updated.name } : w)));
        return true;
      } catch (error) {
        handleApiError('renameSection', error);
        return false;
      }
    }

    replaceSections(sections.map(s => (s === currentName ? trimmed : s)));
    setWorkers(prev => prev.map(w => (w.section === currentName ? { ...w, section: trimmed } : w)));
    return true;
  }, [user?.role, sections, backendMode, authToken, apiSections, replaceSections, handleApiError]);

  const deleteSection = useCallback(async (name: string): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) return false;
    const inUse = workers.filter(w => w.section.toLowerCase() === name.toLowerCase()).length;
    if (inUse > 0) {
      setStorageError(`No se puede eliminar "${name}": ${inUse} trabajador(es) pertenecen a esta sección.`);
      return false;
    }

    if (backendMode === 'api' && authToken) {
      const target = apiSections.find(s => s.name.toLowerCase() === name.toLowerCase());
      if (!target) return false;
      try {
        await deleteSectionApi(authToken, target.id);
        setApiSections(prev => prev.filter(s => s.id !== target.id));
        replaceSections(sections.filter(s => s !== target.name));
        return true;
      } catch (error) {
        handleApiError('deleteSection', error);
        return false;
      }
    }

    replaceSections(sections.filter(s => s !== name));
    return true;
  }, [user?.role, workers, backendMode, authToken, apiSections, sections, replaceSections, handleApiError]);

  const loadDemoData = useCallback(async (): Promise<number> => {
    if (!canWriteRole(user?.role)) return 0;
    const demoPayloads = DEMO_WORKERS.map(({ id: _id, ...rest }) => rest);
    const createdCount = await importWorkers(demoPayloads);
    if (createdCount > 0) {
      // Cargar marcas demo para los dos primeros trabajadores coincidentes por RUT
      const todayStr = formatDateKey(new Date());
      if (backendMode === 'api' && authToken) {
        const refreshed = await fetchInitialBackendData(authToken);
        setWorkers(refreshed.workers);
        setApiSections(refreshed.sectionItems);
        replaceSections(refreshed.sections);
        const juan = refreshed.workers.find(w => cleanRut(w.rut) === cleanRut('12.345.678-5'));
        const maria = refreshed.workers.find(w => cleanRut(w.rut) === cleanRut('98.765.432-5'));
        const sampleMarks: BulkAttendanceItem[] = [];
        if (juan) sampleMarks.push({ workerId: juan.id, dateKey: todayStr, status: AttendanceStatus.PRESENT });
        if (maria) sampleMarks.push({ workerId: maria.id, dateKey: todayStr, status: AttendanceStatus.LATE, comment: 'Llegó 20 min tarde' });
        if (sampleMarks.length > 0) await bulkMarkAttendance(sampleMarks);
      }
    }
    return createdCount;
  }, [user?.role, importWorkers, backendMode, authToken, replaceSections, bulkMarkAttendance]);

  const clearUnimportedRows = useCallback(() => setUnimportedRows([]), []);

  const value = useMemo<AppState>(() => ({
    user, theme, backendMode, workers, attendance, sections, sectionItems, unimportedRows, storageError,
    login, loginWithToken, logout, toggleTheme, addWorker, updateWorker, deleteWorker, bulkUpdateWorkers, toggleWorkerActive,
    markAttendance, bulkMarkAttendance, bulkDeleteAttendance, importWorkers, addSection, renameSection, deleteSection,
    loadDemoData, setUnimportedRows, clearUnimportedRows, dismissStorageError,
  }), [
    user, theme, backendMode, workers, attendance, sections, sectionItems, unimportedRows, storageError,
    login, loginWithToken, logout, toggleTheme, addWorker, updateWorker, deleteWorker, bulkUpdateWorkers, toggleWorkerActive,
    markAttendance, bulkMarkAttendance, bulkDeleteAttendance, importWorkers, addSection, renameSection, deleteSection,
    loadDemoData, clearUnimportedRows, dismissStorageError,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = (): AppState => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp debe usarse dentro de <AppProvider>');
  return context;
};
