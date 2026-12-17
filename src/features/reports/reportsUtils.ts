import {
  AttendanceCatalogItem,
  AttendanceData,
  AttendanceStatus,
  PlanningBootstrapPayload,
  RotatingShiftCode,
  Worker,
  WorkScheduleCode,
} from '../../types/domain';
import {
  classifyAttendanceRecord,
  type OfficialAttendanceCode,
} from '../../domain/attendanceCatalog';
import { getOfficialHolidayInfo } from '../../utils/holidaysUtils';
import { cleanRut } from '../../utils/rutUtils';
import { resolveWorkerDaySchedule, SCHEDULE_LABELS } from '../../utils/scheduleEngine';

export interface ReportFilters {
  year: string; // 'ALL' | '2026'
  month: string; // 'ALL' | '01'..'12'
  fromDate: string;
  toDate: string;
  exactDay: string;
  workerId: string;
  rutQuery: string;
  section: string;
  department: string;
  scheduleCode: '' | WorkScheduleCode;
  shiftCode: '' | 'NONE' | RotatingShiftCode;
  holidayOnly: 'ALL' | 'HOLIDAY_ONLY' | 'NON_HOLIDAY';
  typeCode: string;
  baseStatus: string;
  justified: 'ALL' | 'JUSTIFIED' | 'UNJUSTIFIED';
  updatedByQuery: string;
}

export const DEFAULT_REPORT_FILTERS: ReportFilters = {
  year: 'ALL',
  month: 'ALL',
  fromDate: '',
  toDate: '',
  exactDay: '',
  workerId: '',
  rutQuery: '',
  section: '',
  department: '',
  scheduleCode: '',
  shiftCode: '',
  holidayOnly: 'ALL',
  typeCode: '',
  baseStatus: '',
  justified: 'ALL',
  updatedByQuery: '',
};

export interface ReportDetailRow {
  workerId: string;
  workerName: string;
  workerRut: string;
  workerActive: boolean;
  section: string;
  department: string;
  scheduleCode: WorkScheduleCode;
  scheduleLabel: string;
  rotatingShiftCode: RotatingShiftCode | null;
  dateKey: string;
  status: AttendanceStatus;
  typeCode: string;
  officialCode: string;
  category: string;
  typeName: string;
  shortCode: string;
  color: string;
  countsAsAbsence: boolean;
  isRest: boolean;
  isSpecialPermit: boolean;
  isCompensatoryAgreement: boolean;
  isAttendance: boolean;
  isHoliday: boolean;
  holidayName: string;
  scheduledHours: number;
  workedHours: number;
  lateMinutes: number;
  isJustified: boolean;
  reason: string;
  comment: string;
  documentRef: string;
  updatedBy: string;
}

export interface MonthlyPoint {
  month: string;
  total: number;
  present: number;
  absences: number;
  lates: number;
  licenses: number;
  permits: number;
  vacations: number;
  attendanceRate: number;
  absenceRate: number;
  deltaRate: number | null;
}

export interface SectionComparisonPoint {
  section: string;
  workersCount: number;
  totalRecords: number;
  present: number;
  absences: number;
  lates: number;
  licenses: number;
  permits: number;
  vacations: number;
  attendanceRate: number;
  absenceRate: number;
}

export interface TypeDistributionPoint {
  code: string;
  name: string;
  shortCode: string;
  color: string;
  count: number;
  percentage: number;
}

export interface WorkerAbsenceRank {
  workerId: string;
  name: string;
  rut: string;
  section: string;
  absences: number;
  lates: number;
  licenses: number;
  totalRecords: number;
}

export interface DistributionBucketPoint {
  key: string;
  label: string;
  count: number;
  absences: number;
  hoursScheduled: number;
}

export interface ReportAnalytics {
  totalWorkers: number;
  activeWorkers: number;
  totalRecords: number;
  evaluableRecords: number;
  totalAttendances: number;
  totalPresentNormal: number;
  totalPresentEarlyExit: number;
  totalAbsences: number;
  totalAbsencesUnnotified: number;
  totalAbsencesNotified: number;
  totalRestLib: number;
  attendanceRate: number;
  absenceRate: number;
  totalLicenses: number;
  totalPermits: number;
  totalVacations: number;
  totalLates: number;
  totalLateMinutes: number;
  totalCompensatory: number;
  totalHolidayWork: number;
  totalScheduledHours: number;
  totalWorkedHours: number;
  trendVariation: number | null;
  rows: ReportDetailRow[];
  monthlyEvolution: MonthlyPoint[];
  sectionComparison: SectionComparisonPoint[];
  distributionByType: TypeDistributionPoint[];
  distributionBySchedule: DistributionBucketPoint[];
  distributionByShift: DistributionBucketPoint[];
  topAbsentWorkers: WorkerAbsenceRank[];
  topAbsentSections: SectionComparisonPoint[];
}

const norm = (val: string): string =>
  val.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const isRecordJustified = (
  code: string,
  status: AttendanceStatus,
  reason?: string,
  comment?: string,
  documentRef?: string
): boolean => {
  if (
    code === 'LIC' ||
    code === 'VAC' ||
    code === 'PE' ||
    code === 'LIB' ||
    code === 'PC' ||
    status === AttendanceStatus.LICENSE ||
    status === AttendanceStatus.VACATION ||
    status === AttendanceStatus.PERMIT ||
    status === AttendanceStatus.LIB ||
    status === AttendanceStatus.PC
  ) {
    return true;
  }
  return Boolean(reason?.trim() || comment?.trim() || documentRef?.trim());
};

export const computeReportAnalytics = (
  workers: Worker[],
  attendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  filters: ReportFilters,
  planning?: Partial<PlanningBootstrapPayload> | null,
  options: { viewerRedaction?: boolean } = {}
): ReportAnalytics => {
  const cleanRutFilter = cleanRut(filters.rutQuery);
  const rutSub = filters.rutQuery.trim().toLowerCase();
  const updatedBySub = norm(filters.updatedByQuery);

  // Trabajadores que cumplen filtro estructural (worker/rut/section/department/jornada/turno)
  const matchingWorkers = workers.filter(w => {
    if (filters.workerId && w.id !== filters.workerId) return false;
    if (rutSub) {
      const cleanW = cleanRut(w.rut);
      const hit = (cleanRutFilter && cleanW.includes(cleanRutFilter)) || w.rut.toLowerCase().includes(rutSub);
      if (!hit) return false;
    }
    if (filters.section && w.section !== filters.section) return false;
    if (filters.department && (w.department || 'Sin departamento') !== filters.department) return false;
    if (filters.scheduleCode) {
      const wSched: WorkScheduleCode = w.scheduleCode ?? (w.shift === 'Noche' ? 'NOCHE' : w.shift === 'Tarde' ? 'TARDE' : 'MANANA');
      if (wSched !== filters.scheduleCode) return false;
    }
    if (filters.shiftCode === 'NONE' && w.rotatingShiftCode) return false;
    if (filters.shiftCode && filters.shiftCode !== 'NONE' && w.rotatingShiftCode !== filters.shiftCode) return false;
    return true;
  });

  const rows: ReportDetailRow[] = [];

  for (const w of matchingWorkers) {
    const workerRecords = attendance[w.id];
    if (!workerRecords) continue;
    for (const dateKey of Object.keys(workerRecords)) {
      const rec = workerRecords[dateKey];
      if (!rec) continue;

      if (filters.year !== 'ALL' && !dateKey.startsWith(`${filters.year}-`)) continue;
      if (filters.month !== 'ALL' && dateKey.slice(5, 7) !== filters.month) continue;
      if (filters.exactDay && dateKey !== filters.exactDay) continue;
      if (filters.fromDate && dateKey < filters.fromDate) continue;
      if (filters.toDate && dateKey > filters.toDate) continue;

      const cls = classifyAttendanceRecord(rec, catalog);
      const effectiveSection = rec.section?.trim() || w.section;
      const daySched = resolveWorkerDaySchedule(w, dateKey, planning);
      const effectiveSchedule: WorkScheduleCode = rec.scheduleCode ?? daySched.effectiveSchedule;
      const effectiveShift: RotatingShiftCode | null = rec.rotatingShiftCode !== undefined ? rec.rotatingShiftCode : daySched.effectiveShift;
      const holidayInfo = daySched.holiday ?? getOfficialHolidayInfo(dateKey, planning?.holidays);
      const isHolidayDay = Boolean(holidayInfo);

      if (filters.section && effectiveSection !== filters.section) continue;
      if (filters.scheduleCode && effectiveSchedule !== filters.scheduleCode) continue;
      if (filters.shiftCode === 'NONE' && effectiveShift) continue;
      if (filters.shiftCode && filters.shiftCode !== 'NONE' && effectiveShift !== filters.shiftCode) continue;
      if (filters.holidayOnly === 'HOLIDAY_ONLY' && !isHolidayDay) continue;
      if (filters.holidayOnly === 'NON_HOLIDAY' && isHolidayDay) continue;
      if (filters.typeCode && cls.code !== filters.typeCode && rec.typeCode !== filters.typeCode) continue;
      if (filters.baseStatus && cls.baseStatus !== filters.baseStatus && rec.status !== filters.baseStatus) continue;

      const justified = isRecordJustified(cls.code, rec.status, rec.reason, rec.comment, rec.documentRef);
      if (filters.justified === 'JUSTIFIED' && !justified) continue;
      if (filters.justified === 'UNJUSTIFIED' && justified) continue;

      const actor = rec.updatedBy ?? '';
      if (updatedBySub && !norm(actor).includes(updatedBySub)) continue;

      const redactMedical = Boolean(options.viewerRedaction && cls.code === 'LIC');
      const scheduledHours = rec.scheduledHours ?? (cls.isRest ? 0 : daySched.scheduledHours);
      const workedHours = rec.workedHours ?? (cls.isAttendance ? scheduledHours : 0);

      rows.push({
        workerId: w.id,
        workerName: w.name,
        workerRut: w.rut,
        workerActive: w.active,
        section: effectiveSection,
        department: w.department || '',
        scheduleCode: effectiveSchedule,
        scheduleLabel: SCHEDULE_LABELS[effectiveSchedule],
        rotatingShiftCode: effectiveShift,
        dateKey,
        status: cls.baseStatus,
        typeCode: cls.code,
        officialCode: cls.code as OfficialAttendanceCode | string,
        category: cls.category,
        typeName: cls.name,
        shortCode: cls.shortCode,
        color: cls.color,
        countsAsAbsence: cls.countsAsAbsence,
        isRest: cls.isRest,
        isSpecialPermit: cls.isSpecialPermit,
        isCompensatoryAgreement: cls.isCompensatoryAgreement,
        isAttendance: cls.isAttendance,
        isHoliday: isHolidayDay,
        holidayName: holidayInfo?.name ?? '',
        scheduledHours,
        workedHours,
        lateMinutes: rec.lateMinutes ?? 0,
        isJustified: justified,
        reason: redactMedical ? 'Detalle médico reservado' : (rec.reason ?? ''),
        comment: redactMedical ? 'Información médica restringida' : (rec.comment ?? ''),
        documentRef: redactMedical ? '' : (rec.documentRef ?? ''),
        updatedBy: actor,
      });
    }
  }

  rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.workerName.localeCompare(b.workerName, 'es'));

  let totalAttendances = 0;
  let totalPresentNormal = 0;
  let totalPresentEarlyExit = 0;
  let totalAbsences = 0;
  let totalAbsencesUnnotified = 0;
  let totalAbsencesNotified = 0;
  let totalRestLib = 0;
  let totalLicenses = 0;
  let totalPermits = 0;
  let totalVacations = 0;
  let totalLates = 0;
  let totalLateMinutes = 0;
  let totalCompensatory = 0;
  let totalHolidayWork = 0;
  let totalScheduledHours = 0;
  let totalWorkedHours = 0;

  const monthMap = new Map<string, { present: number; absences: number; lates: number; licenses: number; permits: number; vacations: number; evaluable: number; total: number }>();
  const sectionMap = new Map<string, { present: number; absences: number; lates: number; licenses: number; permits: number; vacations: number; evaluable: number; total: number; workerIds: Set<string> }>();
  const typeMap = new Map<string, { code: string; name: string; shortCode: string; color: string; count: number }>();
  const schedMap = new Map<string, DistributionBucketPoint>();
  const shiftMap = new Map<string, DistributionBucketPoint>();
  const workerRankMap = new Map<string, WorkerAbsenceRank>();

  for (const w of matchingWorkers) {
    const secKey = w.section || 'Sin sección';
    if (!sectionMap.has(secKey)) {
      sectionMap.set(secKey, { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, evaluable: 0, total: 0, workerIds: new Set() });
    }
    sectionMap.get(secKey)!.workerIds.add(w.id);
  }

  for (const r of rows) {
    const isEvaluable = !r.isRest && !r.isCompensatoryAgreement;
    if (r.isAttendance) {
      totalAttendances++;
      if (r.typeCode === 'PP') totalPresentEarlyExit++;
      else if (r.typeCode === 'P') totalPresentNormal++;
      if (r.isHoliday) totalHolidayWork++;
    }
    if (r.countsAsAbsence) {
      totalAbsences++;
      if (r.typeCode === 'AS') totalAbsencesUnnotified++;
      else if (r.typeCode === 'AC') totalAbsencesNotified++;
    }
    if (r.isRest) totalRestLib++;
    if (r.typeCode === 'AT' || r.status === AttendanceStatus.LATE) {
      totalLates++;
      totalLateMinutes += r.lateMinutes;
    }
    if (r.typeCode === 'LIC' || r.status === AttendanceStatus.LICENSE) totalLicenses++;
    if (r.isSpecialPermit) totalPermits++;
    if (r.typeCode === 'VAC' || r.status === AttendanceStatus.VACATION) totalVacations++;
    if (r.isCompensatoryAgreement) totalCompensatory++;

    totalScheduledHours += r.scheduledHours;
    totalWorkedHours += r.workedHours;

    const ym = r.dateKey.slice(0, 7);
    const mp = monthMap.get(ym) ?? { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, evaluable: 0, total: 0 };
    mp.total++;
    if (isEvaluable) mp.evaluable++;
    if (r.isAttendance) mp.present++;
    if (r.countsAsAbsence) mp.absences++;
    if (r.typeCode === 'AT') mp.lates++;
    if (r.typeCode === 'LIC') mp.licenses++;
    if (r.isSpecialPermit) mp.permits++;
    if (r.typeCode === 'VAC') mp.vacations++;
    monthMap.set(ym, mp);

    const sp = sectionMap.get(r.section) ?? { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, evaluable: 0, total: 0, workerIds: new Set() };
    sp.workerIds.add(r.workerId);
    sp.total++;
    if (isEvaluable) sp.evaluable++;
    if (r.isAttendance) sp.present++;
    if (r.countsAsAbsence) sp.absences++;
    if (r.typeCode === 'AT') sp.lates++;
    if (r.typeCode === 'LIC') sp.licenses++;
    if (r.isSpecialPermit) sp.permits++;
    if (r.typeCode === 'VAC') sp.vacations++;
    sectionMap.set(r.section, sp);

    const tp = typeMap.get(r.typeCode) ?? { code: r.typeCode, name: r.typeName, shortCode: r.shortCode, color: r.color, count: 0 };
    tp.count++;
    typeMap.set(r.typeCode, tp);

    const sb = schedMap.get(r.scheduleCode) ?? { key: r.scheduleCode, label: r.scheduleLabel, count: 0, absences: 0, hoursScheduled: 0 };
    sb.count++;
    if (r.countsAsAbsence) sb.absences++;
    sb.hoursScheduled = Math.round((sb.hoursScheduled + r.scheduledHours) * 100) / 100;
    schedMap.set(r.scheduleCode, sb);

    const shiftKey = r.rotatingShiftCode ?? 'NONE';
    const shiftLabel = r.rotatingShiftCode ? `Turno ${r.rotatingShiftCode}` : 'Sin turno rotativo';
    const shb = shiftMap.get(shiftKey) ?? { key: shiftKey, label: shiftLabel, count: 0, absences: 0, hoursScheduled: 0 };
    shb.count++;
    if (r.countsAsAbsence) shb.absences++;
    shb.hoursScheduled = Math.round((shb.hoursScheduled + r.scheduledHours) * 100) / 100;
    shiftMap.set(shiftKey, shb);

    const wr = workerRankMap.get(r.workerId) ?? {
      workerId: r.workerId,
      name: r.workerName,
      rut: r.workerRut,
      section: r.section,
      absences: 0,
      lates: 0,
      licenses: 0,
      totalRecords: 0,
    };
    wr.totalRecords++;
    if (r.countsAsAbsence) wr.absences++;
    if (r.typeCode === 'AT') wr.lates++;
    if (r.typeCode === 'LIC') wr.licenses++;
    workerRankMap.set(r.workerId, wr);
  }

  const totalRecords = rows.length;
  const evaluableRecords = rows.filter(r => !r.isRest && !r.isCompensatoryAgreement).length;
  // El denominador excluye días LIB y acuerdos PC para evitar tasas engañosas.
  const attendanceRate = evaluableRecords > 0 ? Math.round((totalAttendances / evaluableRecords) * 100) : 0;
  const absenceRate = evaluableRecords > 0 ? Math.round((totalAbsences / evaluableRecords) * 100) : 0;

  const sortedMonths = [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  let prevRate: number | null = null;
  const monthlyEvolution: MonthlyPoint[] = sortedMonths.map(([month, m]) => {
    const rate = m.evaluable > 0 ? Math.round((m.present / m.evaluable) * 100) : 0;
    const absRate = m.evaluable > 0 ? Math.round((m.absences / m.evaluable) * 100) : 0;
    const deltaRate = prevRate === null ? null : rate - prevRate;
    prevRate = rate;
    return {
      month,
      total: m.total,
      present: m.present,
      absences: m.absences,
      lates: m.lates,
      licenses: m.licenses,
      permits: m.permits,
      vacations: m.vacations,
      attendanceRate: rate,
      absenceRate: absRate,
      deltaRate,
    };
  });

  const trendVariation = monthlyEvolution.length >= 2
    ? monthlyEvolution[monthlyEvolution.length - 1].deltaRate
    : null;

  const sectionComparison: SectionComparisonPoint[] = [...sectionMap.entries()]
    .map(([section, s]) => ({
      section,
      workersCount: s.workerIds.size,
      totalRecords: s.total,
      present: s.present,
      absences: s.absences,
      lates: s.lates,
      licenses: s.licenses,
      permits: s.permits,
      vacations: s.vacations,
      attendanceRate: s.evaluable > 0 ? Math.round((s.present / s.evaluable) * 100) : 0,
      absenceRate: s.evaluable > 0 ? Math.round((s.absences / s.evaluable) * 100) : 0,
    }))
    .sort((a, b) => b.totalRecords - a.totalRecords || a.section.localeCompare(b.section, 'es'));

  const distributionByType: TypeDistributionPoint[] = [...typeMap.values()]
    .map(t => ({
      ...t,
      percentage: totalRecords > 0 ? Math.round((t.count / totalRecords) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const topAbsentWorkers = [...workerRankMap.values()]
    .filter(w => w.absences > 0 || w.licenses > 0 || w.lates > 0)
    .sort((a, b) => b.absences - a.absences || b.licenses - a.licenses || b.lates - a.lates)
    .slice(0, 15);

  const topAbsentSections = [...sectionComparison]
    .filter(s => s.absences > 0 || s.totalRecords > 0)
    .sort((a, b) => b.absences - a.absences || b.absenceRate - a.absenceRate);

  return {
    totalWorkers: matchingWorkers.length,
    activeWorkers: matchingWorkers.filter(w => w.active).length,
    totalRecords,
    evaluableRecords,
    totalAttendances,
    totalPresentNormal,
    totalPresentEarlyExit,
    totalAbsences,
    totalAbsencesUnnotified,
    totalAbsencesNotified,
    totalRestLib,
    attendanceRate,
    absenceRate,
    totalLicenses,
    totalPermits,
    totalVacations,
    totalLates,
    totalLateMinutes,
    totalCompensatory,
    totalHolidayWork,
    totalScheduledHours: Math.round(totalScheduledHours * 100) / 100,
    totalWorkedHours: Math.round(totalWorkedHours * 100) / 100,
    trendVariation,
    rows,
    monthlyEvolution,
    sectionComparison,
    distributionByType,
    distributionBySchedule: [...schedMap.values()],
    distributionByShift: [...shiftMap.values()].sort((a, b) => a.label.localeCompare(b.label)),
    topAbsentWorkers,
    topAbsentSections,
  };
};
