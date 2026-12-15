import type { AttendanceStatusCode } from './domain.js';

/** Puerto hacia Workers Service: el RUT se resuelve contra el dueño del dato. */
export interface WorkerInfo {
  id: string;
  rut: string;
  fullName: string;
  departmentId: string;
  departmentName?: string;
  active: boolean;
}

export interface WorkersDirectory {
  findByRut(rut: string): Promise<WorkerInfo | null>;
}

export interface ExistingAttendance {
  id: string;
  workerId: string;
  workDate: string;
  status: AttendanceStatusCode;
  checkIn: string | null;
  checkOut: string | null;
  source: string;
  notes: string;
}

export interface AttendanceImportRecord {
  workerId: string;
  workDate: string;
  status: AttendanceStatusCode;
  externalRef: string;
  checkIn?: string;
  checkOut?: string;
  lateMinutes?: number;
  notifiedAt?: string;
  noticeReceiver?: string;
  justification?: string;
  notes?: string;
  source: 'IMPORT';
}

export interface AttendanceImportResult {
  inserted: Array<{ id: string; externalRef: string | null; workerId: string; workDate: string }>;
  skipped: number;
}

/** Puerto hacia Attendance Service: nunca se escribe su base directamente. */
export interface AttendanceGateway {
  find(workerId: string, workDate: string): Promise<ExistingAttendance | null>;
  bulkImport(records: AttendanceImportRecord[]): Promise<AttendanceImportResult>;
}
