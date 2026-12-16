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
    if (constraint?.includes('section')) return conflict('La sección ya existe.');
    return conflict('El registro ya existe.');
  }
  if (code === '23503') {
    return conflict('Operación bloqueada por referencias activas en la base de datos.');
  }
  if (code === '23514' || code === '22P02' || code === '22001') {
    return badRequest('Los datos incumplen las restricciones de formato o longitud.');
  }
  return null;
};

export const registerErrorHandler = (app: FastifyInstance): void => {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.message, details: error.details });
    }
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'Datos inválidos',
        details: error.issues.map(issue => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }

    const mapped = mapPostgresError(error);
    if (mapped) {
      return reply.code(mapped.statusCode).send({ error: mapped.message });
    }

    request.log.error({ err: error, method: request.method, url: request.url }, 'Error no controlado');
    const fastifyError = error as { statusCode?: number; message?: string };
    const statusCode = typeof fastifyError.statusCode === 'number' && fastifyError.statusCode >= 400 && fastifyError.statusCode < 500
      ? fastifyError.statusCode
      : 500;
    return reply.code(statusCode).send({
      error: statusCode === 500 ? 'Error interno del servidor' : (fastifyError.message ?? 'Error'),
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    void reply.code(404).send({ error: 'Ruta no encontrada' });
  });
};
