
/**
 * RUT Utils - Validaciones Robustas para Chile
 * Algoritmo Módulo 11
 */

export const cleanRut = (rut: string): string => {
  return typeof rut === 'string' ? rut.replace(/[^0-9kK]+/g, '').toUpperCase() : '';
};

export const calculateDv = (rutBody: string | number): string => {
  const body = typeof rutBody === 'string' ? rutBody : rutBody.toString();
  let suma = 0;
  let multiplicador = 2;

  for (let i = body.length - 1; i >= 0; i--) {
    suma += multiplicador * Number(body.charAt(i));
    multiplicador = multiplicador === 7 ? 2 : multiplicador + 1;
  }

  const resto = suma % 11;
  const dv = 11 - resto;

  if (dv === 11) return '0';
  if (dv === 10) return 'K';
  return dv.toString();
};

export const validateRut = (rut: string): boolean => {
  if (!rut || rut.trim().length < 3) return false;

  const clean = cleanRut(rut);
  if (clean.length < 8) return false; // Mínimo aceptable: 1.111.111-1

  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);

  // Validar que el cuerpo sea numérico y no todo ceros (00.000.000-0).
  if (!/^\d+$/.test(body) || /^0+$/.test(body)) return false;

  const calculatedDv = calculateDv(body);
  return calculatedDv === dv;
};

export const formatRut = (rut: string): string => {
  const clean = cleanRut(rut);
  if (clean.length <= 1) return clean;

  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);

  let formattedBody = '';
  for (let i = body.length - 1, j = 1; i >= 0; i--, j++) {
    formattedBody = body.charAt(i) + formattedBody;
    if (j % 3 === 0 && i !== 0) {
      formattedBody = '.' + formattedBody;
    }
  }

  return `${formattedBody}-${dv}`;
};

export const getRutError = (rut: string): string | null => {
    if (!rut) return "El RUT es obligatorio.";
    const clean = cleanRut(rut);
    if (clean.length < 8) return "Largo mínimo inválido.";
    if (!validateRut(rut)) return "Dígito verificador incorrecto.";
    return null;
};
