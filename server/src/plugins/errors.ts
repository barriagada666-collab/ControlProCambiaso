import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, details?: unknown): HttpError => new HttpError(400, message, details);
export const unauthorized = (message = 'Debes iniciar sesión.'): HttpError => new HttpError(401, message);
export const forbidden = (message = 'No tienes permisos para esta acción.'): HttpError => new HttpError(403, message);
export const notFound = (message = 'Recurso no encontrado.'): HttpError => new HttpError(404, message);
export const conflict = (message: string, details?: unknown): HttpError => new HttpError(409, message, details);
export const tooManyRequests = (message = 'Demasiadas solicitudes. Intenta nuevamente en unos segundos.'): HttpError =>
  new HttpError(429, message);

interface PgLikeError {
  code?: string;
  constraint?: string;
  cause?: PgLikeError;
}

const mapPostgresError = (error: unknown): HttpError | null => {
  if (typeof error !== 'object' || error === null) return null;
  const pgErr = error as PgLikeError;
  const code = pgErr.code ?? pgErr.cause?.code;
  const constraint = pgErr.constraint ?? pgErr.cause?.constraint;

  if (code === '23505') {
    if (constraint?.includes('rut')) return conflict('Ya existe un trabajador con ese RUT.');
    if (constraint?.includes('sections_name')) return conflict('La sección ya existe.');
    return conflict('Ya existe un registro equivalente con esa clave única.');
  }
  if (code === '23503') {
    return conflict('La operación referencia una entidad inexistente o protegida por registros activos.');
  }
  if (code === '23502' || code === '23514' || code === '22P02' || code === '22001' || code === '22003') {
    return badRequest('Los datos incumplen las restricciones de tipo, obligatoriedad, formato o longitud.');
  }
  if (code === '40P01' || code === '40001') {
    return conflict('Conflicto de concurrencia en la base de datos; intenta nuevamente.');
  }
  return null;
};

export const registerErrorHandler = (app: FastifyInstance, isProduction = false): void => {
  app.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    if (error instanceof HttpError) {
      const isServerSide = error.statusCode >= 500;
      if (isServerSide) {
        request.log.error({ err: error, requestId, statusCode: error.statusCode, method: request.method, url: request.url }, error.message);
      } else {
        request.log.warn({ requestId, statusCode: error.statusCode, method: request.method, url: request.url }, error.message);
      }
      return reply.code(error.statusCode).send({
        error: isProduction && isServerSide ? 'Error de comunicación o servidor interno.' : error.message,
        details: isProduction && isServerSide ? undefined : error.details,
        requestId,
      });
    }
    if (error instanceof ZodError) {
      const details = error.issues.map(issue => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      request.log.warn({ requestId, statusCode: 400, method: request.method, url: request.url, issues: details.slice(0, 6) }, 'Datos inválidos');
      return reply.code(400).send({
        error: 'Datos inválidos',
        details,
        requestId,
      });
    }

    const mapped = mapPostgresError(error);
    if (mapped) {
      request.log.warn({ requestId, statusCode: mapped.statusCode, method: request.method, url: request.url, err: error }, mapped.message);
      return reply.code(mapped.statusCode).send({ error: mapped.message, requestId });
    }

    request.log.error({ err: error, requestId, method: request.method, url: request.url }, 'Error no controlado');
    const fastifyError = error as { statusCode?: number; message?: string };
    const statusCode = typeof fastifyError.statusCode === 'number' && fastifyError.statusCode >= 400 && fastifyError.statusCode < 500
      ? fastifyError.statusCode
      : 500;
    return reply.code(statusCode).send({
      error: statusCode === 500 ? 'Error interno del servidor' : (fastifyError.message ?? 'Error'),
      requestId,
    });
  });
};
