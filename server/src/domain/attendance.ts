/** Estados base de asistencia (incluye LIB y PC para no mezclarlos con P ni AS/AC). */
export const ATTENDANCE_STATUSES = [
  'PRESENT',
  'ABSENT',
  'LATE',
  'LICENSE',
  'VACATION',
  'PERMIT',
  'LIB',
  'PC',
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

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

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Presente',
  ABSENT: 'Inasistencia',
  LATE: 'Atrasado',
  LICENSE: 'Licencia médica',
  VACATION: 'Vacaciones',
  PERMIT: 'Permiso',
  LIB: 'Libre',
  PC: 'Pacto Compensatorio',
};

export interface AttendanceTypeSeed {
  code: string;
  name: string;
  shortCode: string;
  baseStatus: AttendanceStatus;
  category: AttendanceCategory;
  statisticalTreatment: StatisticalTreatment;
  color: string;
  requiresReason: boolean;
  requiresDocument: boolean;
  countsAsAbsence: boolean;
  isHistorical: boolean;
  allowsPeriod: boolean;
  requiresAuthorization: boolean;
  requiresSchedule: boolean;
  metadataConfig: string;
  active: boolean;
  isSystem: boolean;
  sortOrder: number;
}

export const PE_INITIAL_REASONS: string[] = [
  'Matrimonio',
  'Fallecimiento de familiar',
  'Nacimiento de hijo o hija',
];

/** Catálogo oficial único centralizado de asistencia e inasistencia. */
export const OFFICIAL_ATTENDANCE_CATALOG: AttendanceTypeSeed[] = [
  {
    code: 'AS',
    name: 'Ausente sin aviso',
    shortCode: 'AS',
    baseStatus: 'ABSENT',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['I', 'S/A', 'S/AVISO', 'ABSENT'] }),
    active: true,
    isSystem: true,
    sortOrder: 10,
  },
  {
    code: 'AC',
    name: 'Ausente con aviso',
    shortCode: 'AC',
    baseStatus: 'ABSENT',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['C/A', 'C/AVISO', 'ABSENT_JUSTIFIED'] }),
    active: true,
    isSystem: true,
    sortOrder: 20,
  },
  {
    code: 'LIB',
    name: 'Libre',
    shortCode: 'LIB',
    baseStatus: 'LIB',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['LIBRE', 'DESCANSO'] }),
    active: true,
    isSystem: true,
    sortOrder: 30,
  },
  {
    code: 'LIC',
    name: 'Licencia médica',
    shortCode: 'LIC',
    baseStatus: 'LICENSE',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['L', 'L/C', 'L/M', 'LM', 'LICENSE'], confidentialMedical: true }),
    active: true,
    isSystem: true,
    sortOrder: 40,
  },
  {
    code: 'P',
    name: 'Presente',
    shortCode: 'P',
    baseStatus: 'PRESENT',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['PRESENT', 'OK'] }),
    active: true,
    isSystem: true,
    sortOrder: 50,
  },
  {
    code: 'PP',
    name: 'Presente con retiro anticipado o salida con permiso',
    shortCode: 'PP',
    baseStatus: 'PRESENT',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['P/P'] }),
    active: true,
    isSystem: true,
    sortOrder: 60,
  },
  {
    code: 'PE',
    name: 'Permiso Especial',
    shortCode: 'PE',
    baseStatus: 'PERMIT',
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
    metadataConfig: JSON.stringify({
      initialReasons: PE_INITIAL_REASONS,
      historicalVariants: ['PERMIT', 'PA'],
    }),
    active: true,
    isSystem: true,
    sortOrder: 70,
  },
  {
    code: 'VAC',
    name: 'Vacaciones',
    shortCode: 'VAC',
    baseStatus: 'VACATION',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['V', 'VA', 'VACATION'] }),
    active: true,
    isSystem: true,
    sortOrder: 80,
  },
  {
    code: 'AT',
    name: 'Atrasado',
    shortCode: 'AT',
    baseStatus: 'LATE',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['A/T', 'LATE'] }),
    active: true,
    isSystem: true,
    sortOrder: 90,
  },
  {
    code: 'PC',
    name: 'Pacto Compensatorio',
    shortCode: 'PC',
    baseStatus: 'PC',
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
    metadataConfig: JSON.stringify({ historicalVariants: ['PACTO', 'PACTO COMPENSA'] }),
    active: true,
    isSystem: true,
    sortOrder: 100,
  },
  {
    code: 'A',
    name: 'Ausente (sin clasificar)',
    shortCode: 'A',
    baseStatus: 'ABSENT',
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
    metadataConfig: JSON.stringify({ pendingClassification: true }),
    active: true,
    isSystem: true,
    sortOrder: 15,
  },
  {
    code: 'C/P',
    name: 'Con permiso',
    shortCode: 'C/P',
    baseStatus: 'PERMIT',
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
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 75,
  },
  {
    code: 'C/T',
    name: 'Cambio de turno',
    shortCode: 'C/T',
    baseStatus: 'PRESENT',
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
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 95,
  },
];

/** Entradas legadas mantenidas como variantes históricas para integridad referencial en migraciones previas. */
export const HISTORICAL_COMPAT_TYPES: AttendanceTypeSeed[] = [
  { ...OFFICIAL_ATTENDANCE_CATALOG[4], code: 'PRESENT', name: 'Presente (Histórico PRESENT)', isHistorical: true, active: true, sortOrder: 901 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[0], code: 'ABSENT', name: 'Ausente sin aviso (Histórico ABSENT)', isHistorical: true, active: true, sortOrder: 902 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[1], code: 'ABSENT_JUSTIFIED', name: 'Ausente con aviso (Histórico ABSENT_JUSTIFIED)', isHistorical: true, active: true, sortOrder: 903 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[3], code: 'LICENSE', name: 'Licencia médica (Histórico LICENSE)', isHistorical: true, active: true, sortOrder: 904 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[7], code: 'VACATION', name: 'Vacaciones (Histórico VACATION)', isHistorical: true, active: true, sortOrder: 905 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[8], code: 'LATE', name: 'Atrasado (Histórico LATE)', isHistorical: true, active: true, sortOrder: 906 },
  { ...OFFICIAL_ATTENDANCE_CATALOG[6], code: 'PERMIT', name: 'Permiso (Histórico PERMIT)', isHistorical: true, active: true, sortOrder: 907 },
  {
    code: 'UNPAID_PERMIT',
    name: 'Permiso sin goce de sueldo',
    shortCode: 'PSG',
    baseStatus: 'PERMIT',
    category: 'Permiso especial',
    statisticalTreatment: 'PERMISO_ESPECIAL',
    color: '#6366f1',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: true,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: false,
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 908,
  },
  {
    code: 'COMMISSION',
    name: 'Comisión de servicio',
    shortCode: 'CS',
    baseStatus: 'PRESENT',
    category: 'Asistencia con incidencia',
    statisticalTreatment: 'ASISTENCIA_INCIDENCIA_PP',
    color: '#0ea5e9',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: true,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: true,
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 909,
  },
  {
    code: 'TRAINING',
    name: 'Capacitación',
    shortCode: 'CAP',
    baseStatus: 'PRESENT',
    category: 'Asistencia',
    statisticalTreatment: 'ASISTENCIA_NORMAL',
    color: '#14b8a6',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: true,
    allowsPeriod: true,
    requiresAuthorization: false,
    requiresSchedule: true,
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 910,
  },
  {
    code: 'SUSPENSION',
    name: 'Suspensión',
    shortCode: 'SUS',
    baseStatus: 'ABSENT',
    category: 'Inasistencia',
    statisticalTreatment: 'INASISTENCIA_SIN_AVISO',
    color: '#b91c1c',
    requiresReason: true,
    requiresDocument: true,
    countsAsAbsence: true,
    isHistorical: true,
    allowsPeriod: true,
    requiresAuthorization: true,
    requiresSchedule: false,
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 911,
  },
  {
    code: 'OTHER',
    name: 'Otro',
    shortCode: 'OT',
    baseStatus: 'PERMIT',
    category: 'Permiso especial',
    statisticalTreatment: 'PERMISO_ESPECIAL',
    color: '#64748b',
    requiresReason: true,
    requiresDocument: false,
    countsAsAbsence: false,
    isHistorical: true,
    allowsPeriod: false,
    requiresAuthorization: false,
    requiresSchedule: false,
    metadataConfig: '{}',
    active: true,
    isSystem: true,
    sortOrder: 912,
  },
];

export const DEFAULT_ATTENDANCE_TYPES: AttendanceTypeSeed[] = [
  ...OFFICIAL_ATTENDANCE_CATALOG,
  ...HISTORICAL_COMPAT_TYPES,
];

const OFFICIAL_MAP = new Map<string, AttendanceTypeSeed>(
  OFFICIAL_ATTENDANCE_CATALOG.map(c => [c.code, c])
);

const HISTORICAL_VARIANT_TO_OFFICIAL: Record<string, OfficialAttendanceCode> = {
  // Variantes históricas obligatorias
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
  // Variantes hacia códigos oficiales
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
  // C/T es la categoría propia "cambio de turno": no se convierte en P.
  'C/T': 'C/T',
  AT: 'AT',
  'A/T': 'AT',
  LATE: 'AT',
  PC: 'PC',
  PACTO: 'PC',
};

export interface NormalizedCodeResult {
  officialCode: OfficialAttendanceCode;
  originalCode: string;
  normalizedFromVariant: boolean;
  entry: AttendanceTypeSeed;
}

/** Normalizador oficial central: L/C y L -> LIC, V y VA -> VAC, y alias heredados -> códigos oficiales. */
export const normalizeOfficialCode = (rawCode?: string | null): NormalizedCodeResult | null => {
  const cleaned = String(rawCode ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return null;
  const officialCode = HISTORICAL_VARIANT_TO_OFFICIAL[cleaned];
  if (!officialCode) return null;
  const entry = OFFICIAL_MAP.get(officialCode)!;
  return {
    officialCode,
    originalCode: String(rawCode ?? '').trim(),
    normalizedFromVariant: cleaned !== officialCode,
    entry,
  };
};

export const fallbackCodeFromStatus = (status: AttendanceStatus, hasComment = false): OfficialAttendanceCode => {
  switch (status) {
    case 'PRESENT':
      return hasComment ? 'PP' : 'P';
    case 'ABSENT':
      return hasComment ? 'AC' : 'AS';
    case 'LATE':
      return 'AT';
    case 'LICENSE':
      return 'LIC';
    case 'VACATION':
      return 'VAC';
    case 'PERMIT':
      return 'PE';
    case 'LIB':
      return 'LIB';
    case 'PC':
      return 'PC';
  }
};

export const defaultCategoryForStatus = (status: AttendanceStatus): { category: AttendanceCategory; treatment: StatisticalTreatment } => {
  switch (status) {
    case 'PRESENT':
      return { category: 'Asistencia', treatment: 'ASISTENCIA_NORMAL' };
    case 'ABSENT':
      return { category: 'Inasistencia', treatment: 'INASISTENCIA_SIN_AVISO' };
    case 'LATE':
      return { category: 'Asistencia con incidencia', treatment: 'ASISTENCIA_INCIDENCIA_AT' };
    case 'LICENSE':
      return { category: 'Ausencia justificada', treatment: 'AUSENCIA_JUSTIFICADA_LIC' };
    case 'VACATION':
      return { category: 'Ausencia justificada', treatment: 'AUSENCIA_JUSTIFICADA_VAC' };
    case 'PERMIT':
      return { category: 'Permiso especial', treatment: 'PERMISO_ESPECIAL' };
    case 'LIB':
      return { category: 'Descanso programado', treatment: 'DESCANSO' };
    case 'PC':
      return { category: 'Acuerdo compensatorio', treatment: 'ACUERDO_COMPENSATORIO' };
  }
};
