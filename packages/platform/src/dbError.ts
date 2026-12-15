import { ConflictError, NotFoundError, ValidationError } from './errors.js';

/** Traduce errores de PostgreSQL/PLpgSQL a errores HTTP del dominio. */

interface PgErrorLike {
  code: string;
  message: string;
  constraint?: string;
  detail?: string;
}

export const isPgError = (error: unknown): error is PgErrorLike =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof (error as { code?: unknown }).code === 'string';

export const toHttpError = (error: unknown): never => {
  if (isPgError(error)) {
    switch (error.code) {
      case '23505':
        throw new ConflictError('El registro ya existe (valor duplicado)', {
          constraint: error.constraint,
        });
      case '23503':
        throw new ConflictError('El registro referencia datos inexistentes', {
          constraint: error.constraint,
        });
      case '23514':
      case '23502':
      case '22P02':
        throw new ValidationError(error.message);
      case 'P0002':
        throw new NotFoundError('Registro');
      case 'P0001':
        throw new ValidationError(error.message);
      default:
        break;
    }
  }
  throw error;
};
