import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdminAuditSummary, AiConfigSummary, AppUserItem, AttendanceCatalogItem, AttendanceData,
  AttendanceHistoryEntry, AttendanceStatus, ChileanHolidayItem, ChileanHolidayType,
  ImportBatchAudit, PlanningBootstrapPayload, RolePermissionsMap, RotatingShiftCode,
  ScheduleExceptionItem, SectionHolidayPolicy, SectionItem,
  SectionShiftConfig, SubqParseResponse, SubqTestResult, SystemParameters, User, UserRole,
  WeeklyScheduleMatrix, Worker, WorkerAssignmentItem, WorkScheduleCode,
} from '../types/domain';
import {
  APP_CONFIG, DEFAULT_ATTENDANCE_CATALOG, DEFAULT_REASONS_CATALOG,
  DEFAULT_ROLE_PERMISSIONS, DEFAULT_SYSTEM_PARAMETERS,
} from '../config/appConfig';
import { computeOfficialChileanHolidayDetails } from '../utils/holidaysUtils';
import {
  DEFAULT_WORK_SCHEDULES,
  getInitialSectionPreset,
} from '../utils/scheduleEngine';
import { getSectionColor } from '../utils/sectionColors';
import { formatDateKey, isValidDateKey } from '../utils/dateUtils';
import { cleanRut } from '../utils/rutUtils';
import { logEvent } from '../utils/logger';
import { useSections } from '../hooks/useSections';
import type { ImportRow } from '../features/imports/importParser';
import {
  ApiClientError,
  assignWorkerScheduleApi,
  type AttendanceWriteExtras,
  bulkCreateWorkersApi,
  bulkDeleteAttendanceApi,
  bulkUpdateWorkersApi,
  bulkUpsertAttendanceApi,
  checkBackendHealth,
  commitImportBatchApi,
  type CommitImportPayload,
  type DatabaseResetMode,
  type DatabaseResetPreview,
  type DatabaseResetResult,
  type WorkerDeletionResult,
  copySectionScheduleApi,
  createCatalogApi,
  createCustomHolidayApi,
  createScheduleExceptionApi,
  createSectionApi,
  createUserApi,
  createWorkerApi,
  deleteAiConfigApi,
  deleteAttendanceApi,
  deleteHolidayApi,
  deleteScheduleExceptionApi,
  deleteSectionApi,
  deleteWorkerApi,
  devLoginApi,
  executeDatabaseResetApi,
  executeWorkerDeletionApi,
  exportBackupApi,
  fetchAdminAuditApi,
  fetchAiConfigApi,
  fetchAiStatusApi,
  fetchAttendanceHistoryApi,
  fetchInitialBackendData,
  fetchParametersApi,
  fetchPlanningBootstrapApi,
  fetchSectionsApi,
  fetchUsersApi,
  parseWithSubqApi,
  previewDatabaseResetApi,
  restoreBackupApi,
  rollbackImportBatchApi,
  saveAiConfigApi,
  saveReasonsParameterApi,
  saveRolePermissionsApi,
  saveSectionScheduleApi,
  saveShiftConfigApi,
  saveSystemParameterApi,
  syncChileanHolidaysApi,
  testAiConnectionApi,
  toggleCatalogApi,
  toggleUserActiveApi,
  toggleWorkerActiveApi,
  updateCatalogApi,
  updateSectionApi,
  updateUserApi,
  updateWorkerApi,
  updateWorkScheduleApi,
  upsertAttendanceApi,
} from '../services/apiClient';
import {
  clearAuthSession,
  loadAttendance,
  loadAuthSession,
  loadCatalog,
  loadHistory,
  loadImportAudit,
  loadSections,
  loadTheme,
  loadWorkers,
  saveAttendance,
  saveAuthSession,
  saveCatalog,
  saveHistory,
  saveImportAudit,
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

export interface BulkAttendanceItem extends AttendanceWriteExtras {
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
  authToken: string | null;
  theme: Theme;
  backendMode: BackendMode;
  workers: Worker[];
  attendance: AttendanceData;
  sections: string[];
  sectionItems: SectionItem[];
  catalog: AttendanceCatalogItem[];
  attendanceHistory: AttendanceHistoryEntry[];
  importBatches: ImportBatchAudit[];
  appUsers: AppUserItem[];
  systemParams: SystemParameters;
  reasonsCatalog: string[];
  rolePermissions: RolePermissionsMap;
  aiConfig: AiConfigSummary | null;
  adminAudit: AdminAuditSummary | null;
  planning: PlanningBootstrapPayload;
  unimportedRows: ImportRow[];
  storageError: string | null;
  login: (role: UserRole, options?: { forceLocal?: boolean }) => Promise<LoginOutcome>;
  loginWithToken: (token: string) => Promise<LoginOutcome>;
  logout: () => void;
  toggleTheme: () => void;
  addWorker: (w: Omit<Worker, 'id' | 'active'>) => Promise<boolean>;
  updateWorker: (w: Worker) => Promise<boolean>;
  deleteWorker: (id: string) => Promise<boolean>;
  executeWorkerDeletion: (payload: {
    workerIds: string[];
    mode: 'LOGICAL' | 'PHYSICAL';
    reason: string;
    confirmation: string;
    historyPolicy: 'ANONYMIZE' | 'PRESERVE';
    acknowledgeDependencies: true;
  }) => Promise<WorkerDeletionResult | null>;
  bulkUpdateWorkers: (
    ids: string[],
    patch: {
      section?: string;
      department?: string;
      shift?: 'Mañana' | 'Tarde' | 'Noche';
      scheduleCode?: WorkScheduleCode;
      rotatingShiftCode?: RotatingShiftCode | null;
      active?: boolean;
    }
  ) => Promise<number>;
  toggleWorkerActive: (id: string) => Promise<boolean>;
  markAttendance: (
    workerId: string,
    dateKey: string,
    status: AttendanceStatus | null,
    comment?: string,
    extras?: AttendanceWriteExtras
  ) => Promise<boolean>;
  bulkMarkAttendance: (items: BulkAttendanceItem[], source?: string) => Promise<number>;
  bulkDeleteAttendance: (items: BulkAttendanceDeleteItem[]) => Promise<number>;
  importWorkers: (data: Omit<Worker, 'id'>[]) => Promise<number>;
  addSection: (name: string, color?: string) => Promise<boolean>;
  updateSection: (currentNameOrId: string, patch: { name?: string; color?: string }) => Promise<boolean>;
  renameSection: (currentName: string, nextName: string) => Promise<boolean>;
  deleteSection: (name: string) => Promise<boolean>;
  saveReasonsCatalog: (reasons: string[]) => Promise<boolean>;
  saveSystemParams: (params: SystemParameters) => Promise<boolean>;
  saveRolePermissions: (perms: RolePermissionsMap) => Promise<boolean>;
  refreshUsers: () => Promise<void>;
  createAppUser: (input: { username: string; name: string; role: UserRole; active?: boolean }) => Promise<boolean>;
  updateAppUser: (id: string, patch: { name?: string; role?: UserRole; active?: boolean }) => Promise<boolean>;
  toggleAppUserActive: (id: string) => Promise<boolean>;
  refreshAiConfig: () => Promise<void>;
  saveAiConfig: (input: { apiKey?: string; model?: string; endpointUrl?: string; enabled?: boolean }) => Promise<AiConfigSummary | null>;
  deleteAiConfig: () => Promise<boolean>;
  testAiConnection: (input?: { apiKey?: string; model?: string; endpointUrl?: string; timeoutMs?: number }) => Promise<SubqTestResult | null>;
  analyzeWithSubq: (
    input: { text: string; sourceType?: string; sourceName?: string; referenceYear?: number },
    signal?: AbortSignal
  ) => Promise<{ ok: true; data: SubqParseResponse } | { ok: false; error: string }>;
  refreshAdminAudit: () => Promise<void>;
  addCatalogItem: (item: Omit<AttendanceCatalogItem, 'id' | 'isSystem'>) => Promise<boolean>;
  updateCatalogItem: (id: string, patch: Partial<Omit<AttendanceCatalogItem, 'id' | 'code' | 'isSystem'>>) => Promise<boolean>;
  toggleCatalogItem: (id: string) => Promise<boolean>;
  loadAttendanceHistory: (params?: { workerId?: string; dateKey?: string; from?: string; to?: string; limit?: number }) => Promise<AttendanceHistoryEntry[]>;
  commitSmartImport: (payload: CommitImportPayload) => Promise<ImportBatchAudit | null>;
  rollbackImportBatch: (batchId: string) => Promise<boolean>;
  exportSystemBackup: () => Promise<Record<string, unknown> | null>;
  restoreSystemBackup: (payload: unknown) => Promise<{ restoredWorkers: number; restoredAttendance: number; restoredCatalog: number } | null>;
  previewDatabaseReset: () => Promise<DatabaseResetPreview | null>;
  resetDatabase: (input: { mode: DatabaseResetMode; confirmation: string; reason?: string }) => Promise<DatabaseResetResult | null>;
  refreshPlanning: () => Promise<void>;
  updateWorkSchedule: (
    code: WorkScheduleCode,
    patch: { startTime: string; endTime: string; enabled: boolean; color: string; validFrom?: string | null; validTo?: string | null; reason?: string }
  ) => Promise<boolean>;
  saveSectionSchedule: (
    sectionName: string,
    payload: { weeklyMatrix: WeeklyScheduleMatrix; holidayPolicy: SectionHolidayPolicy; validFrom?: string | null; validTo?: string | null; active: boolean; notes?: string; reason?: string }
  ) => Promise<{ ok: boolean; warnings: string[] }>;
  copySectionSchedule: (targetSection: string, sourceSection: string) => Promise<boolean>;
  saveShiftConfig: (
    sectionName: string,
    shiftCode: RotatingShiftCode,
    payload: {
      name?: string;
      workingDays: number[];
      restDays: number[];
      allowedSchedules: WorkScheduleCode[];
      rotationCycle?: SectionShiftConfig['rotationCycle'];
      validFrom?: string | null;
      validTo?: string | null;
      active: boolean;
      notes?: string;
      reason?: string;
    }
  ) => Promise<boolean>;
  syncChileanHolidays: (year: number) => Promise<ChileanHolidayItem[] | null>;
  createCustomHoliday: (payload: {
    dateKey: string;
    name: string;
    holidayType: ChileanHolidayType;
    territorialScope: string;
    irrenunciable: boolean;
    movable: boolean;
    source: string;
  }) => Promise<boolean>;
  deleteChileanHoliday: (id: string) => Promise<boolean>;
  createScheduleException: (payload: {
    dateKey: string;
    scope: 'SECTION' | 'WORKER';
    sectionName?: string;
    workerId?: string;
    workStatus: 'WORKS' | 'RESTS';
    allowedSchedules: WorkScheduleCode[];
    shiftCode?: RotatingShiftCode | null;
    reason: string;
    legalWarningAck: boolean;
    validFrom?: string | null;
    validTo?: string | null;
  }) => Promise<ScheduleExceptionItem | null>;
  deleteScheduleException: (id: string) => Promise<boolean>;
  assignWorkerSchedule: (
    workerId: string,
    payload: {
      sectionName?: string;
      shiftCode: RotatingShiftCode | null;
      scheduleCode: WorkScheduleCode;
      workingDays: number[];
      restDays: number[];
      validFrom: string;
      validTo?: string | null;
      isException: boolean;
      reason?: string;
    }
  ) => Promise<WorkerAssignmentItem | null>;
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
  const [localSectionColors, setLocalSectionColors] = useState<Record<string, string>>({});
  const [catalog, setCatalog] = useState<AttendanceCatalogItem[]>(() => loadCatalog());
  const [attendanceHistory, setAttendanceHistory] = useState<AttendanceHistoryEntry[]>(() => loadHistory());
  const [importBatches, setImportBatches] = useState<ImportBatchAudit[]>(() => loadImportAudit());
  const [appUsers, setAppUsers] = useState<AppUserItem[]>([]);
  const [systemParams, setSystemParams] = useState<SystemParameters>(DEFAULT_SYSTEM_PARAMETERS);
  const [reasonsCatalog, setReasonsCatalog] = useState<string[]>(DEFAULT_REASONS_CATALOG);
  const [rolePermissions, setRolePermissions] = useState<RolePermissionsMap>(
    DEFAULT_ROLE_PERMISSIONS as unknown as RolePermissionsMap
  );
  const [aiConfig, setAiConfig] = useState<AiConfigSummary | null>(null);
  const [adminAudit, setAdminAudit] = useState<AdminAuditSummary | null>(null);
  const [planning, setPlanning] = useState<PlanningBootstrapPayload>(() => {
    const y = new Date().getFullYear();
    return {
      workSchedules: DEFAULT_WORK_SCHEDULES,
      sectionSchedules: APP_CONFIG.defaultSections.map((sec, idx) => ({
        id: `local-sec-${idx}`,
        sectionName: sec,
        ...getInitialSectionPreset(sec),
        validFrom: null,
        validTo: null,
        active: true,
        notes: null,
      })),
      shiftConfigs: [],
      holidays: [...computeOfficialChileanHolidayDetails(y), ...computeOfficialChileanHolidayDetails(y + 1)],
      exceptions: [],
      assignments: [],
      auditLogs: [],
    };
  });
  const [unimportedRows, setUnimportedRows] = useState<ImportRow[]>([]);
  const sessionEpochRef = useRef(0);

  const [workers, setWorkers] = useState<Worker[]>(() => loadWorkers(DEMO_WORKERS));
  const [attendance, setAttendance] = useState<AttendanceData>(() => loadAttendance(DEMO_ATTENDANCE));

  const sectionItems = useMemo<SectionItem[]>(
    () =>
      backendMode === 'api'
        ? apiSections.map(s => ({ ...s, color: s.color || getSectionColor(s.name) }))
        : sections.map(name => ({
            id: name,
            name,
            color: localSectionColors[name.toLowerCase()] ?? getSectionColor(name),
          })),
    [backendMode, apiSections, sections, localSectionColors]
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

  useEffect(() => {
    if (backendMode !== 'local') return;
    saveCatalog(catalog);
  }, [catalog, backendMode]);

  useEffect(() => {
    if (backendMode !== 'local') return;
    saveHistory(attendanceHistory);
  }, [attendanceHistory, backendMode]);

  useEffect(() => {
    if (backendMode !== 'local') return;
    saveImportAudit(importBatches);
  }, [importBatches, backendMode]);

  const loadExtrasFromBackend = useCallback(async (token: string, role: UserRole, expectedEpoch?: number) => {
    const isStale = () => expectedEpoch !== undefined && sessionEpochRef.current !== expectedEpoch;
    try {
      const [params, planningRes] = await Promise.all([
        fetchParametersApi(token).catch(() => null),
        fetchPlanningBootstrapApi(token).catch(() => null),
      ]);
      if (isStale()) return;
      if (params) {
        setSystemParams(params.system);
        setReasonsCatalog(params.reasons);
        setRolePermissions(params.rolePermissions);
      }
      if (planningRes) {
        setPlanning(planningRes);
      }
    } catch {
      // Conservar valores por defecto si aún no responde el endpoint secundario.
    }
    if (isStale()) return;
    if (role === UserRole.ADMIN || role === UserRole.SUPERVISOR) {
      try {
        const ai = role === UserRole.ADMIN ? await fetchAiConfigApi(token) : await fetchAiStatusApi(token);
        if (isStale()) return;
        setAiConfig(ai);
      } catch {
        if (!isStale()) setAiConfig(null);
      }
    } else {
      setAiConfig(null);
    }
    if (isStale()) return;
    if (role === UserRole.ADMIN) {
      try {
        const [usersList, audit] = await Promise.all([
          fetchUsersApi(token),
          fetchAdminAuditApi(token),
        ]);
        if (isStale()) return;
        setAppUsers(usersList);
        setAdminAudit(audit);
      } catch {
        // Sin bloqueo si falla carga secundaria de administración.
      }
    } else {
      setAppUsers([]);
      setAdminAudit(null);
    }
  }, []);

  // Restaurar sesión API existente al recargar la pestaña.
  useEffect(() => {
    if (!initialSession || initialSession.mode !== 'api' || !initialSession.token) return;
    let cancelled = false;
    const epoch = ++sessionEpochRef.current;
    void fetchInitialBackendData(initialSession.token)
      .then(data => {
        if (cancelled || sessionEpochRef.current !== epoch) return;
        setWorkers(data.workers);
        setApiSections(data.sectionItems);
        replaceSections(data.sections);
        setCatalog(data.catalog.length > 0 ? data.catalog : DEFAULT_ATTENDANCE_CATALOG);
        setAttendance(data.attendance);
        setImportBatches(data.importBatches);
        setUser(initialSession.user);
        void loadExtrasFromBackend(initialSession.token!, initialSession.user.role, epoch);
      })
      .catch(error => {
        if (cancelled || sessionEpochRef.current !== epoch) return;
        logEvent('warn', 'AppContext', 'restoreSession', 'No se pudo restaurar sesión API', { err: error });
        clearAuthSession();
        setAuthToken(null);
        setBackendMode('local');
      });
    return () => { cancelled = true; };
  }, [initialSession, replaceSections, loadExtrasFromBackend]);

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
    const epoch = ++sessionEpochRef.current;
    try {
      const data = await fetchInitialBackendData(token);
      if (sessionEpochRef.current !== epoch) return { ok: false, message: 'Sesión cancelada.' };
      const role = extractRoleFromToken(token);
      const payload = decodeJwtPayload(token);
      const username = typeof payload?.preferred_username === 'string' ? payload.preferred_username.slice(0, 80) : role.toLowerCase();
      const nextUser: User = { username, name: roleLabel(role), role };

      setAuthToken(token);
      setBackendMode('api');
      setWorkers(data.workers);
      setApiSections(data.sectionItems);
      replaceSections(data.sections);
      setCatalog(data.catalog.length > 0 ? data.catalog : DEFAULT_ATTENDANCE_CATALOG);
      setAttendance(data.attendance);
      setImportBatches(data.importBatches);
      setUser(nextUser);
      setStorageError(null);
      saveAuthSession({ user: nextUser, token, mode: 'api' });
      void loadExtrasFromBackend(token, role, epoch);
      logEvent('info', 'AppContext', 'loginWithToken', 'Sesión API iniciada con token', { role });
      return { ok: true };
    } catch (error) {
      const message = error instanceof ApiClientError ? error.message : 'Token inválido o servidor no disponible.';
      return { ok: false, message };
    }
  }, [replaceSections, loadExtrasFromBackend]);

  const login = useCallback(async (role: UserRole, options?: { forceLocal?: boolean }): Promise<LoginOutcome> => {
    const epoch = ++sessionEpochRef.current;
    if (!options?.forceLocal) {
      const apiAvailable = await checkBackendHealth();
      if (sessionEpochRef.current !== epoch) return { ok: false, message: 'Sesión cancelada.' };
      if (apiAvailable) {
        try {
          const auth = await devLoginApi(role);
          const data = await fetchInitialBackendData(auth.token);
          if (sessionEpochRef.current !== epoch) return { ok: false, message: 'Sesión cancelada.' };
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
          setCatalog(data.catalog.length > 0 ? data.catalog : DEFAULT_ATTENDANCE_CATALOG);
          setAttendance(data.attendance);
          setImportBatches(data.importBatches);
          setUser(nextUser);
          setStorageError(null);
          saveAuthSession({ user: nextUser, token: auth.token, mode: 'api' });
          void loadExtrasFromBackend(auth.token, nextUser.role, epoch);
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
    setCatalog(loadCatalog());
    setAttendance(loadAttendance(DEMO_ATTENDANCE));
    setAttendanceHistory(loadHistory());
    setImportBatches(loadImportAudit());
    setAppUsers([]);
    setAiConfig(null);
    setAdminAudit(null);
    setUser(nextUser);
    saveAuthSession({ user: nextUser, token: null, mode: 'local' });
    logEvent('info', 'AppContext', 'login', 'Sesión iniciada en modo local', { role });
    return { ok: true };
  }, [replaceSections, loadExtrasFromBackend]);

  const logout = useCallback(() => {
    sessionEpochRef.current += 1;
    clearAuthSession();
    setAuthToken(null);
    setApiSections([]);
    setAppUsers([]);
    setAiConfig(null);
    setAdminAudit(null);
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

  const executeWorkerDeletion = useCallback(async (payload: {
    workerIds: string[];
    mode: 'LOGICAL' | 'PHYSICAL';
    reason: string;
    confirmation: string;
    historyPolicy: 'ANONYMIZE' | 'PRESERVE';
    acknowledgeDependencies: true;
  }): Promise<WorkerDeletionResult | null> => {
    if (user?.role !== UserRole.ADMIN) return null;
    let result: WorkerDeletionResult | null = null;
    if (backendMode === 'api' && authToken) {
      try {
        result = await executeWorkerDeletionApi(authToken, payload);
      } catch (error) {
        handleApiError('executeWorkerDeletion', error);
        return null;
      }
    }
    const removed = new Set(payload.workerIds);
    setWorkers(prev => prev.filter(w => !removed.has(w.id)));
    setAttendance(prev => {
      const next = { ...prev };
      for (const id of removed) delete next[id];
      return next;
    });
    return result ?? {
      batchId: `LOCAL-${Date.now()}`,
      mode: payload.mode,
      requested: payload.workerIds.length,
      affected: payload.workerIds.length,
      historyAnonymized: 0,
      backupRows: 0,
      dependencies: { attendanceRecords: 0, attendanceHistory: 0, workerAssignments: 0, scheduleExceptions: 0 },
    };
  }, [user?.role, backendMode, authToken, handleApiError]);

  const bulkUpdateWorkers = useCallback(async (
    ids: string[],
    patch: {
      section?: string;
      department?: string;
      shift?: 'Mañana' | 'Tarde' | 'Noche';
      scheduleCode?: WorkScheduleCode;
      rotatingShiftCode?: RotatingShiftCode | null;
      active?: boolean;
    }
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
          ...(patch.department !== undefined ? { department: patch.department } : {}),
          ...(patch.shift !== undefined ? { shift: patch.shift } : {}),
          ...(patch.scheduleCode !== undefined ? { scheduleCode: patch.scheduleCode } : {}),
          ...(patch.rotatingShiftCode !== undefined ? { rotatingShiftCode: patch.rotatingShiftCode } : {}),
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

  const appendLocalHistory = useCallback((entry: Omit<AttendanceHistoryEntry, 'id' | 'changedAt'>) => {
    setAttendanceHistory(prev => [
      { ...entry, id: createId(), changedAt: new Date().toISOString() },
      ...prev.slice(0, 499),
    ]);
  }, []);

  const markAttendance = useCallback(async (
    workerId: string,
    dateKey: string,
    status: AttendanceStatus | null,
    comment?: string,
    extras?: AttendanceWriteExtras
  ): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'markAttendance', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const targetWorker = workers.find(w => w.id === workerId);
    if (!targetWorker || !isValidDateKey(dateKey)) return false;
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
          const saved = await upsertAttendanceApi(authToken, workerId, dateKey, status, comment, extras);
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

    const prevRecord = attendance[workerId]?.[dateKey];
    setAttendance(prev => {
      const workerRecord = { ...(prev[workerId] || {}) };
      if (status === null) {
        delete workerRecord[dateKey];
      } else {
        workerRecord[dateKey] = {
          dateKey,
          status,
          typeCode: extras?.typeCode ?? (status === AttendanceStatus.ABSENT && comment?.trim() ? 'AC' : status === AttendanceStatus.ABSENT ? 'AS' : status === AttendanceStatus.PRESENT && comment?.trim() ? 'PP' : status === AttendanceStatus.PRESENT ? 'P' : status),
          section: extras?.section?.trim() || targetWorker.section,
          reason: extras?.reason?.trim() || undefined,
          comment: comment?.trim().slice(0, APP_CONFIG.limits.maxCommentLength) || undefined,
          documentRef: extras?.documentRef?.trim() || undefined,
          scheduleCode: extras?.scheduleCode,
          rotatingShiftCode: extras?.rotatingShiftCode,
          periodEndDate: extras?.periodEndDate,
          scheduledStartTime: extras?.scheduledStartTime,
          scheduledEndTime: extras?.scheduledEndTime,
          scheduledHours: extras?.scheduledHours,
          workedHours: extras?.workedHours,
          actualStartTime: extras?.actualStartTime,
          actualEndTime: extras?.actualEndTime,
          lateMinutes: extras?.lateMinutes,
          earlyExitMinutes: extras?.earlyExitMinutes,
          exitMode: extras?.exitMode,
          crossesMidnight: extras?.crossesMidnight,
          authorizedException: extras?.authorizedException,
          authorizedBy: extras?.authorizedBy,
          notifiedBy: extras?.notifiedBy,
          notifiedAt: extras?.notifiedAt,
          compensatoryData: extras?.compensatoryData,
          updatedAt: Date.now(),
          updatedBy: user?.username,
        };
      }
      return { ...prev, [workerId]: workerRecord };
    });
    appendLocalHistory({
      workerId,
      workerRut: targetWorker.rut,
      workerName: targetWorker.name,
      dateKey,
      action: status === null ? 'DELETE' : prevRecord ? 'UPDATE' : 'CREATE',
      previousStatus: prevRecord?.status,
      previousTypeCode: prevRecord?.typeCode,
      previousComment: prevRecord?.comment,
      newStatus: status ?? undefined,
      newTypeCode: status ? (extras?.typeCode ?? status) : undefined,
      newReason: extras?.reason,
      newComment: comment,
      newDocumentRef: extras?.documentRef,
      section: extras?.section ?? targetWorker.section,
      changedBy: user?.username,
      source: extras?.source ?? 'MANUAL',
    });
    return true;
  }, [user, workers, attendance, backendMode, authToken, handleApiError, appendLocalHistory]);

  const bulkMarkAttendance = useCallback(async (items: BulkAttendanceItem[], source = 'BULK'): Promise<number> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'bulkMarkAttendance', 'Intento sin permisos', { role: user?.role });
      return 0;
    }
    const workerById = new Map(workers.map(w => [w.id, w]));
    const filtered = items.filter(
      item =>
        workerById.has(item.workerId) &&
        isValidDateKey(item.dateKey) &&
        Object.values(AttendanceStatus).includes(item.status)
    );
    if (filtered.length === 0) return 0;

    if (backendMode === 'api' && authToken) {
      try {
        const saved = await bulkUpsertAttendanceApi(authToken, filtered, source);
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
        const w = workerById.get(item.workerId);
        const workerRecords = next[item.workerId] ? { ...next[item.workerId] } : {};
        workerRecords[item.dateKey] = {
          dateKey: item.dateKey,
          status: item.status,
          typeCode: item.typeCode ?? (item.status === AttendanceStatus.ABSENT && item.comment?.trim() ? 'AC' : item.status === AttendanceStatus.ABSENT ? 'AS' : item.status === AttendanceStatus.PRESENT && item.comment?.trim() ? 'PP' : item.status === AttendanceStatus.PRESENT ? 'P' : item.status),
          section: item.section?.trim() || w?.section,
          reason: item.reason?.trim() || undefined,
          comment: item.comment?.trim().slice(0, APP_CONFIG.limits.maxCommentLength) || undefined,
          documentRef: item.documentRef?.trim() || undefined,
          scheduleCode: item.scheduleCode,
          rotatingShiftCode: item.rotatingShiftCode,
          periodEndDate: item.periodEndDate,
          scheduledStartTime: item.scheduledStartTime,
          scheduledEndTime: item.scheduledEndTime,
          scheduledHours: item.scheduledHours,
          workedHours: item.workedHours,
          actualStartTime: item.actualStartTime,
          actualEndTime: item.actualEndTime,
          lateMinutes: item.lateMinutes,
          earlyExitMinutes: item.earlyExitMinutes,
          exitMode: item.exitMode,
          crossesMidnight: item.crossesMidnight,
          authorizedException: item.authorizedException,
          authorizedBy: item.authorizedBy,
          notifiedBy: item.notifiedBy,
          notifiedAt: item.notifiedAt,
          compensatoryData: item.compensatoryData,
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

  const addSection = useCallback(async (name: string, color?: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) {
      logEvent('warn', 'AppContext', 'addSection', 'Intento sin permisos', { role: user?.role });
      return false;
    }
    const trimmed = name.trim().slice(0, 80);
    if (!trimmed || sections.some(s => s.toLowerCase() === trimmed.toLowerCase())) return false;

    if (backendMode === 'api' && authToken) {
      try {
        const created = await createSectionApi(authToken, trimmed, color);
        setApiSections(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'es')));
        replaceSections([...sections, created.name]);
        void fetchPlanningBootstrapApi(authToken)
          .then(setPlanning)
          .catch(err => logEvent('warn', 'AppContext', 'addSection', 'No se pudo refrescar planificación', { err }));
        return true;
      } catch (error) {
        handleApiError('addSection', error);
        return false;
      }
    }

    if (color) {
      setLocalSectionColors(prev => ({ ...prev, [trimmed.toLowerCase()]: color }));
    }
    return addLocalSection(trimmed);
  }, [user?.role, sections, backendMode, authToken, handleApiError, replaceSections, addLocalSection]);

  const updateSection = useCallback(async (
    currentNameOrId: string,
    patch: { name?: string; color?: string }
  ): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    const trimmedName = patch.name !== undefined ? patch.name.trim().slice(0, 80) : undefined;
    if (patch.name !== undefined && !trimmedName) return false;

    const currentItem = sectionItems.find(
      s => s.id === currentNameOrId || s.name.toLowerCase() === currentNameOrId.toLowerCase()
    );
    const currentName = currentItem?.name ?? currentNameOrId;

    if (
      trimmedName &&
      sections.some(s => s.toLowerCase() === trimmedName.toLowerCase() && s.toLowerCase() !== currentName.toLowerCase())
    ) {
      setStorageError('Ya existe otra sección con ese nombre.');
      return false;
    }

    if (backendMode === 'api' && authToken) {
      const target = apiSections.find(
        s => s.id === currentNameOrId || s.name.toLowerCase() === currentName.toLowerCase()
      );
      if (!target) return false;
      try {
        const updated = await updateSectionApi(authToken, target.id, {
          ...(trimmedName ? { name: trimmedName } : {}),
          ...(patch.color ? { color: patch.color } : {}),
        });
        setApiSections(prev =>
          prev.map(s => (s.id === updated.id ? updated : s)).sort((a, b) => a.name.localeCompare(b.name, 'es'))
        );
        if (updated.name !== target.name) {
          replaceSections(sections.map(s => (s === target.name ? updated.name : s)));
          setWorkers(prev => prev.map(w => (w.section === target.name ? { ...w, section: updated.name } : w)));
          void fetchPlanningBootstrapApi(authToken)
            .then(setPlanning)
            .catch(err => logEvent('warn', 'AppContext', 'updateSection', 'No se pudo refrescar planificación', { err }));
        }
        return true;
      } catch (error) {
        handleApiError('updateSection', error);
        return false;
      }
    }

    const nextName = trimmedName ?? currentName;
    if (trimmedName && trimmedName !== currentName) {
      replaceSections(sections.map(s => (s === currentName ? trimmedName : s)));
      setWorkers(prev => prev.map(w => (w.section === currentName ? { ...w, section: trimmedName } : w)));
    }
    if (patch.color) {
      const colorVal = patch.color;
      setLocalSectionColors(prev => {
        const copy = { ...prev };
        if (trimmedName && trimmedName !== currentName) delete copy[currentName.toLowerCase()];
        copy[nextName.toLowerCase()] = colorVal;
        return copy;
      });
    }
    return true;
  }, [user?.role, sectionItems, sections, backendMode, authToken, apiSections, replaceSections, handleApiError]);

  const renameSection = useCallback(
    async (currentName: string, nextName: string): Promise<boolean> =>
      updateSection(currentName, { name: nextName }),
    [updateSection]
  );

  const saveReasonsCatalog = useCallback(async (reasons: string[]): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    const cleaned = Array.from(new Set(reasons.map(r => r.trim()).filter(Boolean)));
    if (cleaned.length === 0) return false;
    if (backendMode === 'api' && authToken) {
      try {
        const res = await saveReasonsParameterApi(authToken, cleaned);
        setReasonsCatalog(res.reasons);
        return true;
      } catch (error) {
        handleApiError('saveReasonsCatalog', error);
        return false;
      }
    }
    setReasonsCatalog(cleaned);
    return true;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const saveSystemParams = useCallback(async (params: SystemParameters): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) return false;
    if (backendMode === 'api' && authToken) {
      try {
        const res = await saveSystemParameterApi(authToken, params);
        setSystemParams(res.system);
        return true;
      } catch (error) {
        handleApiError('saveSystemParams', error);
        return false;
      }
    }
    setSystemParams(params);
    return true;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const saveRolePermissions = useCallback(async (perms: RolePermissionsMap): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) return false;
    if (backendMode === 'api' && authToken) {
      try {
        const res = await saveRolePermissionsApi(authToken, perms);
        setRolePermissions(res.rolePermissions);
        return true;
      } catch (error) {
        handleApiError('saveRolePermissions', error);
        return false;
      }
    }
    setRolePermissions(perms);
    return true;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const refreshUsers = useCallback(async (): Promise<void> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) return;
    try {
      setAppUsers(await fetchUsersApi(authToken));
    } catch (error) {
      handleApiError('refreshUsers', error);
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const createAppUser = useCallback(async (input: { username: string; name: string; role: UserRole; active?: boolean }): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) {
      setStorageError('La administración de usuarios requiere backend API conectado.');
      return false;
    }
    try {
      const created = await createUserApi(authToken, input);
      setAppUsers(prev => [...prev, created]);
      return true;
    } catch (error) {
      handleApiError('createAppUser', error);
      return false;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const updateAppUser = useCallback(async (id: string, patch: { name?: string; role?: UserRole; active?: boolean }): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) return false;
    try {
      const updated = await updateUserApi(authToken, id, patch);
      setAppUsers(prev => prev.map(u => (u.id === updated.id ? updated : u)));
      return true;
    } catch (error) {
      handleApiError('updateAppUser', error);
      return false;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const toggleAppUserActive = useCallback(async (id: string): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) return false;
    try {
      const updated = await toggleUserActiveApi(authToken, id);
      setAppUsers(prev => prev.map(u => (u.id === updated.id ? updated : u)));
      return true;
    } catch (error) {
      handleApiError('toggleAppUserActive', error);
      return false;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const refreshAiConfig = useCallback(async (): Promise<void> => {
    if (!canWriteRole(user?.role) || backendMode !== 'api' || !authToken) return;
    try {
      const cfg = user?.role === UserRole.ADMIN ? await fetchAiConfigApi(authToken) : await fetchAiStatusApi(authToken);
      setAiConfig(cfg);
    } catch (error) {
      handleApiError('refreshAiConfig', error);
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const saveAiConfig = useCallback(async (input: {
    apiKey?: string; model?: string; endpointUrl?: string; enabled?: boolean;
  }): Promise<AiConfigSummary | null> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) {
      setStorageError('Configurar SubQ Savant 1.4 requiere sesión ADMIN conectada al servidor.');
      return null;
    }
    try {
      const saved = await saveAiConfigApi(authToken, input);
      setAiConfig(saved);
      return saved;
    } catch (error) {
      handleApiError('saveAiConfig', error);
      return null;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const deleteAiConfig = useCallback(async (): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) return false;
    try {
      const updated = await deleteAiConfigApi(authToken);
      setAiConfig(updated);
      return true;
    } catch (error) {
      handleApiError('deleteAiConfig', error);
      return false;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const testAiConnection = useCallback(async (input?: {
    apiKey?: string; model?: string; endpointUrl?: string; timeoutMs?: number;
  }): Promise<SubqTestResult | null> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) {
      setStorageError('La prueba real de SubQ Savant 1.4 requiere sesión ADMIN en modo API.');
      return null;
    }
    try {
      const result = await testAiConnectionApi(authToken, input);
      const updated = await fetchAiConfigApi(authToken).catch(() => null);
      if (updated) setAiConfig(updated);
      return result;
    } catch (error) {
      handleApiError('testAiConnection', error);
      return null;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const analyzeWithSubq = useCallback(async (
    input: { text: string; sourceType?: string; sourceName?: string; referenceYear?: number },
    signal?: AbortSignal
  ): Promise<{ ok: true; data: SubqParseResponse } | { ok: false; error: string }> => {
    if (!canWriteRole(user?.role)) {
      return { ok: false, error: 'Tu rol no tiene permisos para procesar con IA.' };
    }
    if (backendMode !== 'api' || !authToken) {
      return { ok: false, error: 'SubQ Savant 1.4 requiere sesión conectada al backend API.' };
    }
    try {
      const data = await parseWithSubqApi(authToken, input, signal);
      void refreshAiConfig();
      return { ok: true, data };
    } catch (error) {
      if ((error instanceof DOMException && error.name === 'AbortError') || signal?.aborted) {
        return { ok: false, error: 'Análisis SubQ cancelado por el usuario.' };
      }
      void refreshAiConfig();
      const message = error instanceof Error ? error.message : 'Fallo al invocar SubQ Savant 1.4.';
      return { ok: false, error: message };
    }
  }, [user?.role, backendMode, authToken, refreshAiConfig]);

  const refreshAdminAudit = useCallback(async (): Promise<void> => {
    if (user?.role !== UserRole.ADMIN || backendMode !== 'api' || !authToken) return;
    try {
      setAdminAudit(await fetchAdminAuditApi(authToken));
    } catch (error) {
      handleApiError('refreshAdminAudit', error);
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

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
    try {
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
    } catch (error) {
      handleApiError('loadDemoData', error);
      return 0;
    }
  }, [user?.role, importWorkers, backendMode, authToken, replaceSections, bulkMarkAttendance, handleApiError]);

  const addCatalogItem = useCallback(async (item: Omit<AttendanceCatalogItem, 'id' | 'isSystem'>): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    if (backendMode === 'api' && authToken) {
      try {
        const created = await createCatalogApi(authToken, item);
        setCatalog(prev => [...prev, created].sort((a, b) => a.sortOrder - b.sortOrder));
        return true;
      } catch (error) {
        handleApiError('addCatalogItem', error);
        return false;
      }
    }
    if (catalog.some(c => c.code === item.code || c.name.toLowerCase() === item.name.trim().toLowerCase())) {
      setStorageError('Ya existe una novedad con ese código o nombre.');
      return false;
    }
    const created: AttendanceCatalogItem = { ...item, id: createId(), isSystem: false };
    setCatalog(prev => [...prev, created].sort((a, b) => a.sortOrder - b.sortOrder));
    return true;
  }, [user?.role, backendMode, authToken, catalog, handleApiError]);

  const updateCatalogItem = useCallback(async (
    id: string,
    patch: Partial<Omit<AttendanceCatalogItem, 'id' | 'code' | 'isSystem'>>
  ): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    if (backendMode === 'api' && authToken) {
      try {
        const updated = await updateCatalogApi(authToken, id, patch);
        setCatalog(prev => prev.map(c => (c.id === updated.id ? updated : c)).sort((a, b) => a.sortOrder - b.sortOrder));
        return true;
      } catch (error) {
        handleApiError('updateCatalogItem', error);
        return false;
      }
    }
    setCatalog(prev => prev.map(c => (c.id === id ? { ...c, ...patch } : c)).sort((a, b) => a.sortOrder - b.sortOrder));
    return true;
  }, [user?.role, backendMode, authToken, handleApiError]);

  const toggleCatalogItem = useCallback(async (id: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    const current = catalog.find(c => c.id === id);
    if (!current) return false;
    if ((current.code === 'PRESENT' || current.code === 'P') && current.active) {
      setStorageError('El tipo base "Presente" no puede desactivarse.');
      return false;
    }
    if (backendMode === 'api' && authToken) {
      try {
        const updated = await toggleCatalogApi(authToken, id);
        setCatalog(prev => prev.map(c => (c.id === updated.id ? updated : c)));
        return true;
      } catch (error) {
        handleApiError('toggleCatalogItem', error);
        return false;
      }
    }
    setCatalog(prev => prev.map(c => (c.id === id ? { ...c, active: !c.active } : c)));
    return true;
  }, [user?.role, catalog, backendMode, authToken, handleApiError]);

  const loadAttendanceHistory = useCallback(async (
    params: { workerId?: string; dateKey?: string; from?: string; to?: string; limit?: number } = {}
  ): Promise<AttendanceHistoryEntry[]> => {
    if (backendMode === 'api' && authToken) {
      try {
        const list = await fetchAttendanceHistoryApi(authToken, params);
        setAttendanceHistory(list);
        return list;
      } catch (error) {
        handleApiError('loadAttendanceHistory', error);
        return [];
      }
    }
    return attendanceHistory.filter(h => {
      if (params.workerId && h.workerId !== params.workerId) return false;
      if (params.dateKey && h.dateKey !== params.dateKey) return false;
      if (params.from && h.dateKey < params.from) return false;
      if (params.to && h.dateKey > params.to) return false;
      return true;
    }).slice(0, params.limit ?? 100);
  }, [backendMode, authToken, attendanceHistory, handleApiError]);

  const commitSmartImport = useCallback(async (payload: CommitImportPayload): Promise<ImportBatchAudit | null> => {
    if (!canWriteRole(user?.role)) return null;
    if (backendMode === 'api' && authToken) {
      try {
        const res = await commitImportBatchApi(authToken, payload);
        if (res.createdWorkers.length > 0) {
          setWorkers(prev => [...prev, ...res.createdWorkers]);
          syncSectionsFromWorkers(res.createdWorkers);
          void refreshSectionsFromApi(authToken);
        }
        setAttendance(prev => {
          const next: AttendanceData = { ...prev };
          for (const { workerId, record } of res.appliedRecords) {
            next[workerId] = { ...(next[workerId] || {}), [record.dateKey]: record };
          }
          return next;
        });
        setImportBatches(prev => [res.batch, ...prev]);
        return res.batch;
      } catch (error) {
        handleApiError('commitSmartImport', error);
        return null;
      }
    }

    // Fallback en modo local
    const createdWorkers: Worker[] = [];
    const byRut = new Map(workers.map(w => [cleanRut(w.rut), w]));
    for (const nw of payload.newWorkers) {
      const cr = cleanRut(nw.rut);
      if (!cr || byRut.has(cr)) continue;
      const w: Worker = { ...nw, id: createId(), active: nw.active !== false };
      addLocalSection(w.section);
      createdWorkers.push(w);
      byRut.set(cr, w);
    }
    const allWorkers = [...workers, ...createdWorkers];
    if (createdWorkers.length > 0) setWorkers(allWorkers);

    const byId = new Map(allWorkers.map(w => [w.id, w]));
    const now = Date.now();
    const nextAttendance: AttendanceData = { ...attendance };
    let acceptedCount = 0;

    for (const r of payload.records) {
      const target = (r.workerId ? byId.get(r.workerId) : undefined)
        ?? (r.workerRut ? byRut.get(cleanRut(r.workerRut)) : undefined);
      if (!target) continue;
      const status = r.status ?? AttendanceStatus.PRESENT;
      const workerRecords = nextAttendance[target.id] ? { ...nextAttendance[target.id] } : {};
      workerRecords[r.dateKey] = {
        dateKey: r.dateKey,
        status,
        typeCode: r.typeCode ?? status,
        section: r.section ?? target.section,
        reason: r.reason,
        comment: r.comment,
        documentRef: r.documentRef,
        updatedAt: now,
        updatedBy: user?.username,
      };
      nextAttendance[target.id] = workerRecords;
      acceptedCount++;
    }
    setAttendance(nextAttendance);

    const audit: ImportBatchAudit = {
      id: createId(),
      sourceType: payload.sourceType,
      sourceName: payload.sourceName,
      rawExcerpt: payload.rawExcerpt?.slice(0, 4000),
      importedBy: user?.username,
      acceptedCount,
      rejectedCount: payload.rejectedCount,
      modifiedCount: payload.modifiedCount,
      createdWorkersCount: createdWorkers.length,
      status: 'APPLIED',
      createdAt: new Date().toISOString(),
    };
    setImportBatches(prev => [audit, ...prev]);
    return audit;
  }, [user, backendMode, authToken, workers, attendance, syncSectionsFromWorkers, refreshSectionsFromApi, handleApiError, addLocalSection]);

  const rollbackImportBatch = useCallback(async (batchId: string): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) {
      setStorageError('Solo Administrador puede revertir lotes importados.');
      return false;
    }
    if (backendMode === 'api' && authToken) {
      try {
        await rollbackImportBatchApi(authToken, batchId);
        const refreshed = await fetchInitialBackendData(authToken);
        setWorkers(refreshed.workers);
        setAttendance(refreshed.attendance);
        setImportBatches(refreshed.importBatches);
        setApiSections(refreshed.sectionItems);
        replaceSections(refreshed.sections);
        return true;
      } catch (error) {
        handleApiError('rollbackImportBatch', error);
        return false;
      }
    }
    setStorageError('El rollback automático requiere backend API conectado.');
    return false;
  }, [user?.role, backendMode, authToken, replaceSections, handleApiError]);

  const exportSystemBackup = useCallback(async (): Promise<Record<string, unknown> | null> => {
    if (user?.role !== UserRole.ADMIN) return null;
    if (backendMode === 'api' && authToken) {
      try {
        return await exportBackupApi(authToken);
      } catch (error) {
        handleApiError('exportSystemBackup', error);
        return null;
      }
    }
    return {
      version: 'controlpro-backup-v1',
      exportedAt: new Date().toISOString(),
      sections,
      catalog,
      workers,
      attendance,
    };
  }, [user?.role, backendMode, authToken, sections, catalog, workers, attendance, handleApiError]);

  const restoreSystemBackup = useCallback(async (payload: unknown) => {
    if (user?.role !== UserRole.ADMIN) return null;
    if (backendMode === 'api' && authToken) {
      try {
        const result = await restoreBackupApi(authToken, payload);
        const refreshed = await fetchInitialBackendData(authToken);
        setWorkers(refreshed.workers);
        setAttendance(refreshed.attendance);
        setCatalog(refreshed.catalog.length > 0 ? refreshed.catalog : DEFAULT_ATTENDANCE_CATALOG);
        setApiSections(refreshed.sectionItems);
        replaceSections(refreshed.sections);
        return result;
      } catch (error) {
        handleApiError('restoreSystemBackup', error);
        return null;
      }
    }
    setStorageError('La restauración de respaldo completo requiere backend API conectado.');
    return null;
  }, [user?.role, backendMode, authToken, replaceSections, handleApiError]);

  const previewDatabaseReset = useCallback(async (): Promise<DatabaseResetPreview | null> => {
    if (user?.role !== UserRole.ADMIN) return null;
    if (backendMode !== 'api' || !authToken) {
      setStorageError('La limpieza de base de datos requiere backend API conectado.');
      return null;
    }
    try {
      return await previewDatabaseResetApi(authToken);
    } catch (error) {
      handleApiError('previewDatabaseReset', error);
      return null;
    }
  }, [user?.role, backendMode, authToken, handleApiError]);

  const resetDatabase = useCallback(async (input: {
    mode: DatabaseResetMode;
    confirmation: string;
    reason?: string;
  }): Promise<DatabaseResetResult | null> => {
    if (user?.role !== UserRole.ADMIN) return null;
    if (backendMode !== 'api' || !authToken) {
      setStorageError('La limpieza de base de datos requiere backend API conectado.');
      return null;
    }
    try {
      const result = await executeDatabaseResetApi(authToken, input);
      const refreshed = await fetchInitialBackendData(authToken);
      setWorkers(refreshed.workers);
      setAttendance(refreshed.attendance);
      setCatalog(refreshed.catalog.length > 0 ? refreshed.catalog : DEFAULT_ATTENDANCE_CATALOG);
      setApiSections(refreshed.sectionItems);
      replaceSections(refreshed.sections);
      return result;
    } catch (error) {
      handleApiError('resetDatabase', error);
      return null;
    }
  }, [user?.role, backendMode, authToken, replaceSections, handleApiError]);

  const clearUnimportedRows = useCallback(() => setUnimportedRows([]), []);

  const refreshPlanning = useCallback(async (): Promise<void> => {
    if (backendMode !== 'api' || !authToken) return;
    try {
      const next = await fetchPlanningBootstrapApi(authToken);
      setPlanning(next);
    } catch (error) {
      handleApiError('refreshPlanning', error);
    }
  }, [backendMode, authToken, handleApiError]);

  const updateWorkSchedule = useCallback(async (
    code: WorkScheduleCode,
    patch: { startTime: string; endTime: string; enabled: boolean; color: string; validFrom?: string | null; validTo?: string | null; reason?: string }
  ): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) {
      setStorageError('Solo Administrador puede modificar jornadas globales.');
      return false;
    }
    if (backendMode === 'api' && authToken) {
      try {
        await updateWorkScheduleApi(authToken, code, patch);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('updateWorkSchedule', error);
        return false;
      }
    }
    setPlanning(prev => ({
      ...prev,
      workSchedules: prev.workSchedules.map(w => (w.code === code ? { ...w, ...patch } : w)),
    }));
    return true;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const saveSectionSchedule = useCallback(async (
    sectionName: string,
    payload: { weeklyMatrix: WeeklyScheduleMatrix; holidayPolicy: SectionHolidayPolicy; validFrom?: string | null; validTo?: string | null; active: boolean; notes?: string; reason?: string }
  ): Promise<{ ok: boolean; warnings: string[] }> => {
    if (!canWriteRole(user?.role)) return { ok: false, warnings: [] };
    if (backendMode === 'api' && authToken) {
      try {
        const res = await saveSectionScheduleApi(authToken, sectionName, payload);
        await refreshPlanning();
        return { ok: true, warnings: res.warnings };
      } catch (error) {
        handleApiError('saveSectionSchedule', error);
        return { ok: false, warnings: [] };
      }
    }
    setPlanning(prev => ({
      ...prev,
      sectionSchedules: [
        ...prev.sectionSchedules.filter(s => s.sectionName.toLowerCase() !== sectionName.toLowerCase()),
        {
          id: `local-${sectionName}`,
          sectionName,
          weeklyMatrix: payload.weeklyMatrix,
          holidayPolicy: payload.holidayPolicy,
          validFrom: payload.validFrom ?? null,
          validTo: payload.validTo ?? null,
          active: payload.active,
          notes: payload.notes ?? null,
        },
      ],
    }));
    return { ok: true, warnings: [] };
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const copySectionSchedule = useCallback(async (targetSection: string, sourceSection: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    if (backendMode === 'api' && authToken) {
      try {
        await copySectionScheduleApi(authToken, targetSection, sourceSection);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('copySectionSchedule', error);
        return false;
      }
    }
    return false;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const saveShiftConfig = useCallback(async (
    sectionName: string,
    shiftCode: RotatingShiftCode,
    payload: {
      name?: string;
      workingDays: number[];
      restDays: number[];
      allowedSchedules: WorkScheduleCode[];
      rotationCycle?: SectionShiftConfig['rotationCycle'];
      validFrom?: string | null;
      validTo?: string | null;
      active: boolean;
      notes?: string;
      reason?: string;
    }
  ): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    if (backendMode === 'api' && authToken) {
      try {
        await saveShiftConfigApi(authToken, sectionName, shiftCode, payload);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('saveShiftConfig', error);
        return false;
      }
    }
    return false;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const syncChileanHolidays = useCallback(async (year: number): Promise<ChileanHolidayItem[] | null> => {
    if (!canWriteRole(user?.role)) return null;
    if (backendMode === 'api' && authToken) {
      try {
        const res = await syncChileanHolidaysApi(authToken, year);
        await refreshPlanning();
        return res.holidays;
      } catch (error) {
        handleApiError('syncChileanHolidays', error);
        return null;
      }
    }
    return computeOfficialChileanHolidayDetails(year);
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const createCustomHoliday = useCallback(async (payload: {
    dateKey: string;
    name: string;
    holidayType: ChileanHolidayType;
    territorialScope: string;
    irrenunciable: boolean;
    movable: boolean;
    source: string;
  }): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) return false;
    if (backendMode === 'api' && authToken) {
      try {
        await createCustomHolidayApi(authToken, payload);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('createCustomHoliday', error);
        return false;
      }
    }
    return false;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const deleteChileanHoliday = useCallback(async (id: string): Promise<boolean> => {
    if (user?.role !== UserRole.ADMIN) return false;
    if (backendMode === 'api' && authToken) {
      try {
        await deleteHolidayApi(authToken, id);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('deleteChileanHoliday', error);
        return false;
      }
    }
    return false;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const createScheduleException = useCallback(async (payload: {
    dateKey: string;
    scope: 'SECTION' | 'WORKER';
    sectionName?: string;
    workerId?: string;
    workStatus: 'WORKS' | 'RESTS';
    allowedSchedules: WorkScheduleCode[];
    shiftCode?: RotatingShiftCode | null;
    reason: string;
    legalWarningAck: boolean;
    validFrom?: string | null;
    validTo?: string | null;
  }): Promise<ScheduleExceptionItem | null> => {
    if (!canWriteRole(user?.role)) return null;
    if (backendMode === 'api' && authToken) {
      try {
        const created = await createScheduleExceptionApi(authToken, payload);
        await refreshPlanning();
        return created;
      } catch (error) {
        handleApiError('createScheduleException', error);
        return null;
      }
    }
    return null;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const deleteScheduleException = useCallback(async (id: string): Promise<boolean> => {
    if (!canWriteRole(user?.role)) return false;
    if (backendMode === 'api' && authToken) {
      try {
        await deleteScheduleExceptionApi(authToken, id);
        await refreshPlanning();
        return true;
      } catch (error) {
        handleApiError('deleteScheduleException', error);
        return false;
      }
    }
    return false;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const assignWorkerSchedule = useCallback(async (
    workerId: string,
    payload: {
      sectionName?: string;
      shiftCode: RotatingShiftCode | null;
      scheduleCode: WorkScheduleCode;
      workingDays: number[];
      restDays: number[];
      validFrom: string;
      validTo?: string | null;
      isException: boolean;
      reason?: string;
    }
  ): Promise<WorkerAssignmentItem | null> => {
    if (!canWriteRole(user?.role)) return null;
    if (backendMode === 'api' && authToken) {
      try {
        const assigned = await assignWorkerScheduleApi(authToken, workerId, payload);
        const refreshed = await fetchInitialBackendData(authToken);
        setWorkers(refreshed.workers);
        await refreshPlanning();
        return assigned;
      } catch (error) {
        handleApiError('assignWorkerSchedule', error);
        return null;
      }
    }
    return null;
  }, [user?.role, backendMode, authToken, refreshPlanning, handleApiError]);

  const value = useMemo<AppState>(() => ({
    user, authToken, theme, backendMode, workers, attendance, sections, sectionItems, catalog, attendanceHistory, importBatches,
    appUsers, systemParams, reasonsCatalog, rolePermissions, aiConfig, adminAudit, planning,
    unimportedRows, storageError,
    login, loginWithToken, logout, toggleTheme, addWorker, updateWorker, deleteWorker, executeWorkerDeletion, bulkUpdateWorkers, toggleWorkerActive,
    markAttendance, bulkMarkAttendance, bulkDeleteAttendance, importWorkers, addSection, updateSection, renameSection, deleteSection,
    saveReasonsCatalog, saveSystemParams, saveRolePermissions, refreshUsers, createAppUser, updateAppUser, toggleAppUserActive,
    refreshAiConfig, saveAiConfig, deleteAiConfig, testAiConnection, analyzeWithSubq, refreshAdminAudit,
    addCatalogItem, updateCatalogItem, toggleCatalogItem, loadAttendanceHistory, commitSmartImport, rollbackImportBatch,
    exportSystemBackup, restoreSystemBackup, previewDatabaseReset, resetDatabase,
    refreshPlanning, updateWorkSchedule, saveSectionSchedule, copySectionSchedule, saveShiftConfig,
    syncChileanHolidays, createCustomHoliday, deleteChileanHoliday, createScheduleException, deleteScheduleException, assignWorkerSchedule,
    loadDemoData, setUnimportedRows, clearUnimportedRows, dismissStorageError,
  }), [
    user, authToken, theme, backendMode, workers, attendance, sections, sectionItems, catalog, attendanceHistory, importBatches,
    appUsers, systemParams, reasonsCatalog, rolePermissions, aiConfig, adminAudit, planning,
    unimportedRows, storageError,
    login, loginWithToken, logout, toggleTheme, addWorker, updateWorker, deleteWorker, executeWorkerDeletion, bulkUpdateWorkers, toggleWorkerActive,
    markAttendance, bulkMarkAttendance, bulkDeleteAttendance, importWorkers, addSection, updateSection, renameSection, deleteSection,
    saveReasonsCatalog, saveSystemParams, saveRolePermissions, refreshUsers, createAppUser, updateAppUser, toggleAppUserActive,
    refreshAiConfig, saveAiConfig, deleteAiConfig, testAiConnection, analyzeWithSubq, refreshAdminAudit,
    addCatalogItem, updateCatalogItem, toggleCatalogItem, loadAttendanceHistory, commitSmartImport, rollbackImportBatch,
    exportSystemBackup, restoreSystemBackup, previewDatabaseReset, resetDatabase,
    refreshPlanning, updateWorkSchedule, saveSectionSchedule, copySectionSchedule, saveShiftConfig,
    syncChileanHolidays, createCustomHoliday, deleteChileanHoliday, createScheduleException, deleteScheduleException, assignWorkerSchedule,
    loadDemoData, clearUnimportedRows, dismissStorageError,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = (): AppState => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp debe usarse dentro de <AppProvider>');
  return context;
};
