/** Validación y normalización de RUT chileno (cuerpo + dígito verificador). */

export const cleanRut = (rut: string): string => rut.replace(/[.\-\s]/g, '').toUpperCase();

export const rutBody = (rut: string): string => cleanRut(rut).slice(0, -1);

export const rutCheckDigit = (rut: string): string => {
  const body = rutBody(rut);
  if (!/^\d+$/.test(body)) return '';
  let sum = 0;
  let multiplier = 2;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const remainder = 11 - (sum % 11);
  if (remainder === 11) return '0';
  if (remainder === 10) return 'K';
  return String(remainder);
};

export const isValidRut = (rut: string): boolean => {
  const clean = cleanRut(rut);
  if (clean.length < 8 || clean.length > 9) return false;
  const body = clean.slice(0, -1);
  const digit = clean.slice(-1);
  if (!/^\d+$/.test(body)) return false;
  return rutCheckDigit(clean) === digit;
};

export const formatRut = (rut: string): string => {
  const clean = cleanRut(rut);
  const body = clean.slice(0, -1);
  const digit = clean.slice(-1);
  const grouped = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${grouped}-${digit}`;
};

export const normalizeRut = (rut: string): string => {
  const clean = cleanRut(rut);
  return clean.length > 1 ? `${clean.slice(0, -1)}-${clean.slice(-1)}` : clean;
};
