import { AttendanceCatalogItem, AttendanceRecord, AttendanceStatus, Worker } from '../../types/domain';

/** Códigos de la carta Gantt. */
export type GanttCode = 'AS' | 'AC' | 'V' | 'PP' | 'AT' | 'PE' | 'L';
/** Código especial para un día presente sin novedades. */
export type GanttMark = GanttCode | 'P';

export interface GanttTypeConfig {
  label: string;
  description: string;
  /** Clases de la celda en la tabla. */
  cell: string;
  /** Clases del indicador en la leyenda. */
  dot: string;
}

export const GANTT_TYPES: Record<GanttMark, GanttTypeConfig> = {
  AS: { label: 'Ausencia sin aviso', description: 'Ausente sin justificar', cell: 'bg-red-500 text-white', dot: 'bg-red-500' },
  AC: { label: 'Ausencia con aviso', description: 'Ausente con observación o justificación', cell: 'bg-amber-400 text-amber-950', dot: 'bg-amber-400' },
  V: { label: 'Vacaciones', description: 'Vacaciones', cell: 'bg-blue-500 text-white', dot: 'bg-blue-500' },
  PP: { label: 'Presente con permiso', description: 'Presente con observación o permiso', cell: 'bg-teal-500 text-white', dot: 'bg-teal-500' },
  AT: { label: 'Atrasado', description: 'Atraso', cell: 'bg-orange-500 text-white', dot: 'bg-orange-500' },
  PE: { label: 'Permiso especial', description: 'Permiso especial', cell: 'bg-purple-500 text-white', dot: 'bg-purple-500' },
  L: { label: 'Licencia', description: 'Licencia médica', cell: 'bg-pink-500 text-white', dot: 'bg-pink-500' },
  P: { label: 'Presente', description: 'Presente sin novedades', cell: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300', dot: 'bg-emerald-500' },
};

export const GANTT_MARK_ORDER: GanttMark[] = ['AS', 'AC', 'V', 'PP', 'AT', 'PE', 'L', 'P'];

/**
 * Traduce un registro de asistencia al código de la carta Gantt.
 * - Ausente sin comentario → AS; con comentario → AC.
 * - Licencia → L, vacaciones → V, permiso → PE, atraso → AT.
 * - Presente con comentario → PP; sin comentario → P.
 */
export const resolveGanttMark = (record?: AttendanceRecord | null): GanttMark | null => {
  if (!record) return null;
  const hasComment = Boolean(record.comment?.trim());
  switch (record.status) {
    case AttendanceStatus.ABSENT:
      return hasComment ? 'AC' : 'AS';
    case AttendanceStatus.LICENSE:
      return 'L';
    case AttendanceStatus.VACATION:
      return 'V';
    case AttendanceStatus.PERMIT:
      return 'PE';
    case AttendanceStatus.LATE:
      return 'AT';
    case AttendanceStatus.PRESENT:
      return hasComment ? 'PP' : 'P';
    default:
      return null;
  }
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
  const legacyMark = resolveGanttMark(record);
  const resolvedCode = record.typeCode
    ?? (record.status === AttendanceStatus.ABSENT && record.comment?.trim() ? 'ABSENT_JUSTIFIED' : record.status);
  const cat = catalogByCode.get(resolvedCode);

  if (cat && !['PRESENT', 'ABSENT', 'ABSENT_JUSTIFIED', 'LATE', 'VACATION', 'LICENSE', 'PERMIT'].includes(cat.code)) {
    return {
      shortCode: cat.shortCode,
      label: cat.name,
      typeCode: cat.code,
      customColor: cat.color,
    };
  }

  if (legacyMark) {
    const cfg = GANTT_TYPES[legacyMark];
    return {
      shortCode: legacyMark === 'P' ? '✓' : legacyMark,
      label: cat?.name ?? cfg.label,
      typeCode: cat?.code ?? resolvedCode,
      className: cfg.cell,
    };
  }

  if (cat) {
    return {
      shortCode: cat.shortCode,
      label: cat.name,
      typeCode: cat.code,
      customColor: cat.color,
    };
  }

  return null;
};
