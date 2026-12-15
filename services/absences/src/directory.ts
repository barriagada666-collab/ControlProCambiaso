import { NotFoundError, ServiceUnavailableError } from '@controlpro/platform';
import type { ServiceClient } from '@controlpro/platform';

export interface WorkerInfo {
  id: string;
  rut: string;
  fullName: string;
  departmentId: string;
  active: boolean;
}

export interface WorkersDirectory {
  getWorker(id: string): Promise<WorkerInfo>;
  getWorkerByRut(rut: string): Promise<WorkerInfo>;
}

interface WorkersApiResponse {
  id: string;
  rut: string;
  fullName: string;
  departmentId: string;
  active: boolean;
}

const unwrap = (body: unknown): WorkersApiResponse => {
  const candidate = body as WorkersApiResponse | { data?: WorkersApiResponse };
  const worker = 'data' in candidate && candidate.data ? candidate.data : (candidate as WorkersApiResponse);
  if (!worker?.id) throw new ServiceUnavailableError('Workers Service respondió sin datos del trabajador');
  return worker;
};

const map = (worker: WorkersApiResponse): WorkerInfo => ({
  id: worker.id,
  rut: worker.rut,
  fullName: worker.fullName,
  departmentId: worker.departmentId,
  active: worker.active,
});

const translate = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NotFoundError) throw error;
    if ((error as { statusCode?: number }).statusCode === 404) {
      throw new NotFoundError('Trabajador');
    }
    throw new ServiceUnavailableError('Workers Service no está disponible');
  }
};

/** Cliente del Workers Service: dueño único del dato del trabajador. */
export const createWorkersDirectory = (client: ServiceClient): WorkersDirectory => ({
  getWorker: (id) => translate(async () => map(unwrap(await client.get(`/internal/workers/${id}`)))),
  getWorkerByRut: (rut) =>
    translate(async () => map(unwrap(await client.get(`/internal/workers/by-rut/${rut}`)))),
});
