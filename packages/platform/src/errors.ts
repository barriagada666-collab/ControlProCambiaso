/** Errores de dominio comunes a todos los servicios. */

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends HttpError {
  constructor(message = 'Datos inválidos', details?: unknown) {
    super(400, 'VALIDATION_ERROR', message, details);
    this.name = 'ValidationError';
  }
}

export class UnauthorizedError extends HttpError {
  constructor(message = 'No autenticado') {
    super(401, 'UNAUTHORIZED', message);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = 'No autorizado para esta operación') {
    super(403, 'FORBIDDEN', message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends HttpError {
  constructor(entity: string, id?: string | number) {
    super(404, 'NOT_FOUND', id === undefined ? `${entity} no encontrado` : `${entity} ${id} no encontrado`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends HttpError {
  constructor(message: string, details?: unknown) {
    super(409, 'CONFLICT', message, details);
    this.name = 'ConflictError';
  }
}

export class ServiceUnavailableError extends HttpError {
  constructor(service: string, cause?: unknown) {
    super(503, 'DEPENDENCY_UNAVAILABLE', `El servicio ${service} no está disponible`, cause);
    this.name = 'ServiceUnavailableError';
  }
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    correlationId?: string;
  };
}

export const toErrorBody = (
  code: string,
  message: string,
  correlationId?: string,
  details?: unknown,
): ErrorBody => ({
  error: { code, message, correlationId, ...(details === undefined ? {} : { details }) },
});
