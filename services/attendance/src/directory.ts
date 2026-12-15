import {
  NotFoundError,
  RemoteServiceError,
  ServiceUnavailableError,
  type ServiceClient,
} from '@controlpro/platform';

/** Datos mínimos del trabajador que este servicio necesita; Workers es el dueño del dato. */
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

interface WorkerPayload {
  id: string;
  rut: string;
  fullName: string;
  departmentId: string;
  active: boolean;
}

const mapError = (error: unknown): never => {
  if (error instanceof RemoteServiceError) {
    if (error.status === 404) throw new NotFoundError('Trabajador');
    throw new ServiceUnavailableError('workers', error);
  }
  throw error;
};

export const createWorkersDirectory = (client: ServiceClient): WorkersDirectory => ({
  async getWorker(id) {
    try {
      const worker = await client.get<WorkerPayload>(`/internal/workers/${id}`);
      return {
        id: worker.id,
        rut: worker.rut,
        fullName: worker.fullName,
        departmentId: worker.departmentId,
        active: worker.active,
      };
    } catch (error) {
      return mapError(error);
    }
  },
  async getWorkerByRut(rut) {
    try {
      const worker = await client.get<WorkerPayload>(
        `/internal/workers/by-rut/${encodeURIComponent(rut)}`,
      );
      return {
        id: worker.id,
        rut: worker.rut,
        fullName: worker.fullName,
        departmentId: worker.departmentId,
        active: worker.active,
      };
    } catch (error) {
      return mapError(error);
    }
  },
});
