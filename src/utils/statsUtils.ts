import { Worker, AttendanceData, AttendanceRecord, KpiStats, SectionStat, AttendanceStatus } from '../types/domain';
import { classifyAttendanceRecord } from '../domain/attendanceCatalog';
import { addDays, formatDateKey, isHoliday, isWeekend, parseDateKey } from './dateUtils';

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
  let unjustifiedAbsentCount = 0;
  let justifiedCount = 0;
  let restCount = 0;
  let lateCount = 0;
  let unmarkedCount = 0;

  const sectionMap: Record<string, { total: number; present: number }> = {};

  // Lista de trabajadores con novedades (Atrasos o Ausencias) para el dashboard
  const criticalWorkers: (Worker & { status: AttendanceStatus; statusLabel: string; category: string; time?: number })[] = [];
  const unmarkedWorkers: Worker[] = [];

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

    if (!sectionMap[section]) {
      sectionMap[section] = { total: 0, present: 0 };
    }
    sectionMap[section].total++;

    const record = attendance[w.id]?.[dateKey];

    if (record && record.status) {
      const cls = classifyAttendanceRecord(record);
      if (cls.isAttendance) {
        presentCount++;
        sectionMap[section].present++;
        if (cls.code === 'AT' || cls.baseStatus === AttendanceStatus.LATE) {
          lateCount++;
          criticalWorkers.push({
            ...w,
            status: record.status,
            statusLabel: cls.name,
            category: cls.category,
            time: record.updatedAt,
          });
        }
      } else if (cls.countsAsAbsence) {
        absentCount++;
        if (cls.isUnjustifiedAbsence || (cls.code !== 'AC' && !record.comment?.trim())) {
          unjustifiedAbsentCount++;
        }
        criticalWorkers.push({
          ...w,
          status: record.status,
          statusLabel: cls.name,
          category: cls.category,
          time: record.updatedAt,
        });
      } else if (cls.isRest) {
        restCount++;
      } else if (cls.isJustifiedAbsence || cls.isSpecialPermit) {
        justifiedCount++;
      }
      // PC (Acuerdo compensatorio) no suma ni a inasistencia ni a LIB ni se auto-convierte en P.
    } else {
      unmarkedCount++;
      unmarkedWorkers.push(w);
    }
  }

  // Cálculo de Tasa de Asistencia: LIB no es ausencia y se excluye del denominador cuando corresponde.
  let attendanceRate = 0;
  const hasAnyMarks = presentCount > 0 || absentCount > 0 || justifiedCount > 0;
  const scheduledWorkers = Math.max(0, totalWorkers - restCount);
  if (scheduledWorkers > 0) {
    if (!isEffectiveWorkDay && !hasAnyMarks) {
      attendanceRate = 100;
    } else {
      attendanceRate = Math.round((presentCount / scheduledWorkers) * 100);
    }
  } else if (totalWorkers > 0) {
    attendanceRate = 100;
  }

  const onTimeCount = Math.max(0, presentCount - lateCount);
  const punctualityRate = presentCount > 0 ? Math.round((onTimeCount / presentCount) * 100) : 100;

  const stats: KpiStats = {
    totalWorkers,
    presentCount,
    absentCount,
    lateCount,
    workersOnLeave: justifiedCount,
    attendanceRate,
  };

  // Transformar mapa a array y ordenar por tasa de asistencia
  const sections: SectionStat[] = Object.entries(sectionMap)
    .map(([name, data]) => ({
      name,
      total: data.total,
      present: data.present,
      rate: data.total > 0 ? Math.round((data.present / data.total) * 100) : 0,
    }))
    .sort((a, b) => b.rate - a.rate);

  return {
    stats,
    sections,
    criticalWorkers,
    unmarkedWorkers,
    unmarkedCount,
    unjustifiedAbsentCount,
    restCount,
    punctualityRate,
    isDayHoliday,
    isDayWeekend,
  };
};

export const calculateWeeklyStats = (
  workers: Worker[],
  attendance: AttendanceData,
  sectionFilter: string | null = null
) => {
  const activeWorkers = workers.filter(w => w.active && (!sectionFilter || w.section === sectionFilter));
  const totalWorkers = activeWorkers.length;
  const days = [];
  const today = new Date();

  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    const key = formatDateKey(d);

    const isOff = isHoliday(key) || isWeekend(d);
    let present = 0;

    if (totalWorkers > 0) {
      for (let j = 0; j < totalWorkers; j++) {
        const wId = activeWorkers[j].id;
        const record = attendance[wId]?.[key];
        if (record?.status) {
          if (classifyAttendanceRecord(record).isAttendance) present++;
        }
      }
    }

    days.push({
      date: key,
      label: d.toLocaleDateString('es-ES', { weekday: 'short' }),
      fullDate: d.toLocaleDateString('es-ES', { day: 'numeric', month: 'long' }),
      rate: !isOff && totalWorkers > 0 ? Math.round((present / totalWorkers) * 100) : 0,
      isOff,
    });
  }
  return days;
};

export const calculateTopLateWorkers = (
  workers: Worker[],
  attendance: AttendanceData,
  sectionFilter: string | null = null
) => {
  const activeWorkers = workers.filter(w => w.active && (!sectionFilter || w.section === sectionFilter));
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

/**
 * Cuenta ausencias consecutivas en días laborables (salta fines de semana y feriados).
 * Cuando `includeForward` es true, suma también la racha posterior a `targetDateKey`
 * (útil al editar un día pasado en medio de una racha existente).
 */
export const countConsecutiveAbsences = (
  records: Record<string, AttendanceRecord> | undefined,
  targetDateKey: string,
  options: { assumeTargetAbsent?: boolean; includeForward?: boolean; lookbackDays?: number } = {}
): number => {
  const targetDate = parseDateKey(targetDateKey);
  if (!targetDate) return 0;

  const { assumeTargetAbsent = false, includeForward = false, lookbackDays = 30 } = options;
  const targetStatus = assumeTargetAbsent ? AttendanceStatus.ABSENT : records?.[targetDateKey]?.status;
  if (targetStatus !== AttendanceStatus.ABSENT) return 0;

  let consecutive = 1;

  for (let i = 1; i <= lookbackDays; i++) {
    const prev = addDays(targetDate, -i);
    const key = formatDateKey(prev);
    if (isWeekend(prev) || isHoliday(key)) continue;
    if (records?.[key]?.status === AttendanceStatus.ABSENT) consecutive++;
    else break;
  }

  if (includeForward) {
    for (let i = 1; i <= lookbackDays; i++) {
      const next = addDays(targetDate, i);
      const key = formatDateKey(next);
      if (isWeekend(next) || isHoliday(key)) continue;
      if (records?.[key]?.status === AttendanceStatus.ABSENT) consecutive++;
      else break;
    }
  }

  return consecutive;
};