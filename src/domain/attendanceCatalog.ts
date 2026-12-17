import { AttendanceCatalogItem, AttendanceRecord, AttendanceStatus } from '../types/domain';
import type { ResolvedWorkerDaySchedule } from '../utils/scheduleEngine';

export const OFFICIAL_ATTENDANCE_CODES = [
  'AS',
  'AC',
  'LIB',
  'LIC',
  'P',
  'PP',
  'PE',
  'VAC',
  'AT',
  'PC',
  'A',
  'C/P',
  'C/T',
] as const;
export type OfficialAttendanceCode = (typeof OFFICIAL_ATTENDANCE_CODES)[number];

export type AttendanceCategory =
  | 'Inasistencia'
  | 'Descanso programado'
  | 'Ausencia justificada'
  | 'Asistencia'
  | 'Asistencia con incidencia'
  | 'Permiso especial'
  | 'Permiso'
  | 'Acuerdo compensatorio';

export type StatisticalTreatment =
  | 'INASISTENCIA_SIN_AVISO'
  | 'INASISTENCIA_CON_AVISO'
  | 'DESCANSO'
  | 'AUSENCIA_JUSTIFICADA_LIC'
  | 'AUSENCIA_JUSTIFICADA_VAC'
  | 'ASISTENCIA_NORMAL'
  | 'ASISTENCIA_INCIDENCIA_PP'
  | 'ASISTENCIA_INCIDENCIA_AT'
  | 'PERMISO_ESPECIAL'
  | 'ACUERDO_COMPENSATORIO'
  | 'AUSENCIA_GENERICA'
  | 'PERMISO_CON_PERMISO'
  | 'CAMBIO_TURNO';

export const PE_INITIAL_REASONS: string[] = [
  'Matrimonio',
  'Fallecimiento de familiar',
  'Nacimiento de hijo o hija',
];

export const HISTORICAL_VARIANTS_INFO: Record<string, string[]> = {
  LIC: ['L', 'L/C', 'L/M', 'LM', 'LICENSE'],
  VAC: ['V', 'VA', 'VACATION'],
  AS: ['I', 'S/A', 'ABSENT'],
  AC: ['C/A', 'C/AVISO', 'ABSENT_JUSTIFIED'],
  P: ['PRESENT', 'OK'],
  PP: ['P/P'],
  PE: ['PA', 'PERMIT'],
  AT: ['A/T', 'LATE'],
  LIB: ['LIBRE', 'DESCANSO'],
  PC: ['PACTO', 'PACTO COMPENSA'],
};

export const OFFICIAL_ATTENDANCE_CATALOG: AttendanceCatalogItem[] = [
  {
    id: 'cat-as',
    code: 'AS',
    name: 'Ausente sin aviso',
    shortCode: 'AS',
    baseStatus: AttendanceStatus.ABSENT,
    category: 'Inasistencia',
    statisticalTreatment: 'INASISTENCIA_SIN_AVISO',
    color: '#ef4444',
    requiresReason: false,
    requiresDocument: false,
    countsAsAbsence: true,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 10,
  },
  {
    id: 'cat-ac',
    code: 'AC',
    name: 'Ausente con aviso',
    shortCode: 'AC',
    baseStatus: AttendanceStatus.ABSENT,
    category: 'Inasistencia',
    statisticalTreatment: 'INASISTENCIA_CON_AVISO',
    color: '#f59e0b',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: true,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 20,
  },
  {
    id: 'cat-lib',
    code: 'LIB',
    name: 'Libre',
    shortCode: 'LIB',
    baseStatus: AttendanceStatus.LIB,
    category: 'Descanso programado',
    statisticalTreatment: 'DESCANSO',
    color: '#0d9488',
    requiresReason: false,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 30,
  },
  {
    id: 'cat-lic',
    code: 'LIC',
    name: 'Licencia médica',
    shortCode: 'LIC',
    baseStatus: AttendanceStatus.LICENSE,
    category: 'Ausencia justificada',
    statisticalTreatment: 'AUSENCIA_JUSTIFICADA_LIC',
    color: '#ec4899',
    requiresReason: false,
    requiresDocument: true,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: true,
    requiresAuthorization: false,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 40,
  },
  {
    id: 'cat-p',
    code: 'P',
    name: 'Presente',
    shortCode: 'P',
    baseStatus: AttendanceStatus.PRESENT,
    category: 'Asistencia',
    statisticalTreatment: 'ASISTENCIA_NORMAL',
    color: '#10b981',
    requiresReason: false,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: true,
    active: true,
    isSystem: true,
    sortOrder: 50,
  },
  {
    id: 'cat-pp',
    code: 'PP',
    name: 'Presente con retiro anticipado o salida con permiso',
    shortCode: 'PP',
    baseStatus: AttendanceStatus.PRESENT,
    category: 'Asistencia con incidencia',
    statisticalTreatment: 'ASISTENCIA_INCIDENCIA_PP',
    color: '#06b6d4',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: true,
    requiresSchedule: true,
    active: true,
    isSystem: true,
    sortOrder: 60,
  },
  {
    id: 'cat-pe',
    code: 'PE',
    name: 'Permiso Especial',
    shortCode: 'PE',
    baseStatus: AttendanceStatus.PERMIT,
    category: 'Permiso especial',
    statisticalTreatment: 'PERMISO_ESPECIAL',
    color: '#8b5cf6',
    requiresReason: true,
    requiresDocument: true,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 70,
  },
  {
    id: 'cat-vac',
    code: 'VAC',
    name: 'Vacaciones',
    shortCode: 'VAC',
    baseStatus: AttendanceStatus.VACATION,
    category: 'Ausencia justificada',
    statisticalTreatment: 'AUSENCIA_JUSTIFICADA_VAC',
    color: '#3b82f6',
    requiresReason: false,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 80,
  },
  {
    id: 'cat-at',
    code: 'AT',
    name: 'Atrasado',
    shortCode: 'AT',
    baseStatus: AttendanceStatus.LATE,
    category: 'Asistencia con incidencia',
    statisticalTreatment: 'ASISTENCIA_INCIDENCIA_AT',
    color: '#f97316',
    requiresReason: false,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: true,
    active: true,
    isSystem: true,
    sortOrder: 90,
  },
  {
    id: 'cat-pc',
    code: 'PC',
    name: 'Pacto Compensatorio',
    shortCode: 'PC',
    baseStatus: AttendanceStatus.PC,
    category: 'Acuerdo compensatorio',
    statisticalTreatment: 'ACUERDO_COMPENSATORIO',
    color: '#6366f1',
    requiresReason: true,
    requiresDocument: true,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: true,
    active: true,
    isSystem: true,
    sortOrder: 100,
  },
  {
    id: 'cat-a',
    code: 'A',
    name: 'Ausente (sin clasificar)',
    shortCode: 'A',
    baseStatus: AttendanceStatus.ABSENT,
    category: 'Inasistencia',
    statisticalTreatment: 'AUSENCIA_GENERICA',
    color: '#e11d48',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: true,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 15,
  },
  {
    id: 'cat-cp',
    code: 'C/P',
    name: 'Con permiso',
    shortCode: 'C/P',
    baseStatus: AttendanceStatus.PERMIT,
    category: 'Permiso',
    statisticalTreatment: 'PERMISO_CON_PERMISO',
    color: '#d946ef',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: true,
    requiresSchedule: false,
    active: true,
    isSystem: true,
    sortOrder: 75,
  },
  {
    id: 'cat-ct',
    code: 'C/T',
    name: 'Cambio de turno',
    shortCode: 'C/T',
    baseStatus: AttendanceStatus.PRESENT,
    category: 'Asistencia con incidencia',
    statisticalTreatment: 'CAMBIO_TURNO',
    color: '#0ea5e9',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: false,
    allowsPeriod: false,
    requiresAuthorization: true,
    requiresSchedule: true,
    active: true,
    isSystem: true,
    sortOrder: 95,
  },
];

const OFFICIAL_BY_CODE = new Map<string, AttendanceCatalogItem>(
  OFFICIAL_ATTENDANCE_CATALOG.map(c => [c.code, c])
);

const VARIANT_TO_OFFICIAL: Record<string, OfficialAttendanceCode> = {
  L: 'LIC',
  'L/C': 'LIC',
  'L/M': 'LIC',
  LM: 'LIC',
  LICENSE: 'LIC',
  LIC: 'LIC',
  V: 'VAC',
  VA: 'VAC',
  VAC: 'VAC',
  VACATION: 'VAC',
  I: 'AS',
  // A es ausencia genérica: nunca se convierte automáticamente en AS ni AC.
  A: 'A',
  'S/A': 'AS',
  'S/AVISO': 'AS',
  ABSENT: 'AS',
  AS: 'AS',
  'C/A': 'AC',
  'C/AVISO': 'AC',
  ABSENT_JUSTIFIED: 'AC',
  AC: 'AC',
  LIB: 'LIB',
  LIBRE: 'LIB',
  DESCANSO: 'LIB',
  P: 'P',
  PRESENT: 'P',
  PRESENTE: 'P',
  PP: 'PP',
  'P/P': 'PP',
  PE: 'PE',
  PERMIT: 'PE',
  PA: 'PE',
  // C/P es la categoría propia "con permiso": no se convierte en PE.
  'C/P': 'C/P',
  AT: 'AT',
  'A/T': 'AT',
  LATE: 'AT',
  PC: 'PC',
  PACTO: 'PC',
  // C/T es la categoría propia "cambio de turno": no se convierte en P.
  'C/T': 'C/T',
};

export const normalizeOfficialCode = (
  raw?: string | null
): { officialCode: OfficialAttendanceCode; originalCode: string; normalizedFromVariant: boolean; entry: AttendanceCatalogItem } | null => {
  const cleaned = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;
  const officialCode = VARIANT_TO_OFFICIAL[cleaned];
  if (!officialCode) return null;
  const entry = OFFICIAL_BY_CODE.get(officialCode)!;
  return {
    officialCode,
    originalCode: String(raw ?? '').trim(),
    normalizedFromVariant: cleaned !== officialCode,
    entry,
  };
};

export const fallbackOfficialCode = (status: AttendanceStatus, hasComment = false): OfficialAttendanceCode => {
  switch (status) {
    case AttendanceStatus.PRESENT:
      return hasComment ? 'PP' : 'P';
    case AttendanceStatus.ABSENT:
      return hasComment ? 'AC' : 'AS';
    case AttendanceStatus.LATE:
      return 'AT';
    case AttendanceStatus.LICENSE:
      return 'LIC';
    case AttendanceStatus.VACATION:
      return 'VAC';
    case AttendanceStatus.PERMIT:
      return 'PE';
    case AttendanceStatus.LIB:
      return 'LIB';
    case AttendanceStatus.PC:
      return 'PC';
  }
};

export interface ClassifiedAttendance {
  code: string;
  name: string;
  shortCode: string;
  baseStatus: AttendanceStatus;
  category: string;
  statisticalTreatment: string;
  color: string;
  countsAsAbsence: boolean;
  isUnjustifiedAbsence: boolean;
  isJustifiedAbsence: boolean;
  isRest: boolean;
  isSpecialPermit: boolean;
  isCompensatoryAgreement: boolean;
  isAttendance: boolean;
  isIncidentAttendance: boolean;
}

/** Función central única de clasificación usada por Gantt, Calendario, Informes, KPI, Importador y Exportaciones. */
export const classifyAttendanceRecord = (
  record: Pick<AttendanceRecord, 'status' | 'typeCode' | 'comment'>,
  catalog: AttendanceCatalogItem[] = OFFICIAL_ATTENDANCE_CATALOG
): ClassifiedAttendance => {
  const catalogByCode = new Map(catalog.map(c => [c.code.toUpperCase(), c]));
  const rawType = record.typeCode?.trim().toUpperCase();
  const normalized = rawType ? normalizeOfficialCode(rawType) : null;
  const code = normalized
    ? normalized.officialCode
    : (rawType && catalogByCode.has(rawType)
        ? rawType
        : fallbackOfficialCode(record.status, Boolean(record.comment?.trim())));

  const entry = catalogByCode.get(code) ?? OFFICIAL_BY_CODE.get(code);
  const category = entry?.category ?? 'Asistencia';
  const treatment = entry?.statisticalTreatment ?? 'ASISTENCIA_NORMAL';
  const baseStatus = entry?.baseStatus ?? record.status;

  const isRest = code === 'LIB' || baseStatus === AttendanceStatus.LIB || treatment === 'DESCANSO';
  const isSpecialPermit = code === 'PE' || treatment === 'PERMISO_ESPECIAL' || treatment === 'PERMISO_CON_PERMISO';
  const isCompensatoryAgreement = code === 'PC' || baseStatus === AttendanceStatus.PC || treatment === 'ACUERDO_COMPENSATORIO';
  const isUnjustifiedAbsence = code === 'AS';
  const isJustifiedAbsence = code === 'LIC' || code === 'VAC';
  const isIncidentAttendance = code === 'PP' || code === 'AT';
  const isAttendance = code === 'P' || isIncidentAttendance || baseStatus === AttendanceStatus.PRESENT || baseStatus === AttendanceStatus.LATE;
  const countsAsAbsence = !isRest && !isSpecialPermit && !isCompensatoryAgreement && !isJustifiedAbsence && (
    code === 'AS' || code === 'AC' || Boolean(entry?.countsAsAbsence) || baseStatus === AttendanceStatus.ABSENT
  );

  return {
    code,
    name: entry?.name ?? code,
    shortCode: entry?.shortCode ?? code,
    baseStatus,
    category,
    statisticalTreatment: treatment,
    color: entry?.color ?? '#64748b',
    countsAsAbsence,
    isUnjustifiedAbsence,
    isJustifiedAbsence,
    isRest,
    isSpecialPermit,
    isCompensatoryAgreement,
    isAttendance,
    isIncidentAttendance,
  };
};

/** Devuelve únicamente los códigos activos permitidos para nuevos registros (nunca variantes históricas). */
export const getSelectableCatalogItems = (catalog: AttendanceCatalogItem[]): AttendanceCatalogItem[] => {
  const list = catalog.length > 0 ? catalog : OFFICIAL_ATTENDANCE_CATALOG;
  return list
    .filter(c => c.active && !c.isHistorical)
    .sort((a, b) => a.sortOrder - b.sortOrder);
};

export const validateCodeWithSchedule = (
  code: string,
  daySchedule?: ResolvedWorkerDaySchedule | null
): { warnings: string[]; requiresExceptionAuth: boolean } => {
  const warnings: string[] = [];
  let requiresExceptionAuth = false;
  if (!daySchedule) return { warnings, requiresExceptionAuth };

  const norm = normalizeOfficialCode(code)?.officialCode ?? code.toUpperCase();
  if ((norm === 'AS' || norm === 'AC' || norm === 'A') && daySchedule.isRestDay) {
    warnings.push(
      `Advertencia: se intenta registrar inasistencia (${norm}) en un día libre o descanso (${daySchedule.sourceLabel}). Requiere autorización/excepción explícita.`
    );
    requiresExceptionAuth = true;
  }
  if ((norm === 'P' || norm === 'PP' || norm === 'AT') && daySchedule.holiday) {
    warnings.push(
      daySchedule.holiday.irrenunciable
        ? `Atención legal: "${daySchedule.holiday.name}" es feriado irrenunciable (Ley N° 19.973).`
        : `Feriado oficial: "${daySchedule.holiday.name}" (${daySchedule.holiday.territorialScope}).`
    );
  }
  if (norm === 'PC') {
    warnings.push('Pacto Compensatorio (PC): no se convierte automáticamente en día libre ni ausencia; valida fecha de compensación y acuerdo.');
  }
  return { warnings, requiresExceptionAuth };
};
