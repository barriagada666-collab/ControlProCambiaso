/**
 * Validación de RUT chileno (módulo 11).
 * Se mantiene la misma lógica que el frontend para que ambos acepten lo mismo.
 */

export const cleanRut = (rut: string): string =>
  typeof rut === 'string' ? rut.replace(/[^0-9kK]+/g, '').toUpperCase() : '';

export const calculateDv = (rutBody: string | number): string => {
  const body = String(rutBody);
  let sum = 0;
  let multiplier = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += multiplier * Number(body.charAt(i));
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const remainder = sum % 11;
  const dv = 11 - remainder;
  if (dv === 11) return '0';
  if (dv === 10) return 'K';
  return String(dv);
};

export const validateRut = (rut: string): boolean => {
  if (!rut || rut.trim().length < 3) return false;
  const clean = cleanRut(rut);
  if (clean.length < 8) return false;
  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);
  if (!/^\d+$/.test(body) || /^0+$/.test(body)) return false;
  return calculateDv(body) === dv;
};

export const formatRut = (rut: string): string => {
  const clean = cleanRut(rut);
  if (clean.length <= 1) return clean;
  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);
  const formattedBody = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${formattedBody}-${dv}`;
};

export const getRutError = (rut: string): string | null => {
  if (!rut) return 'El RUT es obligatorio.';
  const clean = cleanRut(rut);
  if (clean.length < 8) return 'Largo mínimo inválido.';
  if (!validateRut(rut)) return 'Dígito verificador incorrecto.';
  return null;
};
