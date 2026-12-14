import { AttendanceRecord, AttendanceStatus, Worker } from '../../types/domain';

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
