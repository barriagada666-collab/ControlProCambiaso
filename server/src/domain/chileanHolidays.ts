export type ChileanHolidayType =
  | 'NACIONAL'
  | 'IRRENUNCIABLE'
  | 'REGIONAL'
  | 'COMUNAL'
  | 'TRASLADABLE'
  | 'ESPECIAL';

export interface OfficialChileanHolidaySpec {
  dateKey: string;
  year: number;
  name: string;
  holidayType: ChileanHolidayType;
  territorialScope: string;
  irrenunciable: boolean;
  movable: boolean;
  source: string;
}

const OFFICIAL_SOURCE = 'Ley N° 19.973 / BCN Chile Oficial';

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toKey = (date: Date): string =>
  `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;

const utcDate = (year: number, month: number, day: number): Date =>
  new Date(Date.UTC(year, month - 1, day));

/** Domingo de Resurrección mediante algoritmo astronómico de Meeus/Jones/Butcher. */
const getEasterSundayUtc = (year: number): Date => {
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
  return utcDate(year, month, day);
};

/**
 * Ley N° 19.668: San Pedro y San Pablo (29-jun) y Encuentro de Dos Mundos (12-oct):
 * - Martes (2), miércoles (3) o jueves (4) -> lunes de esa misma semana.
 * - Viernes (5) -> lunes de la semana siguiente.
 */
const applyLaw19668Shift = (base: Date): { date: Date; shifted: boolean } => {
  const dow = base.getUTCDay(); // 0=Dom..6=Sab
  if (dow === 2 || dow === 3 || dow === 4) {
    const shifted = new Date(base);
    shifted.setUTCDate(base.getUTCDate() - (dow - 1));
    return { date: shifted, shifted: true };
  }
  if (dow === 5) {
    const shifted = new Date(base);
    shifted.setUTCDate(base.getUTCDate() + 3);
    return { date: shifted, shifted: true };
  }
  return { date: base, shifted: false };
};

/**
 * Ley N° 20.299: Día Nacional de las Iglesias Evangélicas (31-oct):
 * - Si cae martes (2) -> viernes anterior (-4 días).
 * - Si cae miércoles (3) -> viernes de esa semana (+2 días).
 */
const applyLaw20299Shift = (year: number): { date: Date; shifted: boolean } => {
  const base = utcDate(year, 10, 31);
  const dow = base.getUTCDay();
  if (dow === 2) {
    const shifted = new Date(base);
    shifted.setUTCDate(base.getUTCDate() - 4);
    return { date: shifted, shifted: true };
  }
  if (dow === 3) {
    const shifted = new Date(base);
    shifted.setUTCDate(base.getUTCDate() + 2);
    return { date: shifted, shifted: true };
  }
  return { date: base, shifted: false };
};

/** Calcula el día del Solsticio de Invierno Austral (Ley 21.357, 20 o 21 de junio en Chile UTC-4). */
const computeWinterSolsticeJuneDay = (year: number): number => {
  const y = (year - 2000) / 1000;
  const jde0 = 2451716.56767 + 365241.62603 * y + 0.00325 * y * y;
  // Convertir JD UTC a hora oficial aproximada de Chile (UTC-4)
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

/**
 * Genera el catálogo oficial de feriados chilenos para un año (1900..2050),
 * diferenciando nacionales, irrenunciables (Ley 19.973), trasladables (Ley 19.668 / 20.299),
 * regionales, comunales y especiales legales (Ley 20.215).
 */
export const generateOfficialChileanHolidays = (year: number): OfficialChileanHolidaySpec[] => {
  if (!Number.isInteger(year) || year < 1900 || year > 2050) return [];
  const items: OfficialChileanHolidaySpec[] = [];

  const push = (
    date: Date,
    name: string,
    holidayType: ChileanHolidayType,
    territorialScope = 'Nacional',
    irrenunciable = false,
    movable = false
  ) => {
    items.push({
      dateKey: toKey(date),
      year,
      name,
      holidayType,
      territorialScope,
      irrenunciable,
      movable,
      source: OFFICIAL_SOURCE,
    });
  };

  push(utcDate(year, 1, 1), 'Año Nuevo', 'IRRENUNCIABLE', 'Nacional', true, false);

  const easter = getEasterSundayUtc(year);
  const goodFriday = new Date(easter);
  goodFriday.setUTCDate(easter.getUTCDate() - 2);
  const holySaturday = new Date(easter);
  holySaturday.setUTCDate(easter.getUTCDate() - 1);
  push(goodFriday, 'Viernes Santo', 'NACIONAL', 'Nacional', false, true);
  push(holySaturday, 'Sábado Santo', 'NACIONAL', 'Nacional', false, true);

  push(utcDate(year, 5, 1), 'Día Nacional del Trabajo', 'IRRENUNCIABLE', 'Nacional', true, false);
  push(utcDate(year, 5, 21), 'Día de las Glorias Navales', 'NACIONAL', 'Nacional', false, false);
  push(utcDate(year, 6, 7), 'Asalto y Toma del Morro de Arica', 'REGIONAL', 'Región de Arica y Parinacota', false, false);

  if (year >= 2021) {
    push(
      utcDate(year, 6, computeWinterSolsticeJuneDay(year)),
      'Día Nacional de los Pueblos Indígenas',
      'NACIONAL',
      'Nacional',
      false,
      true
    );
  }

  const sanPedro = applyLaw19668Shift(utcDate(year, 6, 29));
  push(sanPedro.date, 'San Pedro y San Pablo', 'TRASLADABLE', 'Nacional', false, sanPedro.shifted || true);

  push(utcDate(year, 7, 16), 'Día de la Virgen del Carmen', 'NACIONAL', 'Nacional', false, false);
  push(utcDate(year, 8, 15), 'Asunción de la Virgen', 'NACIONAL', 'Nacional', false, false);
  push(
    utcDate(year, 8, 20),
    'Nacimiento del Prócer Bernardo O’Higgins',
    'COMUNAL',
    'Comunas de Chillán y Chillán Viejo',
    false,
    false
  );

  // Ley 20.215 Fiestas Patrias adicionales
  const sep18 = utcDate(year, 9, 18);
  const sep18Dow = sep18.getUTCDay();
  if (sep18Dow === 2) {
    push(utcDate(year, 9, 17), 'Feriado Adicional Fiestas Patrias (Ley 20.215)', 'ESPECIAL', 'Nacional', false, true);
  }
  push(sep18, 'Independencia Nacional', 'IRRENUNCIABLE', 'Nacional', true, false);
  push(utcDate(year, 9, 19), 'Día de las Glorias del Ejército', 'IRRENUNCIABLE', 'Nacional', true, false);
  if (sep18Dow === 3) {
    push(utcDate(year, 9, 20), 'Feriado Adicional Fiestas Patrias (Ley 20.215)', 'ESPECIAL', 'Nacional', false, true);
  }

  const encuentro = applyLaw19668Shift(utcDate(year, 10, 12));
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

  push(utcDate(year, 11, 1), 'Día de Todos los Santos', 'NACIONAL', 'Nacional', false, false);
  push(utcDate(year, 12, 8), 'Inmaculada Concepción', 'NACIONAL', 'Nacional', false, false);
  push(utcDate(year, 12, 25), 'Navidad', 'IRRENUNCIABLE', 'Nacional', true, false);

  return items.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
};
