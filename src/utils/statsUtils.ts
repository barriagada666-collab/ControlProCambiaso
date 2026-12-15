import { Worker, AttendanceData, KpiStats, SectionStat, AttendanceStatus } from '../types/domain';
import { STATUS_CONFIG } from '../config/appConfig';
import { formatDateKey, isHoliday, isWeekend, parseDateKey } from './dateUtils';

/**
 * Calcula el resumen diario con una sola iteración sobre los trabajadores.
 * Complejidad: O(N) donde N es el número de trabajadores.
 * Soporta filtrado por sección.
 */
export const calculateDailyOverview = (
  workers: Worker[], 
  attendance: AttendanceData, 
  dateKey: string, 
  sectionFilter: string | null = null
) => {
  // parseDateKey crea la fecha en hora local; `new Date('YYYY-MM-DD')` sería UTC
  // y en Chile cambiaría de día (rompiendo la detección de fin de semana).
  const dateObj = parseDateKey(dateKey);
  const isDayHoliday = isHoliday(dateKey);
  const isDayWeekend = dateObj ? isWeekend(dateObj) : false;
  const isEffectiveWorkDay = !isDayHoliday && !isDayWeekend;

  let totalWorkers = 0;
  let presentCount = 0;
  let absentCount = 0;
  let justifiedCount = 0;
  let lateCount = 0;
  const statusCounts: Record<AttendanceStatus, number> = {
    [AttendanceStatus.PRESENT]: 0,
    [AttendanceStatus.ABSENT_WITH_NOTICE]: 0,
    [AttendanceStatus.ABSENT]: 0,
    [AttendanceStatus.LATE]: 0,
    [AttendanceStatus.PERMIT]: 0,
    [AttendanceStatus.LICENSE]: 0,
    [AttendanceStatus.FREE]: 0,
    [AttendanceStatus.HOLIDAY]: 0,
    [AttendanceStatus.VACATION]: 0,
  };

  const sectionMap: Record<string, { total: number; present: number }> = {};
  
  // Lista de trabajadores con novedades (Atrasos o Ausencias) para el dashboard
  const criticalWorkers: (Worker & { status: AttendanceStatus; statusLabel: string; category: string; time?: number })[] = [];

  // Single Pass Loop: Filtra y calcula en una sola pasada
  const len = workers.length;
  for (let i = 0; i < len; i++) {
    const w = workers[i];
    
    // 1. Filtrar inactivos
    if (!w.active) continue;
    
    // 2. Filtrar por sección si aplica
    if (sectionFilter && w.section !== sectionFilter) continue;

    totalWorkers++;
    const section = w.section;

    // Inicializar acumuladores de sección
    if (!sectionMap[section]) {
      sectionMap[section] = { total: 0, present: 0 };
    }
    sectionMap[section].total++;

    const record = attendance[w.id]?.[dateKey];

    if (record && record.status) {
      statusCounts[record.status] = (statusCounts[record.status] ?? 0) + 1;
      const config = STATUS_CONFIG[record.status];
      if (config) {
        const { category, label } = config;

        switch (category) {
          case 'PRESENT':
            presentCount++;
            sectionMap[section].present++;
            break;
          case 'LATE':
            presentCount++;
            lateCount++;
            sectionMap[section].present++;
            criticalWorkers.push({ ...w, status: record.status, statusLabel: label, category, time: record.updatedAt });
            break;
          case 'ABSENT':
            absentCount++;
            criticalWorkers.push({ ...w, status: record.status, statusLabel: label, category, time: record.updatedAt });
            break;
          case 'JUSTIFIED':
            justifiedCount++;
            break;
        }
      }
    } else {
      // Sin marcar: Si es día laboral efectivo y ya pasó la hora de entrada, podría considerarse crítico
      // Por ahora no se agrega a criticalWorkers para no saturar el dashboard si es temprano
    }
  }

  // Cálculo de Tasa de Asistencia
  let attendanceRate = 0;
  if (totalWorkers > 0) {
    // Si es festivo/finde, la tasa es 100% si no hay trabajo programado, o calculada si hubo turnos especiales
    if (!isEffectiveWorkDay && presentCount === 0) {
        attendanceRate = 100; 
    } else {
        attendanceRate = Math.round((presentCount / totalWorkers) * 100);
    }
  }

  const registered = Object.values(statusCounts).reduce((sum, count) => sum + count, 0);
  const stats: KpiStats = {
    totalWorkers,
    scheduledWorkers: totalWorkers,
    presentCount,
    absentCount,
    lateCount,
    workersOnLeave: justifiedCount,
    attendanceRate,
    present: statusCounts[AttendanceStatus.PRESENT],
    absentWithNotice: statusCounts[AttendanceStatus.ABSENT_WITH_NOTICE],
    absentWithoutNotice: statusCounts[AttendanceStatus.ABSENT],
    late: statusCounts[AttendanceStatus.LATE],
    permit: statusCounts[AttendanceStatus.PERMIT],
    license: statusCounts[AttendanceStatus.LICENSE],
    free: statusCounts[AttendanceStatus.FREE],
    holiday: statusCounts[AttendanceStatus.HOLIDAY],
    vacation: statusCounts[AttendanceStatus.VACATION],
    unregistered: Math.max(0, totalWorkers - registered),
  };

  // Transformar mapa a array y ordenar por tasa de asistencia
  const sections: SectionStat[] = Object.entries(sectionMap).map(([name, data]) => ({
    name,
    total: data.total,
    present: data.present,
    rate: data.total > 0 ? Math.round((data.present / data.total) * 100) : 0
  })).sort((a, b) => b.rate - a.rate);

  return { stats, sections, criticalWorkers, isDayHoliday, isDayWeekend };
};

export const calculateWeeklyStats = (workers: Worker[], attendance: AttendanceData) => {
  const activeWorkers = workers.filter(w => w.active);
  const totalWorkers = activeWorkers.length;
  const days = [];
  const today = new Date();

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = formatDateKey(d);
    
    const isOff = isHoliday(key) || isWeekend(d);
    let present = 0;

    if (totalWorkers > 0) {
      for (let j = 0; j < totalWorkers; j++) {
        const wId = activeWorkers[j].id;
        const record = attendance[wId]?.[key];
        if (record?.status) {
          const cat = STATUS_CONFIG[record.status]?.category;
          if (cat === 'PRESENT' || cat === 'LATE') present++;
        }
      }
    }

    days.push({
      date: key,
      label: d.toLocaleDateString('es-ES', { weekday: 'short' }),
      fullDate: d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' }),
      rate: !isOff && totalWorkers > 0 ? Math.round((present / totalWorkers) * 100) : 0,
      isOff
    });
  }
  return days;
};

export const calculateTopLateWorkers = (workers: Worker[], attendance: AttendanceData) => {
  const activeWorkers = workers.filter(w => w.active);
  const now = new Date();
  const currentMonthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  
  const results = [];

  for (const w of activeWorkers) {
    let count = 0;
    const records = attendance[w.id];
    if (records) {
      for (const dateKey in records) {
        if (dateKey.startsWith(currentMonthPrefix) && records[dateKey].status === AttendanceStatus.LATE) {
          count++;
        }
      }
    }
    if (count > 0) results.push({ worker: w, count });
  }

  return results.sort((a, b) => b.count - a.count).slice(0, 3);
};