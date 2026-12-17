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

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const formatMonthKeyLabel = (monthKey: string): string => {
  const m = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!m) return monthKey;
  const idx = Number(m[2]) - 1;
  return `${MONTH_NAMES_ES[idx] ?? m[2]} ${m[1]}`;
};

export interface SectionAbsenceBreakdown {
  sectionName: string;
  activeWorkers: number;
  presentCount: number;
  ppCount: number;
  asCount: number;
  acCount: number;
  totalAbsences: number;
  licCount: number;
  vacCount: number;
  peCount: number;
  atCount: number;
  libCount: number;
  pcCount: number;
  evaluableCount: number;
  absenceRate: number;
  attendanceRate: number;
}

export interface MonthlyAbsenceStat {
  monthKey: string;
  label: string;
  asCount: number;
  acCount: number;
  totalAbsences: number;
  licCount: number;
  vacCount: number;
  peCount: number;
  atCount: number;
  presentCount: number;
  evaluableCount: number;
  absenceRate: number;
}

export interface WorkerAbsenceRank {
  worker: Worker;
  asCount: number;
  acCount: number;
  totalAbsences: number;
  evaluableCount: number;
  absenceRate: number;
}

export interface WorkerLicenseRank {
  worker: Worker;
  licCount: number;
  vacCount: number;
  peCount: number;
}

export interface WorkerLatePeriodRank {
  worker: Worker;
  lateCount: number;
  lateMinutes: number;
}

export interface YearlyAbsenceStat {
  year: string;
  totalAbsences: number;
  licCount: number;
  atCount: number;
  presentCount: number;
  evaluableCount: number;
  absenceRate: number;
}

export interface ExecutiveSectionInsights {
  totalWorkersAll: number;
  activeWorkersCount: number;
  availableMonths: string[];
  activeMonthFilter: string;
  worstAbsenceMonth: MonthlyAbsenceStat | null;
  monthlyBreakdown: MonthlyAbsenceStat[];
  yearlyBreakdown: YearlyAbsenceStat[];
  sectionBreakdowns: SectionAbsenceBreakdown[];
  topAbsentWorkers: WorkerAbsenceRank[];
  topLicenseWorkers: WorkerLicenseRank[];
  topLateWorkersPeriod: WorkerLatePeriodRank[];
  totals: {
    asCount: number;
    acCount: number;
    totalAbsences: number;
    licCount: number;
    vacCount: number;
    peCount: number;
    atCount: number;
    ppCount: number;
    libCount: number;
    pcCount: number;
    presentCount: number;
    evaluableCount: number;
    absenceRate: number;
  };
}

/**
 * Analiza todas las novedades históricas (o de un mes seleccionado) por sección, tipo de ausencia,
 * mes con mayor ausentismo y rankings individuales de ausencias y licencias médicas.
 */
export const calculateExecutiveSectionInsights = (
  workers: Worker[],
  attendance: AttendanceData,
  sectionFilter: string | null = null,
  monthFilter = ''
): ExecutiveSectionInsights => {
  const normalizedSection = sectionFilter && sectionFilter !== 'ALL' ? sectionFilter.toLowerCase() : '';
  const allSectionWorkers = workers.filter(
    w => !normalizedSection || w.section.toLowerCase() === normalizedSection
  );
  const filteredWorkers = allSectionWorkers.filter(w => w.active);

  const monthSet = new Set<string>();
  const monthlyAcc = new Map<string, MonthlyAbsenceStat>();

  // Primera pasada histórica sobre todos los meses (para calcular siempre availableMonths y el Mes con más ausencias)
  for (const w of filteredWorkers) {
    const recs = attendance[w.id];
    if (!recs) continue;
    for (const dateKey in recs) {
      if (dateKey.length < 7) continue;
      const monthKey = dateKey.slice(0, 7);
      monthSet.add(monthKey);

      const cur = monthlyAcc.get(monthKey) ?? {
        monthKey,
        label: formatMonthKeyLabel(monthKey),
        asCount: 0,
        acCount: 0,
        totalAbsences: 0,
        licCount: 0,
        vacCount: 0,
        peCount: 0,
        atCount: 0,
        presentCount: 0,
        evaluableCount: 0,
        absenceRate: 0,
      };
      const cls = classifyAttendanceRecord(recs[dateKey]);
      if (cls.code === 'AS') {
        cur.asCount++;
        cur.totalAbsences++;
        cur.evaluableCount++;
      } else if (cls.code === 'AC' || (cls.countsAsAbsence && cls.code !== 'AS')) {
        cur.acCount++;
        cur.totalAbsences++;
        cur.evaluableCount++;
      } else if (cls.code === 'LIC') {
        cur.licCount++;
      } else if (cls.code === 'VAC') {
        cur.vacCount++;
      } else if (cls.code === 'PE') {
        cur.peCount++;
      } else if (cls.code === 'AT') {
        cur.atCount++;
        cur.presentCount++;
        cur.evaluableCount++;
      } else if (cls.isAttendance) {
        cur.presentCount++;
        cur.evaluableCount++;
      }
      monthlyAcc.set(monthKey, cur);
    }
  }

  const availableMonths = [...monthSet].sort((a, b) => b.localeCompare(a));
  const monthlyBreakdown = [...monthlyAcc.values()]
    .map(m => ({
      ...m,
      absenceRate: m.evaluableCount > 0 ? Math.round((m.totalAbsences / m.evaluableCount) * 1000) / 10 : 0,
    }))
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  const yearlyAcc = new Map<string, YearlyAbsenceStat>();
  for (const m of monthlyBreakdown) {
    const y = m.monthKey.slice(0, 4);
    const curY = yearlyAcc.get(y) ?? {
      year: y,
      totalAbsences: 0,
      licCount: 0,
      atCount: 0,
      presentCount: 0,
      evaluableCount: 0,
      absenceRate: 0,
    };
    curY.totalAbsences += m.totalAbsences;
    curY.licCount += m.licCount;
    curY.atCount += m.atCount;
    curY.presentCount += m.presentCount;
    curY.evaluableCount += m.evaluableCount;
    yearlyAcc.set(y, curY);
  }
  const yearlyBreakdown = [...yearlyAcc.values()]
    .map(y => ({
      ...y,
      absenceRate: y.evaluableCount > 0 ? Math.round((y.totalAbsences / y.evaluableCount) * 1000) / 10 : 0,
    }))
    .sort((a, b) => a.year.localeCompare(b.year));

  const worstAbsenceMonth =
    monthlyBreakdown.length === 0
      ? null
      : [...monthlyBreakdown].sort(
          (a, b) =>
            b.totalAbsences - a.totalAbsences ||
            b.absenceRate - a.absenceRate ||
            b.monthKey.localeCompare(a.monthKey)
        )[0];

  const activeMonthFilter = monthFilter && monthSet.has(monthFilter) ? monthFilter : '';

  const sectionAcc = new Map<string, SectionAbsenceBreakdown>();
  const workerAbsAcc: WorkerAbsenceRank[] = [];
  const workerLicAcc: WorkerLicenseRank[] = [];
  const workerLateAcc: WorkerLatePeriodRank[] = [];
  const totals = {
    asCount: 0,
    acCount: 0,
    totalAbsences: 0,
    licCount: 0,
    vacCount: 0,
    peCount: 0,
    atCount: 0,
    ppCount: 0,
    libCount: 0,
    pcCount: 0,
    presentCount: 0,
    evaluableCount: 0,
    absenceRate: 0,
  };

  for (const w of filteredWorkers) {
    const secName = w.section || 'Sin Sección';
    const secEntry = sectionAcc.get(secName) ?? {
      sectionName: secName,
      activeWorkers: 0,
      presentCount: 0,
      ppCount: 0,
      asCount: 0,
      acCount: 0,
      totalAbsences: 0,
      licCount: 0,
      vacCount: 0,
      peCount: 0,
      atCount: 0,
      libCount: 0,
      pcCount: 0,
      evaluableCount: 0,
      absenceRate: 0,
      attendanceRate: 100,
    };
    secEntry.activeWorkers++;

    let wAs = 0;
    let wAc = 0;
    let wLic = 0;
    let wVac = 0;
    let wPe = 0;
    let wAt = 0;
    let wAtMins = 0;
    let wEval = 0;

    const recs = attendance[w.id];
    if (recs) {
      for (const dateKey in recs) {
        if (activeMonthFilter && !dateKey.startsWith(activeMonthFilter)) continue;
        const cls = classifyAttendanceRecord(recs[dateKey]);

        if (cls.code === 'AS') {
          wAs++;
          wEval++;
          secEntry.asCount++;
          secEntry.totalAbsences++;
          secEntry.evaluableCount++;
          totals.asCount++;
          totals.totalAbsences++;
          totals.evaluableCount++;
        } else if (cls.code === 'AC' || (cls.countsAsAbsence && cls.code !== 'AS')) {
          wAc++;
          wEval++;
          secEntry.acCount++;
          secEntry.totalAbsences++;
          secEntry.evaluableCount++;
          totals.acCount++;
          totals.totalAbsences++;
          totals.evaluableCount++;
        } else if (cls.code === 'LIC') {
          wLic++;
          secEntry.licCount++;
          totals.licCount++;
        } else if (cls.code === 'VAC') {
          wVac++;
          secEntry.vacCount++;
          totals.vacCount++;
        } else if (cls.code === 'PE') {
          wPe++;
          secEntry.peCount++;
          totals.peCount++;
        } else if (cls.code === 'LIB') {
          secEntry.libCount++;
          totals.libCount++;
        } else if (cls.code === 'PC') {
          secEntry.pcCount++;
          totals.pcCount++;
        } else if (cls.code === 'AT') {
          wAt++;
          wAtMins += recs[dateKey]?.lateMinutes ?? 0;
          wEval++;
          secEntry.atCount++;
          secEntry.presentCount++;
          secEntry.evaluableCount++;
          totals.atCount++;
          totals.presentCount++;
          totals.evaluableCount++;
        } else if (cls.code === 'PP') {
          wEval++;
          secEntry.ppCount++;
          secEntry.presentCount++;
          secEntry.evaluableCount++;
          totals.ppCount++;
          totals.presentCount++;
          totals.evaluableCount++;
        } else if (cls.isAttendance) {
          wEval++;
          secEntry.presentCount++;
          secEntry.evaluableCount++;
          totals.presentCount++;
          totals.evaluableCount++;
        }
      }
    }

    sectionAcc.set(secName, secEntry);
    const totalWorkerAbs = wAs + wAc;
    if (totalWorkerAbs > 0) {
      workerAbsAcc.push({
        worker: w,
        asCount: wAs,
        acCount: wAc,
        totalAbsences: totalWorkerAbs,
        evaluableCount: wEval,
        absenceRate: wEval > 0 ? Math.round((totalWorkerAbs / wEval) * 1000) / 10 : 0,
      });
    }
    if (wLic > 0) {
      workerLicAcc.push({
        worker: w,
        licCount: wLic,
        vacCount: wVac,
        peCount: wPe,
      });
    }
    if (wAt > 0) {
      workerLateAcc.push({
        worker: w,
        lateCount: wAt,
        lateMinutes: wAtMins,
      });
    }
  }

  totals.absenceRate = totals.evaluableCount > 0
    ? Math.round((totals.totalAbsences / totals.evaluableCount) * 1000) / 10
    : 0;

  const sectionBreakdowns = [...sectionAcc.values()]
    .map(s => ({
      ...s,
      absenceRate: s.evaluableCount > 0 ? Math.round((s.totalAbsences / s.evaluableCount) * 1000) / 10 : 0,
      attendanceRate: s.evaluableCount > 0 ? Math.round((s.presentCount / s.evaluableCount) * 1000) / 10 : 100,
    }))
    .sort((a, b) => b.totalAbsences - a.totalAbsences || b.licCount - a.licCount || a.sectionName.localeCompare(b.sectionName, 'es'));

  const topAbsentWorkers = workerAbsAcc
    .sort((a, b) => b.totalAbsences - a.totalAbsences || b.absenceRate - a.absenceRate || a.worker.name.localeCompare(b.worker.name, 'es'))
    .slice(0, 8);

  const topLicenseWorkers = workerLicAcc
    .sort((a, b) => b.licCount - a.licCount || a.worker.name.localeCompare(b.worker.name, 'es'))
    .slice(0, 8);

  const topLateWorkersPeriod = workerLateAcc
    .sort((a, b) => b.lateCount - a.lateCount || b.lateMinutes - a.lateMinutes || a.worker.name.localeCompare(b.worker.name, 'es'))
    .slice(0, 8);

  return {
    totalWorkersAll: allSectionWorkers.length,
    activeWorkersCount: filteredWorkers.length,
    availableMonths,
    activeMonthFilter,
    worstAbsenceMonth,
    monthlyBreakdown,
    yearlyBreakdown,
    sectionBreakdowns,
    topAbsentWorkers,
    topLicenseWorkers,
    topLateWorkersPeriod,
    totals,
  };
};