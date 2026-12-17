import type { ChileanHolidayItem, ChileanHolidayType } from '../types/domain';

const OFFICIAL_SOURCE = 'Ley N° 19.973 / BCN Chile Oficial';
const holidayCache = new Map<number, Set<string>>();
const holidayDetailCache = new Map<number, ChileanHolidayItem[]>();

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toDateKey = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

/** Domingo de Resurrección (Pascua) con algoritmo de Meeus/Jones/Butcher. */
const getEasterSunday = (year: number): Date => {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
};

const applyLaw19668Shift = (base: Date): { date: Date; shifted: boolean } => {
  const dow = base.getDay();
  if (dow === 2 || dow === 3 || dow === 4) {
    const shifted = new Date(base);
    shifted.setDate(base.getDate() - (dow - 1));
    return { date: shifted, shifted: true };
  }
  if (dow === 5) {
    const shifted = new Date(base);
    shifted.setDate(base.getDate() + 3);
    return { date: shifted, shifted: true };
  }
  return { date: base, shifted: false };
};

const applyLaw20299Shift = (year: number): { date: Date; shifted: boolean } => {
  const base = new Date(year, 9, 31);
  const dow = base.getDay();
  if (dow === 2) {
    const shifted = new Date(base);
    shifted.setDate(base.getDate() - 4);
    return { date: shifted, shifted: true };
  }
  if (dow === 3) {
    const shifted = new Date(base);
    shifted.setDate(base.getDate() + 2);
    return { date: shifted, shifted: true };
  }
  return { date: base, shifted: false };
};

const computeWinterSolsticeJuneDay = (year: number): number => {
  const y = (year - 2000) / 1000;
  const jde0 = 2451716.56767 + 365241.62603 * y + 0.00325 * y * y;
  const jdChile = jde0 - 4 / 24 + 0.5;
  const z = Math.floor(jdChile);
  const alpha = Math.floor((z - 1867216.25) / 36524.25);
  const a = z + 1 + alpha - Math.floor(alpha / 4);
  const b = a + 1524;
  const c = Math.floor((b - 122.1) / 365.25);
  const d = Math.floor(365.25 * c);
  const e = Math.floor((b - d) / 30.6001);
  const day = b - d - Math.floor(30.6001 * e);
  return day >= 20 && day <= 22 ? day : 21;
};

export const computeOfficialChileanHolidayDetails = (year: number): ChileanHolidayItem[] => {
  if (!Number.isInteger(year) || year < 1900 || year > 2050) return [];
  const items: ChileanHolidayItem[] = [];
  const nowIso = new Date().toISOString();

  const push = (
    date: Date,
    name: string,
    holidayType: ChileanHolidayType,
    territorialScope = 'Nacional',
    irrenunciable = false,
    movable = false
  ) => {
    const dateKey = toDateKey(date);
    items.push({
      id: `cl-${dateKey}-${holidayType}`,
      dateKey,
      year,
      name,
      holidayType,
      territorialScope,
      irrenunciable,
      movable,
      source: OFFICIAL_SOURCE,
      sourceUpdatedAt: nowIso,
    });
  };

  push(new Date(year, 0, 1), 'Año Nuevo', 'IRRENUNCIABLE', 'Nacional', true, false);

  const easter = getEasterSunday(year);
  const goodFriday = new Date(easter);
  goodFriday.setDate(easter.getDate() - 2);
  const holySaturday = new Date(easter);
  holySaturday.setDate(easter.getDate() - 1);
  push(goodFriday, 'Viernes Santo', 'NACIONAL', 'Nacional', false, true);
  push(holySaturday, 'Sábado Santo', 'NACIONAL', 'Nacional', false, true);

  push(new Date(year, 4, 1), 'Día Nacional del Trabajo', 'IRRENUNCIABLE', 'Nacional', true, false);
  push(new Date(year, 4, 21), 'Día de las Glorias Navales', 'NACIONAL', 'Nacional', false, false);
  push(new Date(year, 5, 7), 'Asalto y Toma del Morro de Arica', 'REGIONAL', 'Región de Arica y Parinacota', false, false);

  if (year >= 2021) {
    push(new Date(year, 5, computeWinterSolsticeJuneDay(year)), 'Día Nacional de los Pueblos Indígenas', 'NACIONAL', 'Nacional', false, true);
  }

  const sanPedro = applyLaw19668Shift(new Date(year, 5, 29));
  push(sanPedro.date, 'San Pedro y San Pablo', 'TRASLADABLE', 'Nacional', false, true);

  push(new Date(year, 6, 16), 'Día de la Virgen del Carmen', 'NACIONAL', 'Nacional', false, false);
  push(new Date(year, 7, 15), 'Asunción de la Virgen', 'NACIONAL', 'Nacional', false, false);
  push(new Date(year, 7, 20), 'Nacimiento del Prócer Bernardo O’Higgins', 'COMUNAL', 'Comunas de Chillán y Chillán Viejo', false, false);

  const day18 = new Date(year, 8, 18).getDay();
  if (day18 === 2) push(new Date(year, 8, 17), 'Feriado Adicional Fiestas Patrias (Ley 20.215)', 'ESPECIAL', 'Nacional', false, true);
  push(new Date(year, 8, 18), 'Independencia Nacional', 'IRRENUNCIABLE', 'Nacional', true, false);
  push(new Date(year, 8, 19), 'Día de las Glorias del Ejército', 'IRRENUNCIABLE', 'Nacional', true, false);
  if (day18 === 3) push(new Date(year, 8, 20), 'Feriado Adicional Fiestas Patrias (Ley 20.215)', 'ESPECIAL', 'Nacional', false, true);

  const encuentro = applyLaw19668Shift(new Date(year, 9, 12));
  push(encuentro.date, 'Encuentro de Dos Mundos', 'TRASLADABLE', 'Nacional', false, true);

  const evangelicas = applyLaw20299Shift(year);
  push(
    evangelicas.date,
    'Día Nacional de las Iglesias Evangélicas y Protestantes',
    evangelicas.shifted ? 'TRASLADABLE' : 'NACIONAL',
    'Nacional',
    false,
    evangelicas.shifted
  );

  push(new Date(year, 10, 1), 'Día de Todos los Santos', 'NACIONAL', 'Nacional', false, false);
  push(new Date(year, 11, 8), 'Inmaculada Concepción', 'NACIONAL', 'Nacional', false, false);
  push(new Date(year, 11, 25), 'Navidad', 'IRRENUNCIABLE', 'Nacional', true, false);

  return items.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
};

export const getChileanHolidays = (year: number): string[] => {
  if (!Number.isInteger(year) || year < 1900 || year > 2050) return [];
  let set = holidayCache.get(year);
  if (!set) {
    const details = computeOfficialChileanHolidayDetails(year);
    holidayDetailCache.set(year, details);
    set = new Set(
      details
        .filter(h => h.holidayType !== 'REGIONAL' && h.holidayType !== 'COMUNAL')
        .map(h => h.dateKey)
    );
    holidayCache.set(year, set);
  }
  return [...set];
};

export const isDateHoliday = (dateKey: string): boolean => {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(dateKey);
  if (!match) return false;
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 1900 || year > 2050) return false;
  getChileanHolidays(year);
  return holidayCache.get(year)?.has(dateKey) ?? false;
};

export const getOfficialHolidayInfo = (
  dateKey: string,
  persistedHolidays?: ChileanHolidayItem[],
  includeTerritorial = false
): ChileanHolidayItem | null => {
  const filterScope = (item: ChileanHolidayItem) =>
    includeTerritorial || (item.holidayType !== 'REGIONAL' && item.holidayType !== 'COMUNAL');

  const fromDb = persistedHolidays?.find(h => h.dateKey === dateKey && filterScope(h));
  if (fromDb) return fromDb;

  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(dateKey);
  if (!match) return null;
  const year = Number(match[1]);
  getChileanHolidays(year);
  const list = holidayDetailCache.get(year) ?? [];
  return list.find(h => h.dateKey === dateKey && filterScope(h)) ?? null;
};
