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
    request.log.error(error);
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
