import { AttendanceCatalogItem, AttendanceRecord, Worker } from '../../types/domain';
import { classifyAttendanceRecord, OFFICIAL_ATTENDANCE_CODES, OfficialAttendanceCode } from '../../domain/attendanceCatalog';

/** Códigos oficiales de la carta Gantt (catálogo centralizado). */
export type GanttCode = Exclude<OfficialAttendanceCode, 'P'>;
/** Código visual para la carta Gantt (incluye P). */
export type GanttMark = OfficialAttendanceCode;

export interface GanttTypeConfig {
  label: string;
  description: string;
  /** Clases de la celda en la tabla. */
  cell: string;
  /** Clases del indicador en la leyenda. */
  dot: string;
}

export const GANTT_TYPES: Record<GanttMark, GanttTypeConfig> = {
  AS: { label: 'Ausente sin aviso', description: 'Inasistencia sin aviso', cell: 'bg-red-500 text-white', dot: 'bg-red-500' },
  AC: { label: 'Ausente con aviso', description: 'Inasistencia con aviso', cell: 'bg-amber-400 text-amber-950', dot: 'bg-amber-400' },
  LIB: { label: 'Libre', description: 'Descanso programado (no es inasistencia)', cell: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200 border border-teal-300', dot: 'bg-teal-600' },
  LIC: { label: 'Licencia médica', description: 'Ausencia justificada por licencia médica', cell: 'bg-pink-500 text-white', dot: 'bg-pink-500' },
  P: { label: 'Presente', description: 'Asistencia normal', cell: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300', dot: 'bg-emerald-500' },
  PP: { label: 'Presente con retiro/permiso', description: 'Presente con retiro anticipado o salida con permiso', cell: 'bg-teal-500 text-white', dot: 'bg-teal-500' },
  PE: { label: 'Permiso Especial', description: 'Permiso especial (no es inasistencia)', cell: 'bg-purple-500 text-white', dot: 'bg-purple-500' },
  VAC: { label: 'Vacaciones', description: 'Ausencia justificada por vacaciones', cell: 'bg-blue-500 text-white', dot: 'bg-blue-500' },
  AT: { label: 'Atrasado', description: 'Asistencia con incidencia de atraso', cell: 'bg-orange-500 text-white', dot: 'bg-orange-500' },
  PC: { label: 'Pacto Compensatorio', description: 'Acuerdo compensatorio de jornada', cell: 'bg-indigo-500 text-white', dot: 'bg-indigo-500' },
  A: { label: 'Ausente (sin clasificar)', description: 'Ausencia genérica pendiente de clasificación', cell: 'bg-rose-500 text-white', dot: 'bg-rose-500' },
  'C/P': { label: 'Con permiso', description: 'Permiso otorgado (no es inasistencia)', cell: 'bg-fuchsia-500 text-white', dot: 'bg-fuchsia-500' },
  'C/T': { label: 'Cambio de turno', description: 'Cambio de turno autorizado', cell: 'bg-sky-500 text-white', dot: 'bg-sky-500' },
};

export const GANTT_MARK_ORDER: GanttMark[] = [...OFFICIAL_ATTENDANCE_CODES];

/**
 * Traduce un registro de asistencia al código oficial único de la carta Gantt
 * usando la clasificación centralizada (normaliza variantes L/C, L -> LIC y V, VA -> VAC).
 */
export const resolveGanttMark = (record?: AttendanceRecord | null): GanttMark | null => {
  if (!record) return null;
  const cls = classifyAttendanceRecord(record);
  return (OFFICIAL_ATTENDANCE_CODES as readonly string[]).includes(cls.code)
    ? (cls.code as GanttMark)
    : null;
};

export interface SectionGroup {
  section: string;
  workers: Worker[];
}

/** Agrupa trabajadores activos por sección (orden alfabético en español). */
export const groupWorkersBySection = (workers: Worker[], sectionFilter = ''): SectionGroup[] => {
  const map = new Map<string, Worker[]>();
  for (const worker of workers) {
    if (!worker.active) continue;
    if (sectionFilter && worker.section !== sectionFilter) continue;
    const section = worker.section?.trim() || 'Sin sección';
    const list = map.get(section);
    if (list) list.push(worker);
    else map.set(section, [worker]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'es'))
    .map(([section, list]) => ({
      section,
      workers: [...list].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    }));
};

export interface GanttFilterOptions {
  groupBy?: 'section' | 'department';
  sectionFilter?: string;
  departmentFilter?: string;
  search?: string;
  allowedWorkerIds?: Set<string>;
}

const normTxt = (v: string): string =>
  v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Agrupa trabajadores activos por sección o departamento con búsqueda y filtros. */
export const groupWorkersAdvanced = (workers: Worker[], opts: GanttFilterOptions = {}): SectionGroup[] => {
  const { groupBy = 'section', sectionFilter = '', departmentFilter = '', search = '', allowedWorkerIds } = opts;
  const term = normTxt(search);
  const map = new Map<string, Worker[]>();

  for (const worker of workers) {
    if (!worker.active) continue;
    if (sectionFilter && worker.section !== sectionFilter) continue;
    if (departmentFilter && (worker.department || 'Sin departamento') !== departmentFilter) continue;
    if (allowedWorkerIds && !allowedWorkerIds.has(worker.id)) continue;
    if (term) {
      const hit = normTxt(worker.name).includes(term)
        || worker.rut.toLowerCase().includes(term)
        || normTxt(worker.section).includes(term)
        || normTxt(worker.department ?? '').includes(term);
      if (!hit) continue;
    }
    const key = groupBy === 'department'
      ? (worker.department?.trim() || 'Sin departamento')
      : (worker.section?.trim() || 'Sin sección');
    const list = map.get(key);
    if (list) list.push(worker);
    else map.set(key, [worker]);
  }

  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'es'))
    .map(([section, list]) => ({
      section,
      workers: [...list].sort((a, b) => a.name.localeCompare(b.name, 'es')),
    }));
};

export interface GanttCellVisual {
  shortCode: string;
  label: string;
  typeCode: string;
  className?: string;
  customColor?: string;
}

export const resolveGanttCellVisual = (
  record: AttendanceRecord | undefined | null,
  catalogByCode: Map<string, AttendanceCatalogItem>
): GanttCellVisual | null => {
  if (!record) return null;
  const catalogList = Array.from(catalogByCode.values());
  const cls = classifyAttendanceRecord(record, catalogList);
  const officialMark = resolveGanttMark(record);
  const cat = catalogByCode.get(cls.code);

  if (officialMark) {
    const cfg = GANTT_TYPES[officialMark];
    const displayShort = officialMark === 'P' ? '✓' : officialMark;
    return {
      shortCode: displayShort,
      label: cat?.name ?? cfg.label,
      typeCode: cls.code,
      className: cfg.cell,
      customColor: cat?.color && !cfg.cell ? cat.color : undefined,
    };
  }

  return {
    shortCode: cls.shortCode,
    label: cat?.name ?? cls.name,
    typeCode: cls.code,
    customColor: cat?.color ?? cls.color,
  };
};
