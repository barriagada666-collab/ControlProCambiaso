
import React, { createContext, useCallback, useContext, useMemo, useState, useEffect } from 'react';
import { User, UserRole, Worker, AttendanceData, AttendanceStatus } from '../types/domain';
import { APP_CONFIG } from '../config/appConfig';
import { formatDateKey } from '../utils/commonUtils';
import { useSections } from '../hooks/useSections';

// --- STATE INTERFACES ---
interface AppState {
  user: User | null;
  theme: 'light' | 'dark';
  workers: Worker[];
  attendance: AttendanceData;
  sections: string[];
  login: (role: UserRole) => void;
  logout: () => void;
  toggleTheme: () => void;
  addWorker: (w: Omit<Worker, 'id' | 'active'>) => void;
  updateWorker: (w: Worker) => void;
  toggleWorkerActive: (id: string) => void;
  markAttendance: (workerId: string, dateKey: string, status: AttendanceStatus | null, comment?: string) => void;
  importWorkers: (data: Omit<Worker, 'id'>[]) => void;
  addSection: (name: string) => boolean;
}

const AppContext = createContext<AppState | undefined>(undefined);

/** Lee un valor persistido en localStorage con fallback seguro. */
const readStored = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
};

const DEMO_WORKERS: Worker[] = [
  { id: '1', name: 'Juan Pérez', rut: '12.345.678-9', section: 'Extrusión', jobTitle: 'Operador', hireDate: '2022-01-01', active: true, shift: 'Mañana' },
  { id: '2', name: 'Maria Soto', rut: '98.765.432-1', section: 'Sellado', jobTitle: 'Supervisora', hireDate: '2021-05-10', active: true, shift: 'Tarde' },
  { id: '3', name: 'Carlos Diaz', rut: '15.666.777-k', section: 'Alusa', jobTitle: 'Ayudante', hireDate: '2023-08-15', active: true, shift: 'Mañana' },
  { id: '4', name: 'Ana Rojas', rut: '18.999.000-1', section: 'Bodega', jobTitle: 'Encargada', hireDate: '2020-03-20', active: true, shift: 'Tarde' },
  { id: '5', name: 'Pedro Silva', rut: '11.222.333-4', section: 'Mantenimiento', jobTitle: 'Técnico', hireDate: '2019-11-11', active: true, shift: 'Mañana' },
];

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // --- AUTH STATE ---
  const [user, setUser] = useState<User | null>(null);

  // --- THEME STATE ---
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem(APP_CONFIG.themeStorageKey) as 'light' | 'dark') || 'light';
  });

  // --- SECTIONS HOOK ---
  const { sections, addSection } = useSections();

  // --- WORKER STATE (persistido en localStorage) ---
  const [workers, setWorkers] = useState<Worker[]>(() => readStored(APP_CONFIG.workersStorageKey, DEMO_WORKERS));

  // --- ATTENDANCE STATE (persistido en localStorage) ---
  const [attendance, setAttendance] = useState<AttendanceData>(() => readStored(APP_CONFIG.attendanceStorageKey, {
    '1': { [formatDateKey(new Date())]: { dateKey: formatDateKey(new Date()), status: AttendanceStatus.PRESENT, updatedAt: Date.now() } },
    '2': { [formatDateKey(new Date())]: { dateKey: formatDateKey(new Date()), status: AttendanceStatus.LATE, updatedAt: Date.now() } }
  }));

  // Effects
  useEffect(() => {
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
    localStorage.setItem(APP_CONFIG.themeStorageKey, theme);
  }, [theme]);

  // Persistencia de trabajadores y asistencia
  useEffect(() => {
    try { localStorage.setItem(APP_CONFIG.workersStorageKey, JSON.stringify(workers)); }
    catch (error) { console.error('Error guardando trabajadores', error); }
  }, [workers]);

  useEffect(() => {
    try { localStorage.setItem(APP_CONFIG.attendanceStorageKey, JSON.stringify(attendance)); }
    catch (error) { console.error('Error guardando asistencia', error); }
  }, [attendance]);

  // Actions (estables entre renders)
  const login = useCallback((role: UserRole) => setUser({ username: 'user', name: role === UserRole.ADMIN ? 'Administrador' : (role === UserRole.SUPERVISOR ? 'Supervisor' : 'Visualizador'), role }), []);
  const logout = useCallback(() => setUser(null), []);
  const toggleTheme = useCallback(() => setTheme(prev => prev === 'light' ? 'dark' : 'light'), []);

  const addWorkerFn = useCallback((w: Omit<Worker, 'id' | 'active'>) => {
    const newWorker = { ...w, id: Math.random().toString(36).substr(2, 9), active: true };
    setWorkers(prev => [...prev, newWorker]);
  }, []);

  const updateWorker = useCallback((updated: Worker) => {
    setWorkers(prev => prev.map(w => w.id === updated.id ? updated : w));
  }, []);

  const toggleWorkerActive = useCallback((id: string) => {
    setWorkers(prev => prev.map(w => w.id === id ? { ...w, active: !w.active } : w));
  }, []);

  const markAttendance = useCallback((workerId: string, dateKey: string, status: AttendanceStatus | null, comment?: string) => {
    setAttendance(prev => {
      const workerRecord = { ...(prev[workerId] || {}) };
      if (status === null) {
        delete workerRecord[dateKey];
      } else {
        workerRecord[dateKey] = { dateKey, status, comment, updatedAt: Date.now(), updatedBy: user?.username };
      }
      return { ...prev, [workerId]: workerRecord };
    });
  }, [user]);

  const importWorkers = useCallback((data: Omit<Worker, 'id'>[]) => {
    data.forEach(w => addSection(w.section));
    const newWorkers = data.map(w => ({
      ...w,
      id: Math.random().toString(36).substr(2, 9),
      active: true,
      shift: w.shift || 'Mañana'
    }));
    setWorkers(prev => [...prev, ...newWorkers]);
  }, [addSection]);

  const value = useMemo<AppState>(() => ({
    user, theme, workers, attendance, sections,
    login, logout, toggleTheme, addWorker: addWorkerFn, updateWorker, toggleWorkerActive, markAttendance, importWorkers, addSection
  }), [user, theme, workers, attendance, sections, login, logout, toggleTheme, addWorkerFn, updateWorker, toggleWorkerActive, markAttendance, importWorkers, addSection]);

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
