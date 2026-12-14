import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AttendanceStatus, SystemAlert } from '../types/domain';
import { useApp } from './AppContext';
import { APP_CONFIG } from '../config/appConfig';
import { formatDateKey, isHoliday, isWeekend } from '../utils/dateUtils';

interface NotificationContextType {
  alerts: SystemAlert[];
  dismissAlert: (id: string) => void;
}

const NotificationsContext = createContext<NotificationContextType | undefined>(undefined);

const LOOKBACK_DAYS = 30;

export const NotificationsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { workers, attendance } = useApp();
  const [alerts, setAlerts] = useState<SystemAlert[]>([]);

  useEffect(() => {
    const newAlerts: SystemAlert[] = [];
    const todayKey = formatDateKey(new Date());
    const maxAbsences = APP_CONFIG.businessRules.maxConsecutiveAbsences;

    workers.filter(w => w.active).forEach(worker => {
      const records = attendance[worker.id] ?? {};
      let consecutive = 0;
      const cursor = new Date();

      // Cuenta hacia atrás solo días laborables: fines de semana y feriados no cortan la racha.
      for (let i = 0; i < LOOKBACK_DAYS; i++) {
        const key = formatDateKey(cursor);
        const date = new Date(cursor);
        if (!isWeekend(date) && !isHoliday(key)) {
          const status = records[key]?.status;
          if (status === AttendanceStatus.ABSENT) consecutive++;
          else break; // otro estado o día sin registro corta la racha
        }
        cursor.setDate(cursor.getDate() - 1);
      }

      if (consecutive >= maxAbsences) {
        newAlerts.push({
          id: `abs-${worker.id}-${todayKey}-${consecutive}`,
          type: 'danger',
          title: 'Ausentismo crítico',
          message: `${worker.name} acumula ${consecutive} ausencias consecutivas en días laborables.`,
          date: todayKey,
        });
      }
    });

    setAlerts(newAlerts);
  }, [workers, attendance]);

  const dismissAlert = useCallback((id: string) => {
    setAlerts(prev => prev.filter(a => a.id !== id));
  }, []);

  const value = useMemo(() => ({ alerts, dismissAlert }), [alerts, dismissAlert]);

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
};

export const useNotifications = (): NotificationContextType => {
  const context = useContext(NotificationsContext);
  if (!context) throw new Error('useNotifications debe usarse dentro de <NotificationsProvider>');
  return context;
};
