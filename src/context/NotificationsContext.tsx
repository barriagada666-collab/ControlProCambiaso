import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { SystemAlert } from '../types/domain';
import { useApp } from './AppContext';
import { APP_CONFIG } from '../config/appConfig';
import { addDays, formatDateKey, isHoliday, isWeekend } from '../utils/dateUtils';
import { countConsecutiveAbsences } from '../utils/statsUtils';

interface NotificationContextType {
  alerts: SystemAlert[];
  dismissAlert: (id: string) => void;
}

const NotificationsContext = createContext<NotificationContextType | undefined>(undefined);

const LOOKBACK_DAYS = 30;

const latestWorkdayKey = (): string => {
  let cursor = new Date();
  for (let i = 0; i < 10; i++) {
    const key = formatDateKey(cursor);
    if (!isWeekend(cursor) && !isHoliday(key)) return key;
    cursor = addDays(cursor, -1);
  }
  return formatDateKey(new Date());
};

export const NotificationsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { workers, attendance } = useApp();
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());

  const alerts = useMemo(() => {
    const targetKey = latestWorkdayKey();
    const todayKey = formatDateKey(new Date());
    const maxAbsences = APP_CONFIG.businessRules.maxConsecutiveAbsences;
    const computed: SystemAlert[] = [];

    for (const worker of workers) {
      if (!worker.active) continue;
      const consecutive = countConsecutiveAbsences(attendance[worker.id], targetKey, {
        lookbackDays: LOOKBACK_DAYS,
      });
      if (consecutive >= maxAbsences) {
        const id = `abs-${worker.id}-${todayKey}-${consecutive}`;
        if (!dismissedIds.has(id)) {
          computed.push({
            id,
            type: 'danger',
            title: 'Ausentismo crítico',
            message: `${worker.name} acumula ${consecutive} ausencias consecutivas en días laborables.`,
            date: todayKey,
          });
        }
      }
    }
    return computed;
  }, [workers, attendance, dismissedIds]);

  const dismissAlert = useCallback((id: string) => {
    setDismissedIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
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
