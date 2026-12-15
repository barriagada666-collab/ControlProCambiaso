import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AttendanceData, AttendanceStatus, User, UserRole, Worker } from '../types/domain';
import { APP_CONFIG } from '../config/appConfig';
import { formatDateKey, isValidDateKey } from '../utils/dateUtils';
import { cleanRut } from '../utils/rutUtils';
import { useSections } from '../hooks/useSections';
import {
  loadAttendance, loadTheme, loadWorkers,
  saveAttendance, saveTheme, saveWorkers, Theme,
} from './appStorage';

// --- ESTADO GLOBAL ---
interface AppState {
  user: User | null;
  theme: Theme;
  workers: Worker[];
  attendance: AttendanceData;
  sections: string[];
  storageError: string | null;
  login: (role: UserRole) => void;
  logout: () => void;
  toggleTheme: () => void;
  addWorker: (w: Omit<Worker, 'id' | 'active'>) => boolean;
  updateWorker: (w: Worker) => boolean;
  toggleWorkerActive: (id: string) => void;
  markAttendance: (workerId: string, dateKey: string, status: AttendanceStatus | null, comment?: string) => boolean;
  importWorkers: (data: Omit<Worker, 'id'>[]) => number;
  addSection: (name: string) => boolean;
  dismissStorageError: () => void;
}

const AppContext = createContext<AppState | undefined>(undefined);

const createId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `w-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const DEMO_WORKERS: Worker[] = [
  { id: '1', name: 'Juan Pérez', rut: '12.345.678-5', section: 'Extrusión', jobTitle: 'Operador', hireDate: '2022-01-01', active: true, shift: 'Mañana' },
  { id: '2', name: 'Maria Soto', rut: '98.765.432-5', section: 'Sellado', jobTitle: 'Supervisora', hireDate: '2021-05-10', active: true, shift: 'Tarde' },
  { id: '3', name: 'Carlos Diaz', rut: '15.666.777-3', section: 'Alusa', jobTitle: 'Ayudante', hireDate: '2023-08-15', active: true, shift: 'Mañana' },
  { id: '4', name: 'Ana Rojas', rut: '18.999.000-6', section: 'Bodega', jobTitle: 'Encargada', hireDate: '2020-03-20', active: true, shift: 'Tarde' },
  { id: '5', name: 'Pedro Silva', rut: '11.222.333-9', section: 'Mantenimiento', jobTitle: 'Técnico', hireDate: '2019-11-11', active: true, shift: 'Mañana' },
];

const today = formatDateKey(new Date());

const DEMO_ATTENDANCE: AttendanceData = {
  '1': { [today]: { dateKey: today, status: AttendanceStatus.PRESENT, updatedAt: Date.now() } },
  '2': { [today]: { dateKey: today, status: AttendanceStatus.LATE, updatedAt: Date.now() } },
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<Theme>(() => loadTheme());
  const [storageError, setStorageError] = useState<string | null>(null);
  const { sections, addSection } = useSections();

  const [workers, setWorkers] = useState<Worker[]>(() => loadWorkers(DEMO_WORKERS));
  const [attendance, setAttendance] = useState<AttendanceData>(() => loadAttendance(DEMO_ATTENDANCE));

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!saveWorkers(workers)) {
      setStorageError('No se pudieron guardar los trabajadores: almacenamiento lleno o bloqueado.');
    }
  }, [workers]);

  useEffect(() => {
    if (!saveAttendance(attendance)) {
      setStorageError('No se pudo guardar la asistencia: almacenamiento lleno o bloqueado.');
    }
  }, [attendance]);

  const login = useCallback((role: UserRole) => {
    const name = role === UserRole.ADMIN ? 'Administrador' : role === UserRole.SUPERVISOR ? 'Supervisor' : 'Visualizador';
    setUser({ id: role, username: 'user', name, role });
  }, []);

  const logout = useCallback(() => setUser(null), []);
  const toggleTheme = useCallback(() => setTheme(prev => (prev === 'light' ? 'dark' : 'light')), []);
  const dismissStorageError = useCallback(() => setStorageError(null), []);

  const addWorker = useCallback((worker: Omit<Worker, 'id' | 'active'>): boolean => {
    const rut = cleanRut(worker.rut);
    if (!rut || workers.some(w => cleanRut(w.rut) === rut)) return false;
    setWorkers(prev => [...prev, { ...worker, id: createId(), active: true }]);
    return true;
  }, [workers]);

  const updateWorker = useCallback((updated: Worker): boolean => {
    const rut = cleanRut(updated.rut);
    if (!rut || workers.some(w => w.id !== updated.id && cleanRut(w.rut) === rut)) return false;
    setWorkers(prev => prev.map(w => (w.id === updated.id ? updated : w)));
    return true;
  }, [workers]);

  const toggleWorkerActive = useCallback((id: string) => {
    setWorkers(prev => prev.map(w => (w.id === id ? { ...w, active: !w.active } : w)));
  }, []);

  const markAttendance = useCallback((
    workerId: string,
    dateKey: string,
    status: AttendanceStatus | null,
    comment?: string
  ): boolean => {
    if (!workers.some(w => w.id === workerId) || !isValidDateKey(dateKey)) return false;
    if (status !== null && !Object.values(AttendanceStatus).includes(status)) return false;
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
  }, [workers, user]);

  const importWorkers = useCallback((data: Omit<Worker, 'id'>[]): number => {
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
    accepted.forEach(w => addSection(w.section));
    setWorkers(prev => [
      ...prev,
      ...accepted.map(w => ({ ...w, id: createId(), active: true, shift: w.shift || 'Mañana' })),
    ]);
    return accepted.length;
  }, [workers, addSection]);

  const value = useMemo<AppState>(() => ({
    user, theme, workers, attendance, sections, storageError,
    login, logout, toggleTheme, addWorker, updateWorker, toggleWorkerActive,
    markAttendance, importWorkers, addSection, dismissStorageError,
  }), [
    user, theme, workers, attendance, sections, storageError,
    login, logout, toggleTheme, addWorker, updateWorker, toggleWorkerActive,
    markAttendance, importWorkers, addSection, dismissStorageError,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = (): AppState => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp debe usarse dentro de <AppProvider>');
  return context;
};
