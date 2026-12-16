import {
  AttendanceCatalogItem,
  AttendanceData,
  AttendanceStatus,
  Worker,
} from '../../types/domain';
import { cleanRut } from '../../utils/rutUtils';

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
  dateKey: string;
  status: AttendanceStatus;
  typeCode: string;
  typeName: string;
  shortCode: string;
  color: string;
  countsAsAbsence: boolean;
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

export interface ReportAnalytics {
  totalWorkers: number;
  activeWorkers: number;
  totalRecords: number;
  totalAttendances: number;
  totalAbsences: number;
  attendanceRate: number;
  absenceRate: number;
  totalLicenses: number;
  totalPermits: number;
  totalVacations: number;
  totalLates: number;
  trendVariation: number | null;
  rows: ReportDetailRow[];
  monthlyEvolution: MonthlyPoint[];
  sectionComparison: SectionComparisonPoint[];
  distributionByType: TypeDistributionPoint[];
  topAbsentWorkers: WorkerAbsenceRank[];
  topAbsentSections: SectionComparisonPoint[];
}

const norm = (val: string): string =>
  val.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const isRecordJustified = (
  status: AttendanceStatus,
  reason?: string,
  comment?: string,
  documentRef?: string
): boolean => {
  if (status === AttendanceStatus.LICENSE || status === AttendanceStatus.VACATION || status === AttendanceStatus.PERMIT) {
    return true;
  }
  return Boolean(reason?.trim() || comment?.trim() || documentRef?.trim());
};

export const computeReportAnalytics = (
  workers: Worker[],
  attendance: AttendanceData,
  catalog: AttendanceCatalogItem[],
  filters: ReportFilters
): ReportAnalytics => {
  const catalogByCode = new Map(catalog.map(c => [c.code, c]));
  const cleanRutFilter = cleanRut(filters.rutQuery);
  const rutSub = filters.rutQuery.trim().toLowerCase();
  const updatedBySub = norm(filters.updatedByQuery);

  // Trabajadores que cumplen filtro estructural (worker/rut/section/department)
  const matchingWorkers = workers.filter(w => {
    if (filters.workerId && w.id !== filters.workerId) return false;
    if (rutSub) {
      const cleanW = cleanRut(w.rut);
      const hit = (cleanRutFilter && cleanW.includes(cleanRutFilter)) || w.rut.toLowerCase().includes(rutSub);
      if (!hit) return false;
    }
    if (filters.section && w.section !== filters.section) return false;
    if (filters.department && (w.department || 'Sin departamento') !== filters.department) return false;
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

      const resolvedCode = rec.typeCode
        ?? (rec.status === AttendanceStatus.ABSENT && rec.comment?.trim() ? 'ABSENT_JUSTIFIED' : rec.status);
      const cat = catalogByCode.get(resolvedCode) ?? catalogByCode.get(rec.status);
      const effectiveSection = rec.section?.trim() || w.section;

      if (filters.section && effectiveSection !== filters.section) continue;
      if (filters.typeCode && resolvedCode !== filters.typeCode) continue;
      if (filters.baseStatus && rec.status !== filters.baseStatus) continue;

      const justified = isRecordJustified(rec.status, rec.reason, rec.comment, rec.documentRef);
      if (filters.justified === 'JUSTIFIED' && !justified) continue;
      if (filters.justified === 'UNJUSTIFIED' && justified) continue;

      const actor = rec.updatedBy ?? '';
      if (updatedBySub && !norm(actor).includes(updatedBySub)) continue;

      const countsAsAbsence = cat ? cat.countsAsAbsence : rec.status === AttendanceStatus.ABSENT;
      rows.push({
        workerId: w.id,
        workerName: w.name,
        workerRut: w.rut,
        workerActive: w.active,
        section: effectiveSection,
        department: w.department || '',
        dateKey,
        status: rec.status,
        typeCode: resolvedCode,
        typeName: cat?.name ?? rec.status,
        shortCode: cat?.shortCode ?? rec.status.slice(0, 3),
        color: cat?.color ?? '#64748b',
        countsAsAbsence,
        isJustified: justified,
        reason: rec.reason ?? '',
        comment: rec.comment ?? '',
        documentRef: rec.documentRef ?? '',
        updatedBy: actor,
      });
    }
  }

  rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.workerName.localeCompare(b.workerName, 'es'));

  let totalAttendances = 0;
  let totalAbsences = 0;
  let totalLicenses = 0;
  let totalPermits = 0;
  let totalVacations = 0;
  let totalLates = 0;

  const monthMap = new Map<string, { present: number; absences: number; lates: number; licenses: number; permits: number; vacations: number; total: number }>();
  const sectionMap = new Map<string, { present: number; absences: number; lates: number; licenses: number; permits: number; vacations: number; total: number; workerIds: Set<string> }>();
  const typeMap = new Map<string, { code: string; name: string; shortCode: string; color: string; count: number }>();
  const workerRankMap = new Map<string, WorkerAbsenceRank>();

  for (const w of matchingWorkers) {
    const secKey = w.section || 'Sin sección';
    if (!sectionMap.has(secKey)) {
      sectionMap.set(secKey, { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, total: 0, workerIds: new Set() });
    }
    sectionMap.get(secKey)!.workerIds.add(w.id);
  }

  for (const r of rows) {
    const isPresent = !r.countsAsAbsence && (r.status === AttendanceStatus.PRESENT || r.status === AttendanceStatus.LATE);
    if (isPresent) totalAttendances++;
    if (r.countsAsAbsence || r.status === AttendanceStatus.ABSENT) totalAbsences++;
    if (r.status === AttendanceStatus.LATE) totalLates++;
    if (r.status === AttendanceStatus.LICENSE) totalLicenses++;
    if (r.status === AttendanceStatus.PERMIT) totalPermits++;
    if (r.status === AttendanceStatus.VACATION) totalVacations++;

    const ym = r.dateKey.slice(0, 7);
    const mp = monthMap.get(ym) ?? { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, total: 0 };
    mp.total++;
    if (isPresent) mp.present++;
    if (r.countsAsAbsence || r.status === AttendanceStatus.ABSENT) mp.absences++;
    if (r.status === AttendanceStatus.LATE) mp.lates++;
    if (r.status === AttendanceStatus.LICENSE) mp.licenses++;
    if (r.status === AttendanceStatus.PERMIT) mp.permits++;
    if (r.status === AttendanceStatus.VACATION) mp.vacations++;
    monthMap.set(ym, mp);

    const sp = sectionMap.get(r.section) ?? { present: 0, absences: 0, lates: 0, licenses: 0, permits: 0, vacations: 0, total: 0, workerIds: new Set() };
    sp.workerIds.add(r.workerId);
    sp.total++;
    if (isPresent) sp.present++;
    if (r.countsAsAbsence || r.status === AttendanceStatus.ABSENT) sp.absences++;
    if (r.status === AttendanceStatus.LATE) sp.lates++;
    if (r.status === AttendanceStatus.LICENSE) sp.licenses++;
    if (r.status === AttendanceStatus.PERMIT) sp.permits++;
    if (r.status === AttendanceStatus.VACATION) sp.vacations++;
    sectionMap.set(r.section, sp);

    const tp = typeMap.get(r.typeCode) ?? { code: r.typeCode, name: r.typeName, shortCode: r.shortCode, color: r.color, count: 0 };
    tp.count++;
    typeMap.set(r.typeCode, tp);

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
    if (r.countsAsAbsence || r.status === AttendanceStatus.ABSENT) wr.absences++;
    if (r.status === AttendanceStatus.LATE) wr.lates++;
    if (r.status === AttendanceStatus.LICENSE) wr.licenses++;
    workerRankMap.set(r.workerId, wr);
  }

  const totalRecords = rows.length;
  const attendanceRate = totalRecords > 0 ? Math.round((totalAttendances / totalRecords) * 100) : 0;
  const absenceRate = totalRecords > 0 ? Math.round((totalAbsences / totalRecords) * 100) : 0;

  const sortedMonths = [...monthMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  let prevRate: number | null = null;
  const monthlyEvolution: MonthlyPoint[] = sortedMonths.map(([month, m]) => {
    const rate = m.total > 0 ? Math.round((m.present / m.total) * 100) : 0;
    const absRate = m.total > 0 ? Math.round((m.absences / m.total) * 100) : 0;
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
      attendanceRate: s.total > 0 ? Math.round((s.present / s.total) * 100) : 0,
      absenceRate: s.total > 0 ? Math.round((s.absences / s.total) * 100) : 0,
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
    totalAttendances,
    totalAbsences,
    attendanceRate,
    absenceRate,
    totalLicenses,
    totalPermits,
    totalVacations,
    totalLates,
    trendVariation,
    rows,
    monthlyEvolution,
    sectionComparison,
    distributionByType,
    topAbsentWorkers,
    topAbsentSections,
  };
};
