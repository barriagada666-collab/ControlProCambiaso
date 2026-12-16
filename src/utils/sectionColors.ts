import type { SectionItem } from '../types/domain';

export const SECTION_COLOR_PALETTE = [
  '#0284c7',
  '#7c3aed',
  '#0891b2',
  '#0d9488',
  '#4338ca',
  '#475569',
  '#1d4ed8',
  '#6d28d9',
  '#0f766e',
  '#0369a1',
  '#3730a3',
  '#4c1d95',
] as const;

export const DEFAULT_SECTION_COLORS: Record<string, string> = {
  'extrusión': '#0284c7',
  'extrusion': '#0284c7',
  'sellado': '#7c3aed',
  'alusa': '#0891b2',
  'recuperado': '#0d9488',
  'mantenimiento': '#475569',
  'bodega': '#4338ca',
};

const normalizeSectionKey = (name?: string): string =>
  (name ?? '').trim().toLowerCase();

/** Devuelve el color HEX único asignado a una sección, distinto a los estados de asistencia. */
export const getSectionColor = (
  sectionName?: string,
  sectionItems?: Pick<SectionItem, 'name' | 'color'>[]
): string => {
  const key = normalizeSectionKey(sectionName);
  if (!key) return '#64748b';

  const matched = sectionItems?.find(item => item.name.trim().toLowerCase() === key);
  if (matched?.color && /^#[0-9a-fA-F]{6}$/.test(matched.color)) {
    return matched.color;
  }

  if (DEFAULT_SECTION_COLORS[key]) {
    return DEFAULT_SECTION_COLORS[key];
  }

  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
  }
  return SECTION_COLOR_PALETTE[Math.abs(hash) % SECTION_COLOR_PALETTE.length] ?? '#0284c7';
};

/** Calcula estilos sutiles pero nítidos para badges/pills de sección (claro y oscuro). */
export const getSectionBadgeStyle = (hex: string): {
  backgroundColor: string;
  borderColor: string;
  color: string;
} => {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#0284c7';
  return {
    backgroundColor: `${clean}1a`,
    borderColor: `${clean}55`,
    color: clean,
  };
};
