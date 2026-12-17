import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Icon, Toast } from '../../components/common/UiComponents';
import { APP_CONFIG, STATUS_CONFIG } from '../../config/appConfig';
import {
  classifyAttendanceRecord,
  getSelectableCatalogItems,
  normalizeOfficialCode,
  PE_INITIAL_REASONS,
  validateCodeWithSchedule,
} from '../../domain/attendanceCatalog';
import { addDays, formatDateKey, isHoliday, isWeekend, parseDateKey } from '../../utils/dateUtils';
import { getOfficialHolidayInfo } from '../../utils/holidaysUtils';
import {
  resolveWorkerDaySchedule,
  ROTATING_SHIFT_CODES,
  SCHEDULE_LABELS,
} from '../../utils/scheduleEngine';
import { countConsecutiveAbsences } from '../../utils/statsUtils';
import {
  AttendanceStatus,
  RotatingShiftCode,
  UserRole,
  type AttendanceHistoryEntry,
} from '../../types/domain';
import { useToast } from '../../hooks/useToast';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';
import { AttendanceGantt } from './AttendanceGantt';

interface PendingConfirmation {
  isOpen: boolean;
  title: string;
  message: string;
  type: 'danger' | 'warning' | 'info';
  action: () => void | Promise<void>;
}

const normalizeSearch = (value: string): string =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

const expandDateRange = (startKey: string, endKey: string, skipOffDays: boolean): string[] => {
  const start = parseDateKey(startKey);
  const end = parseDateKey(endKey);
  if (!start || !end || startKey > endKey) return [];
  const keys: string[] = [];
  let cursor = start;
  // Límite de seguridad de 366 días por operación en lote.
  for (let i = 0; i <= 366; i++) {
    const key = formatDateKey(cursor);
    if (!skipOffDays || (!isWeekend(cursor) && !isHoliday(key))) {
      keys.push(key);
    }
    if (key === endKey) break;
    cursor = addDays(cursor, 1);
  }
  return keys;
};

const QUICK_PILLS: { status: AttendanceStatus; typeCode: string; code: string; label: string }[] = [
  { status: AttendanceStatus.PRESENT, typeCode: 'P', code: 'P', label: 'Presente' },
  { status: AttendanceStatus.PRESENT, typeCode: 'PP', code: 'PP', label: 'Presente c/permiso' },
  { status: AttendanceStatus.LATE, typeCode: 'AT', code: 'AT', label: 'Atrasado' },
  { status: AttendanceStatus.ABSENT, typeCode: 'AS', code: 'AS', label: 'Ausente s/aviso' },
  { status: AttendanceStatus.ABSENT, typeCode: 'AC', code: 'AC', label: 'Ausente c/aviso' },
  { status: AttendanceStatus.LIB, typeCode: 'LIB', code: 'LIB', label: 'Libre' },
  { status: AttendanceStatus.LICENSE, typeCode: 'LIC', code: 'LIC', label: 'Licencia médica' },
  { status: AttendanceStatus.VACATION, typeCode: 'VAC', code: 'VAC', label: 'Vacaciones' },
  { status: AttendanceStatus.PERMIT, typeCode: 'PE', code: 'PE', label: 'Permiso Especial' },
  { status: AttendanceStatus.PC, typeCode: 'PC', code: 'PC', label: 'Pacto Compensatorio' },
];

const diffMinutesClock = (fromTime: string, toTime: string, allowOvernight = false): number | undefined => {
  const m1 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(fromTime.trim());
  const m2 = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(toTime.trim());
  if (!m1 || !m2) return undefined;
  const a = Number(m1[1]) * 60 + Number(m1[2]);
  const b = Number(m2[1]) * 60 + Number(m2[2]);
  if (b >= a) return b - a;
  return allowOvernight ? (24 * 60 - a + b) : 0;
};

export const AttendanceCalendar = () => {
  const { workers, attendance, sections, sectionItems, catalog, reasonsCatalog, planning, markAttendance, bulkMarkAttendance, bulkDeleteAttendance, loadAttendanceHistory, user } = useApp();
  const { toast, showToast, hideToast } = useToast();
  const isViewer = user?.role === UserRole.VIEWER;

  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [workerSearch, setWorkerSearch] = useState('');
  const [month, setMonth] = useState(() => new Date());
  const [view, setView] = useState<'gantt' | 'calendar' | 'rollcall'>('gantt');

  // Estado del Pase de Lista Diario
  const [rollCallDate, setRollCallDate] = useState(() => formatDateKey(new Date()));
  const [rollCallSection, setRollCallSection] = useState('');
  const [rollCallShift, setRollCallShift] = useState<'ALL' | 'Mañana' | 'Tarde' | 'Noche'>('ALL');
  const [rollCallRotShift, setRollCallRotShift] = useState<'ALL' | 'NONE' | RotatingShiftCode>('ALL');
  const [rollCallSearch, setRollCallSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchTypeCode, setBatchTypeCode] = useState<string>('P');
  const [batchComment, setBatchComment] = useState('');
  const [isRollCallSaving, setIsRollCallSaving] = useState(false);

  // Estado del Modal de Asistencia (catálogo oficial 10 códigos + metadata específica + validación laboral)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'form' | 'history'>('form');
  const [isSaving, setIsSaving] = useState(false);
  const [modalWorkerId, setModalWorkerId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [useRange, setUseRange] = useState(false);
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [skipOffDays, setSkipOffDays] = useState(true);
  const [draftStatus, setDraftStatus] = useState<AttendanceStatus | null>(null);
  const [modalTypeCode, setModalTypeCode] = useState<string>('P');
  const [modalSection, setModalSection] = useState<string>('');
  const [modalReason, setModalReason] = useState<string>('');
  const [modalDocumentRef, setModalDocumentRef] = useState<string>('');
  const [modalActualStart, setModalActualStart] = useState<string>('');
  const [modalActualEnd, setModalActualEnd] = useState<string>('');
  const [modalScheduledStart, setModalScheduledStart] = useState<string>('');
  const [modalScheduledEnd, setModalScheduledEnd] = useState<string>('');
  const [modalExitMode, setModalExitMode] = useState<'EARLY_EXIT' | 'TEMPORARY_EXIT'>('EARLY_EXIT');
  const [modalAuthorizedBy, setModalAuthorizedBy] = useState<string>('');
  const [modalNotifiedBy, setModalNotifiedBy] = useState<string>('');
  const [modalNotifiedAt, setModalNotifiedAt] = useState<string>('');
  const [modalPeriodEndDate, setModalPeriodEndDate] = useState<string>('');
  const [modalPcAgreementDate, setModalPcAgreementDate] = useState<string>('');
  const [modalPcCompensablePeriod, setModalPcCompensablePeriod] = useState<string>('');
  const [modalPcCompensationDate, setModalPcCompensationDate] = useState<string>('');
  const [modalPcAgreedHours, setModalPcAgreedHours] = useState<string>('');
  const [modalPcConditions, setModalPcConditions] = useState<string>('');
  const [modalPcStatus, setModalPcStatus] = useState<'PENDIENTE' | 'PARCIAL' | 'CUMPLIDO' | 'ANULADO'>('PENDIENTE');
  const [modalExceptionAuthAck, setModalExceptionAuthAck] = useState(false);
  const [cellHistory, setCellHistory] = useState<AttendanceHistoryEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const historyReqIdRef = useRef(0);
  const [comment, setComment] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [rollCallDate, rollCallSection, rollCallShift, rollCallRotShift, rollCallSearch, view]);

  const activeWorkers = useMemo(() => workers.filter(w => w.active), [workers]);
  const visibleWorkers = useMemo(() => {
    const term = normalizeSearch(workerSearch);
    if (!term) return activeWorkers;
    return activeWorkers.filter(
      w =>
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        w.rut.toLowerCase().includes(term)
    );
  }, [activeWorkers, workerSearch]);

  const selectedWorker = useMemo(() => {
    if (activeWorkers.length === 0) return undefined;
    return activeWorkers.find(w => w.id === selectedWorkerId) ?? visibleWorkers[0] ?? activeWorkers[0];
  }, [activeWorkers, visibleWorkers, selectedWorkerId]);

  const modalWorker = useMemo(
    () => activeWorkers.find(w => w.id === (modalWorkerId ?? selectedWorker?.id)),
    [activeWorkers, modalWorkerId, selectedWorker?.id]
  );

  // Filtrado y métricas de Pase de Lista Diario
  const rollCallWorkers = useMemo(() => {
    const term = normalizeSearch(rollCallSearch);
    return activeWorkers.filter(w => {
      if (rollCallSection && w.section !== rollCallSection) return false;
      if (rollCallShift !== 'ALL' && w.shift !== rollCallShift) return false;
      if (rollCallRotShift === 'NONE' && w.rotatingShiftCode) return false;
      if (rollCallRotShift !== 'ALL' && rollCallRotShift !== 'NONE' && w.rotatingShiftCode !== rollCallRotShift) return false;
      if (!term) return true;
      return (
        normalizeSearch(w.name).includes(term) ||
        normalizeSearch(w.section).includes(term) ||
        w.rut.toLowerCase().includes(term)
      );
    });
  }, [activeWorkers, rollCallSection, rollCallShift, rollCallRotShift, rollCallSearch]);

  const rollCallSummary = useMemo(() => {
    let present = 0; let late = 0; let absent = 0; let rest = 0; let justified = 0; let unmarked = 0;
    for (const w of rollCallWorkers) {
      const rec = attendance[w.id]?.[rollCallDate];
      if (!rec) { unmarked++; continue; }
      const cls = classifyAttendanceRecord(rec, catalog);
      if (cls.code === 'AT') late++;
      else if (cls.isAttendance) present++;
      else if (cls.countsAsAbsence) absent++;
      else if (cls.isRest) rest++;
      else justified++;
    }
    return { total: rollCallWorkers.length, present, late, absent, rest, justified, unmarked };
  }, [rollCallWorkers, attendance, rollCallDate, catalog]);

  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const days = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => i + 1), [daysInMonth]);
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const modalDaySchedule = useMemo(() => {
    if (!modalWorker || !selectedDate) return null;
    return resolveWorkerDaySchedule(modalWorker, selectedDate, planning);
  }, [modalWorker, selectedDate, planning]);

  const scheduleCheck = useMemo(
    () => validateCodeWithSchedule(modalTypeCode, modalDaySchedule),
    [modalTypeCode, modalDaySchedule]
  );

  const validationWarning = useMemo(() => {
    if (!modalWorker || !selectedDate || !draftStatus) return null;
    const warnings = [...scheduleCheck.warnings];
    const cls = classifyAttendanceRecord({ status: draftStatus, typeCode: modalTypeCode, comment }, catalog);
    if (cls.countsAsAbsence) {
      const count = countConsecutiveAbsences(attendance[modalWorker.id], selectedDate, {
        assumeTargetAbsent: true,
        includeForward: true,
      });
      if (count >= APP_CONFIG.businessRules.maxConsecutiveAbsences) {
        warnings.push(`Alerta: alcanzará ${count} inasistencias consecutivas.`);
      }
    }
    return warnings.length > 0 ? warnings.join(' | ') : null;
  }, [modalWorker, selectedDate, draftStatus, modalTypeCode, comment, catalog, scheduleCheck, attendance]);

  const activeCatalog = useMemo(() => getSelectableCatalogItems(catalog), [catalog]);
  const selectedCatalogItem = useMemo(
    () => activeCatalog.find(c => c.code === modalTypeCode) ?? catalog.find(c => c.code === modalTypeCode) ?? activeCatalog[0],
    [catalog, activeCatalog, modalTypeCode]
  );
  const effectiveReasons = useMemo(() => {
    if (modalTypeCode === 'PE') {
      return [...new Set([...PE_INITIAL_REASONS, ...reasonsCatalog])];
    }
    return reasonsCatalog;
  }, [modalTypeCode, reasonsCatalog]);

  const openModal = (dateKey: string, targetWorkerId?: string) => {
    const workerId = targetWorkerId ?? selectedWorker?.id;
    const targetWorker = activeWorkers.find(w => w.id === workerId);
    if (!canEdit || !targetWorker) return;
    const record = attendance[targetWorker.id]?.[dateKey];
    const daySched = resolveWorkerDaySchedule(targetWorker, dateKey, planning);
    const rawCode = record?.typeCode ?? (record ? classifyAttendanceRecord(record, catalog).code : 'P');
    const normalizedCode = normalizeOfficialCode(rawCode)?.officialCode ?? rawCode;

    setModalWorkerId(targetWorker.id);
    setSelectedDate(dateKey);
    setRangeEndDate(dateKey);
    setUseRange(false);
    setSkipOffDays(true);
    setModalTab('form');
    setDraftStatus(record?.status ?? null);
    setModalTypeCode(normalizedCode);
    setModalSection(record?.section || targetWorker.section);
    setModalReason(record?.reason ?? '');
    setModalDocumentRef(record?.documentRef ?? '');
    setModalScheduledStart(record?.scheduledStartTime ?? daySched.startTime ?? '07:00');
    setModalScheduledEnd(record?.scheduledEndTime ?? daySched.endTime ?? '15:00');
    setModalActualStart(record?.actualStartTime ?? '');
    setModalActualEnd(record?.actualEndTime ?? '');
    setModalExitMode(record?.exitMode ?? 'EARLY_EXIT');
    setModalAuthorizedBy(record?.authorizedBy ?? '');
    setModalNotifiedBy(record?.notifiedBy ?? '');
    setModalNotifiedAt(record?.notifiedAt ?? '');
    setModalPeriodEndDate(record?.periodEndDate ?? dateKey);
    setModalPcAgreementDate(record?.compensatoryData?.agreementDate ?? dateKey);
    setModalPcCompensablePeriod(record?.compensatoryData?.compensablePeriod ?? '');
    setModalPcCompensationDate(record?.compensatoryData?.compensationDate ?? '');
    setModalPcAgreedHours(record?.compensatoryData?.agreedHours !== undefined ? String(record.compensatoryData.agreedHours) : String(daySched.scheduledHours));
    setModalPcConditions(record?.compensatoryData?.conditions ?? '');
    setModalPcStatus(record?.compensatoryData?.fulfillmentStatus ?? 'PENDIENTE');
    setModalExceptionAuthAck(Boolean(record?.authorizedException));
    setComment(record?.comment ?? '');
    setValidationError(null);
    setIsModalOpen(true);

    const reqId = ++historyReqIdRef.current;
    setIsLoadingHistory(true);
    void loadAttendanceHistory({ workerId: targetWorker.id, dateKey, limit: 25 })
      .then(entries => {
        if (historyReqIdRef.current === reqId) setCellHistory(entries);
      })
      .catch(() => {
        if (historyReqIdRef.current === reqId) setCellHistory([]);
      })
      .finally(() => {
        if (historyReqIdRef.current === reqId) setIsLoadingHistory(false);
      });
  };

  const executeSave = async (status: AttendanceStatus | null, text: string) => {
    if (!modalWorker || !selectedDate || isSaving) return;
    setIsSaving(true);
    try {
      const hhmm = (v: string) => (/^\d{2}:\d{2}$/.test(v) ? v : undefined);
      const allowOvernight = Boolean(modalDaySchedule?.crossesMidnight);
      const lateMinutes = modalTypeCode === 'AT' && modalScheduledStart && modalActualStart
        ? diffMinutesClock(modalScheduledStart, modalActualStart, allowOvernight)
        : undefined;
      const earlyExitMinutes = modalTypeCode === 'PP' && modalExitMode === 'EARLY_EXIT' && modalActualEnd && modalScheduledEnd
        ? diffMinutesClock(modalActualEnd, modalScheduledEnd, allowOvernight)
        : undefined;

      const extras = {
        typeCode: modalTypeCode,
        section: modalSection || modalWorker.section,
        reason: modalReason.trim() || undefined,
        documentRef: modalDocumentRef.trim() || undefined,
        scheduleCode: modalDaySchedule?.effectiveSchedule,
        rotatingShiftCode: modalDaySchedule?.effectiveShift ?? modalWorker.rotatingShiftCode ?? null,
        scheduledHours: modalDaySchedule?.scheduledHours,
        crossesMidnight: modalDaySchedule?.crossesMidnight,
        scheduledStartTime: hhmm(modalScheduledStart),
        scheduledEndTime: hhmm(modalScheduledEnd),
        actualStartTime: modalActualStart || undefined,
        actualEndTime: modalActualEnd || undefined,
        lateMinutes,
        earlyExitMinutes,
        exitMode: modalTypeCode === 'PP' ? modalExitMode : undefined,
        authorizedBy: modalAuthorizedBy.trim() || undefined,
        authorizedException: modalExceptionAuthAck,
        notifiedBy: modalTypeCode === 'AC' ? (modalNotifiedBy.trim() || undefined) : undefined,
        notifiedAt: modalTypeCode === 'AC' ? (modalNotifiedAt.trim() || undefined) : undefined,
        periodEndDate: ['LIC', 'VAC', 'PE'].includes(modalTypeCode) && modalPeriodEndDate ? modalPeriodEndDate : undefined,
        compensatoryData: modalTypeCode === 'PC' ? {
          agreementDate: modalPcAgreementDate || selectedDate,
          compensablePeriod: modalPcCompensablePeriod.trim() || undefined,
          compensationDate: modalPcCompensationDate || undefined,
          agreedHours: modalPcAgreedHours ? Number(modalPcAgreedHours) : undefined,
          conditions: modalPcConditions.trim() || undefined,
          fulfillmentStatus: modalPcStatus,
        } : undefined,
        source: 'MANUAL',
      };
      if (useRange && status !== null) {
        const rangeKeys = expandDateRange(selectedDate, rangeEndDate, skipOffDays);
        if (rangeKeys.length === 0) {
          setValidationError('El rango de fechas es inválido o no contiene días aplicables.');
          return;
        }
        const applied = await bulkMarkAttendance(
          rangeKeys.map(dateKey => ({
            workerId: modalWorker.id,
            dateKey,
            status,
            ...extras,
            comment: text,
          }))
        );
        if (applied === 0) {
          setValidationError('No se pudo guardar el rango. Revisa los datos o la conexión.');
          return;
        }
        showToast(`Se aplicó el estado a ${applied} día(s)`, 'success');
      } else {
        const ok = await markAttendance(modalWorker.id, selectedDate, status, text, extras);
        if (!ok) {
          setValidationError('No se pudo guardar el registro. Revisa los datos o la conexión.');
          return;
        }
        showToast(status === null ? 'Registro eliminado' : 'Asistencia guardada', 'success');
      }
      setIsModalOpen(false);
      setPendingConfirmation(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveAttempt = () => {
    if (!modalWorker || !selectedDate) return;
    const current = attendance[modalWorker.id]?.[selectedDate];

    if (draftStatus === null) {
      if (!current) {
        setValidationError('Selecciona un tipo de novedad para guardar.');
        return;
      }
      setPendingConfirmation({
        isOpen: true,
        title: 'Eliminar registro',
        message: `¿Borrar el registro del ${selectedDate} para ${modalWorker.name}?`,
        type: 'danger',
        action: () => executeSave(null, ''),
      });
      return;
    }

    if (scheduleCheck.requiresExceptionAuth && !modalExceptionAuthAck) {
      setValidationError('No puedes registrar inasistencia en un día libre o descanso sin confirmar la autorización explícita de excepción.');
      return;
    }

    if (useRange) {
      if (!rangeEndDate || rangeEndDate < selectedDate) {
        setValidationError('La fecha de término debe ser igual o posterior a la fecha de inicio.');
        return;
      }
      const startObj = parseDateKey(selectedDate);
      const endObj = parseDateKey(rangeEndDate);
      if (startObj && endObj && (endObj.getTime() - startObj.getTime()) / 86_400_000 > 366) {
        setValidationError('El rango por operación no puede superar 366 días.');
        return;
      }
    }

    const allowOvernight = Boolean(modalDaySchedule?.crossesMidnight);
    if (modalTypeCode === 'AT' && modalScheduledStart && modalActualStart) {
      const mins = diffMinutesClock(modalScheduledStart, modalActualStart, allowOvernight);
      if (mins !== undefined && mins <= 0) {
        setValidationError('En Atrasado (AT), la hora de entrada real debe ser posterior a la programada.');
        return;
      }
    }
    if (modalTypeCode === 'PP' && modalExitMode === 'EARLY_EXIT' && modalActualEnd && modalScheduledEnd) {
      const mins = diffMinutesClock(modalActualEnd, modalScheduledEnd, allowOvernight);
      if (mins !== undefined && mins <= 0) {
        setValidationError('En Retiro Anticipado (PP), la hora de salida real debe ser anterior al término programado.');
        return;
      }
    }
    if (modalTypeCode === 'PC' && modalPcAgreedHours.trim() && Number(modalPcAgreedHours) <= 0) {
      setValidationError('En Pacto Compensatorio (PC), las horas pactadas deben ser mayores a 0.');
      return;
    }

    if (selectedCatalogItem?.requiresReason && modalReason.trim().length < 3 && comment.trim().length < 5) {
      setValidationError(`El tipo "${selectedCatalogItem.name}" requiere indicar un motivo (mín. 3 caracteres) u observación.`);
      return;
    }

    if (selectedCatalogItem?.requiresDocument && !modalDocumentRef.trim() && comment.trim().length < 5) {
      setValidationError(`El tipo "${selectedCatalogItem.name}" requiere referencia de documento justificativo (ej. folio licencia/certificado).`);
      return;
    }

    const typeLabel = selectedCatalogItem?.name ?? STATUS_CONFIG[draftStatus].label;
    setPendingConfirmation({
      isOpen: true,
      title: current ? 'Confirmar modificación de registro' : 'Confirmar registro diario',
      message: current
        ? `¿Confirmas actualizar el ${selectedDate} de ${modalWorker.name} (sección ${modalSection}) a "${typeLabel} (${modalTypeCode})"?`
        : `¿Confirmas registrar "${typeLabel} (${modalTypeCode})" el ${selectedDate} para ${modalWorker.name} (sección ${modalSection})?`,
      type: current ? 'warning' : 'info',
      action: () => executeSave(draftStatus, comment),
    });
  };

  const handleQuickMark = async (workerId: string, pill: typeof QUICK_PILLS[number]) => {
    if (!canEdit || isRollCallSaving) return;
    const targetWorker = activeWorkers.find(w => w.id === workerId);
    const daySched = targetWorker ? resolveWorkerDaySchedule(targetWorker, rollCallDate, planning) : null;
    const check = validateCodeWithSchedule(pill.typeCode, daySched);
    if (check.requiresExceptionAuth || ['LIC', 'VAC', 'PE', 'PC', 'PP', 'AT', 'AC'].includes(pill.typeCode)) {
      openModal(rollCallDate, workerId);
      setModalTypeCode(pill.typeCode);
      setDraftStatus(pill.status);
      return;
    }
    setIsRollCallSaving(true);
    try {
      const ok = await markAttendance(workerId, rollCallDate, pill.status, undefined, { typeCode: pill.typeCode, source: 'MANUAL' });
      if (ok) showToast(`${pill.label} (${pill.code}) guardado`, 'success');
    } finally {
      setIsRollCallSaving(false);
    }
  };

  const handleBatchRollCall = async (clear = false) => {
    if (!canEdit || selectedIds.size === 0 || isRollCallSaving) return;
    const catItem = activeCatalog.find(c => c.code === batchTypeCode) ?? activeCatalog[0];
    const targetStatus = catItem?.baseStatus ?? AttendanceStatus.PRESENT;
    if (!clear && catItem?.requiresReason && batchComment.trim().length < 5) {
      showToast(`Para "${catItem.name}" (${catItem.code}) ingresa una observación o motivo (mín. 5 caracteres).`, 'error');
      return;
    }
    setIsRollCallSaving(true);
    try {
      if (clear) {
        const items = [...selectedIds]
          .filter(id => !!attendance[id]?.[rollCallDate])
          .map(workerId => ({ workerId, dateKey: rollCallDate }));
        if (items.length === 0) {
          showToast('Ninguno de los seleccionados tiene marca en esa fecha.', 'error');
          return;
        }
        const removed = await bulkDeleteAttendance(items);
        if (removed > 0) showToast(`Se limpiaron ${removed} registro(s)`, 'success');
      } else {
        const applied = await bulkMarkAttendance(
          [...selectedIds].map(workerId => ({
            workerId,
            dateKey: rollCallDate,
            status: targetStatus,
            typeCode: catItem?.code ?? batchTypeCode,
            comment: batchComment.trim() || undefined,
          }))
        );
        if (applied > 0) {
          showToast(`Se aplicó "${catItem?.name ?? batchTypeCode}" a ${applied} trabajador(es)`, 'success');
          setSelectedIds(new Set());
        }
      }
    } finally {
      setIsRollCallSaving(false);
    }
  };

  const toggleSelectWorker = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const changeMonth = (delta: number) =>
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));

  const changeYear = (delta: number) =>
    setMonth(prev => {
      const nextYear = prev.getFullYear() + delta;
      if (nextYear < 1900 || nextYear > 2050) return prev;
      return new Date(nextYear, prev.getMonth(), 1);
    });

  const currentRecord = modalWorker && selectedDate ? attendance[modalWorker.id]?.[selectedDate] : undefined;

  return (
    <div className="flex flex-col gap-4 min-h-[520px] lg:h-[calc(100vh-140px)] relative animate-fadeIn">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      {pendingConfirmation && (
        <ConfirmationModal
          isOpen={pendingConfirmation.isOpen}
          title={pendingConfirmation.title}
          message={pendingConfirmation.message}
          type={pendingConfirmation.type}
          isLoading={isSaving}
          onConfirm={() => void pendingConfirmation.action()}
          onCancel={() => { if (!isSaving) setPendingConfirmation(null); }}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap sm:flex-nowrap p-1 bg-slate-100 dark:bg-gray-900/50 rounded-xl max-w-full overflow-x-auto">
          <button
            onClick={() => setView('gantt')}
            className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap transition-all ${view === 'gantt' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Carta Gantt
          </button>
          <button
            onClick={() => setView('calendar')}
            className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap transition-all ${view === 'calendar' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Registro diario
          </button>
          <button
            onClick={() => setView('rollcall')}
            className={`px-4 py-2 rounded-lg text-sm font-bold whitespace-nowrap transition-all ${view === 'rollcall' ? 'bg-white dark:bg-gray-700 shadow text-indigo-600 dark:text-white' : 'text-slate-500'}`}
          >
            Pase de lista (Lote)
          </button>
        </div>
      </div>

      {view === 'gantt' ? (
        <AttendanceGantt canEdit={canEdit} onCellClick={(workerId, dateKey) => openModal(dateKey, workerId)} />
      ) : view === 'rollcall' ? (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {/* Controles de Pase de Lista */}
          <Card className="p-4 shrink-0 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <label htmlFor="rollcall-date" className="text-xs font-bold text-slate-500 uppercase">Fecha:</label>
                <input
                  id="rollcall-date"
                  type="date"
                  value={rollCallDate}
                  onChange={e => setRollCallDate(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
                />
              </div>

              <select
                aria-label="Filtrar por sección"
                value={rollCallSection}
                onChange={e => setRollCallSection(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="">Todas las secciones</option>
                {sections.map(s => <option key={s} value={s}>{s}</option>)}
              </select>

              <select
                aria-label="Filtrar por jornada"
                value={rollCallShift}
                onChange={e => setRollCallShift(e.target.value as 'ALL' | 'Mañana' | 'Tarde' | 'Noche')}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="ALL">Jornada: Todas</option>
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
                <option value="Noche">Noche</option>
              </select>

              <select
                aria-label="Filtrar por turno rotativo"
                value={rollCallRotShift}
                onChange={e => setRollCallRotShift(e.target.value as 'ALL' | 'NONE' | RotatingShiftCode)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              >
                <option value="ALL">Turno: Todos</option>
                <option value="NONE">Sin turno</option>
                {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
              </select>

              <input
                type="search"
                value={rollCallSearch}
                onChange={e => setRollCallSearch(e.target.value)}
                placeholder="Buscar por nombre o RUT…"
                className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2 text-xs font-bold">
              <Badge>Total: {rollCallSummary.total}</Badge>
              <Badge className="bg-emerald-50 text-emerald-700">Presentes: {rollCallSummary.present}</Badge>
              <Badge className="bg-amber-50 text-amber-700">Atrasos: {rollCallSummary.late}</Badge>
              <Badge className="bg-red-50 text-red-700">Ausentes: {rollCallSummary.absent}</Badge>
              <Badge className="bg-teal-50 text-teal-700">Libres: {rollCallSummary.rest}</Badge>
              <Badge className="bg-purple-50 text-purple-700">Lic/Vac/Perm/Pacto: {rollCallSummary.justified}</Badge>
              <Badge className="bg-slate-200 text-slate-700">Sin marcar: {rollCallSummary.unmarked}</Badge>
            </div>

            {canEdit && (
              <>
                <div className="divider-fade my-2" />
                <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSelectedIds(new Set(rollCallWorkers.map(w => w.id)))}
                >
                  Seleccionar todos ({rollCallWorkers.length})
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setSelectedIds(new Set(rollCallWorkers.filter(w => !attendance[w.id]?.[rollCallDate]).map(w => w.id)))
                  }
                >
                  Solo sin marcar ({rollCallSummary.unmarked})
                </Button>
                {selectedIds.size > 0 && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                      Limpiar ({selectedIds.size})
                    </Button>
                    <select
                      value={batchTypeCode}
                      onChange={e => setBatchTypeCode(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs font-bold"
                    >
                      {activeCatalog.map(item => (
                        <option key={item.code} value={item.code}>{item.shortCode} — {item.name}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={batchComment}
                      onChange={e => setBatchComment(e.target.value)}
                      placeholder="Observación lote (opcional)"
                      maxLength={APP_CONFIG.limits.maxCommentLength}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs"
                    />
                    <Button size="sm" isLoading={isRollCallSaving} onClick={() => void handleBatchRollCall(false)}>
                      Aplicar a {selectedIds.size}
                    </Button>
                    <Button size="sm" variant="danger" isLoading={isRollCallSaving} onClick={() => void handleBatchRollCall(true)}>
                      Borrar marcas
                    </Button>
                  </>
                )}
                </div>
              </>
            )}
          </Card>

          <Card className="flex-1 min-h-0 overflow-auto">
            {rollCallWorkers.length === 0 ? (
              <div className="p-10 text-center text-slate-600 dark:text-slate-300 text-sm">No hay trabajadores activos para los filtros seleccionados.</div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-100/90 dark:bg-gray-900 text-xs uppercase font-bold text-slate-700 dark:text-slate-200 sticky top-0 z-10 border-b border-slate-200 dark:border-gray-700">
                  <tr>
                    {canEdit && <th className="p-3 w-10"></th>}
                    <th className="p-3">Trabajador</th>
                    <th className="p-3">Sección / Turno</th>
                    <th className="p-3">Estado del {rollCallDate}</th>
                    {canEdit && <th className="p-3">Marcación rápida</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {rollCallWorkers.map(worker => {
                    const rec = attendance[worker.id]?.[rollCallDate];
                    const conf = rec ? STATUS_CONFIG[rec.status] : null;
                    return (
                      <tr key={worker.id} className="border-b border-slate-200/60 dark:border-gray-700/60 hover:bg-slate-50/70 dark:hover:bg-gray-900/30">
                        {canEdit && (
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(worker.id)}
                              onChange={() => toggleSelectWorker(worker.id)}
                              aria-label={`Seleccionar a ${worker.name}`}
                            />
                          </td>
                        )}
                        <td className="p-3">
                          <div className="font-bold text-slate-800 dark:text-white">{worker.name}</div>
                          <div className="text-xs font-mono text-slate-600 dark:text-slate-300">{worker.rut}</div>
                        </td>
                        <td className="p-3">
                          <span
                            className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                            style={getSectionBadgeStyle(getSectionColor(worker.section, sectionItems))}
                          >
                            {worker.section}
                          </span>
                      <span className="ml-1.5 text-xs text-slate-500">
                            {worker.shift}{worker.rotatingShiftCode ? ` · Turno ${worker.rotatingShiftCode}` : ''}
                          </span>
                        </td>
                        <td className="p-3">
                          {rec ? (() => {
                            const cls = classifyAttendanceRecord(rec, catalog);
                            const redact = isViewer && cls.code === 'LIC';
                            return (
                              <div>
                                <Badge className={`${conf?.style.bg ?? ''} ${conf?.style.text ?? ''}`}>{cls.shortCode} · {cls.name}</Badge>
                                {!redact && rec.comment && <p className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">{rec.comment}</p>}
                                {redact && <p className="text-[11px] text-slate-400 italic mt-0.5">Detalle médico reservado</p>}
                              </div>
                            );
                          })() : (
                            <span className="text-xs text-slate-600 dark:text-slate-300 italic">Sin registro</span>
                          )}
                        </td>
                        {canEdit && (
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              {QUICK_PILLS.map(pill => {
                                const recCode = rec ? classifyAttendanceRecord(rec, catalog).code : '';
                                const active = recCode === pill.typeCode;
                                const pConf = STATUS_CONFIG[pill.status];
                                return (
                                  <button
                                    key={pill.code}
                                    type="button"
                                    title={pill.label}
                                    disabled={isRollCallSaving}
                                    onClick={() => void handleQuickMark(worker.id, pill)}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-black border transition-all ${active ? `${pConf.style.bg} ${pConf.style.text} ${pConf.style.border} ring-1 ring-indigo-500` : 'border-slate-200 dark:border-gray-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-700'}`}
                                  >
                                    {pill.code}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => openModal(rollCallDate, worker.id)}
                                className="px-2 py-1 rounded-lg text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-900/30"
                              >
                                Detalle
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      ) : (
      <div className="flex flex-col lg:flex-row gap-6 flex-1 min-h-0">
      <Card className="w-full lg:w-80 flex flex-col overflow-hidden h-full border-none shadow-lg shrink-0">
        <div className="p-4 bg-slate-50 dark:bg-gray-900/50 border-b dark:border-gray-700 space-y-2">
          <div className="font-bold text-slate-500 uppercase text-xs tracking-wider">
            Personal ({visibleWorkers.length}/{activeWorkers.length})
          </div>
          <input
            type="search"
            value={workerSearch}
            onChange={e => setWorkerSearch(e.target.value)}
            placeholder="Filtrar trabajador…"
            aria-label="Filtrar trabajadores en calendario"
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white outline-none focus:border-indigo-500"
          />
        </div>
        <div className="flex-1 overflow-y-auto">
          {visibleWorkers.length === 0 && (
            <p className="p-6 text-sm text-slate-400 text-center">No hay trabajadores coincidentes.</p>
          )}
          {visibleWorkers.map(worker => (
            <button
              key={worker.id}
              onClick={() => setSelectedWorkerId(worker.id)}
              className={`w-full p-3 text-left flex items-center gap-3 border-b border-slate-50 dark:border-gray-800 hover:bg-indigo-50 dark:hover:bg-indigo-900/10 transition-colors relative ${selectedWorker?.id === worker.id ? 'bg-indigo-50 dark:bg-indigo-900/20' : ''}`}
            >
              {selectedWorker?.id === worker.id && <div className="absolute left-0 top-0 bottom-0 w-1 bg-indigo-600" />}
              <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center overflow-hidden border border-slate-300 shrink-0">
                {worker.photo
                  ? <img src={worker.photo} alt={worker.name} className="object-cover w-full h-full" />
                  : <span className="font-bold text-slate-500">{worker.name[0] ?? '?'}</span>}
              </div>
              <div className="min-w-0">
                <p className="font-bold text-sm truncate dark:text-gray-200">{worker.name}</p>
                <p className="text-xs text-slate-400">{worker.section}</p>
              </div>
            </button>
          ))}
        </div>
      </Card>

      <div className="flex-1 flex flex-col gap-4 overflow-y-auto">
        <Card className="p-4 flex flex-col sm:flex-row justify-between items-center sticky top-0 z-10 shadow-xs bg-white dark:bg-gray-800 gap-4">
          <div>
            <h2 className="font-black text-xl dark:text-white flex items-center gap-2">
              {selectedWorker ? selectedWorker.name : 'Seleccione un trabajador'}
            </h2>
            {selectedWorker && (
              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <Badge>Jornada {selectedWorker.shift}</Badge>
                {selectedWorker.rotatingShiftCode && (
                  <Badge className="bg-indigo-100 text-indigo-700">Turno {selectedWorker.rotatingShiftCode}</Badge>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2 bg-slate-50 dark:bg-gray-900 p-1 rounded-xl">
              <button onClick={() => changeMonth(-1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg" aria-label="Mes anterior">
                <Icon name="chevronLeft" />
              </button>
              <span className="font-bold min-w-[120px] text-center capitalize text-slate-800 dark:text-white">
                {month.toLocaleDateString('es-ES', { month: 'long' })}
              </span>
              <button onClick={() => changeMonth(1)} className="p-2 hover:bg-white dark:hover:bg-gray-700 rounded-lg" aria-label="Mes siguiente">
                <Icon name="chevronRight" />
              </button>
            </div>
            <div className="flex items-center gap-1 text-xs">
              <button onClick={() => changeYear(-1)} className="px-2 py-1 hover:bg-slate-100 dark:hover:bg-gray-700 rounded" aria-label="Año anterior">◀</button>
              <span className="font-mono font-bold text-slate-600 dark:text-gray-400">{year}</span>
              <button onClick={() => changeYear(1)} className="px-2 py-1 hover:bg-slate-100 dark:hover:bg-gray-700 rounded" aria-label="Año siguiente">▶</button>
            </div>
          </div>
        </Card>

        <div className="grid grid-cols-7 gap-2 sm:gap-3 px-1 pb-4">
          {['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa'].map(day => (
            <div key={day} className="text-center font-bold text-slate-400 uppercase text-xs">{day}</div>
          ))}

          {Array.from({ length: new Date(year, monthIndex, 1).getDay() }).map((_, i) => (
            <div key={`empty-${i}`} />
          ))}

          {days.map(day => {
            const date = new Date(year, monthIndex, day);
            const dateKey = formatDateKey(date);
            const record = selectedWorker ? attendance[selectedWorker.id]?.[dateKey] : undefined;
            const config = record?.status ? STATUS_CONFIG[record.status] : null;
            const cls = record ? classifyAttendanceRecord(record, catalog) : null;
            const daySched = selectedWorker ? resolveWorkerDaySchedule(selectedWorker, dateKey, planning) : null;
            const holidayInfo = daySched?.holiday ?? getOfficialHolidayInfo(dateKey, planning.holidays);
            const holiday = Boolean(holidayInfo);
            const weekend = isWeekend(date);
            const clickable = canEdit && !!selectedWorker;

            return (
              <div
                key={day}
                onClick={() => openModal(dateKey)}
                onKeyDown={event => {
                  if (!clickable) return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openModal(dateKey);
                  }
                }}
                role={clickable ? 'button' : undefined}
                tabIndex={clickable ? 0 : -1}
                title={holidayInfo ? `${holidayInfo.name}${holidayInfo.irrenunciable ? ' (Irrenunciable Ley 19.973)' : ''}` : daySched?.sourceLabel}
                aria-label={`${dateKey}${cls ? `, ${cls.name}` : ''}${holidayInfo ? `, feriado ${holidayInfo.name}` : ''}`}
                className={`aspect-square rounded-xl border flex flex-col items-center justify-center relative group transition-all outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 p-1
                  ${clickable ? 'cursor-pointer hover:shadow-md hover:scale-[1.02]' : ''}
                  ${config
                    ? `${config.style.bg} ${config.style.border}`
                    : holiday
                      ? 'bg-red-50/50 border-red-100 dark:bg-red-900/10 dark:border-red-900/30'
                      : daySched?.isRestDay
                        ? 'bg-teal-50/50 border-teal-200 dark:bg-teal-900/10 dark:border-teal-800'
                        : weekend
                          ? 'bg-slate-50 border-transparent opacity-60 dark:bg-gray-800/50'
                          : 'bg-white border-slate-200 hover:border-indigo-300 dark:bg-gray-800 dark:border-gray-700'}`}
              >
                <span className={`font-black text-base ${holiday ? 'text-red-500' : 'text-slate-700 dark:text-gray-300'}`}>{day}</span>
                {cls && config && (
                  <span className={`text-[9px] font-black uppercase px-1 rounded truncate max-w-full ${config.style.text} ${config.style.bg}`}>
                    {cls.shortCode} · {cls.name}
                  </span>
                )}
                {!cls && holidayInfo && <span className="text-[8px] font-bold text-red-500 uppercase truncate max-w-full">{holidayInfo.name}</span>}
                {!cls && !holidayInfo && daySched?.isRestDay && <span className="text-[8px] font-bold text-teal-600 uppercase">Libre prog.</span>}
              </div>
            );
          })}
        </div>
      </div>
      </div>
      )}

      <BaseModal
        isOpen={isModalOpen}
        onClose={() => { if (!isSaving) setIsModalOpen(false); }}
        title={`Registro diario: ${modalWorker?.name ?? ''} · ${selectedDate ?? ''}`}
        footer={
          modalTab === 'form' ? (
            <div className="flex justify-between w-full">
              <Button
                variant="danger"
                onClick={() => {
                  if (!currentRecord) return;
                  setValidationError(null);
                  setPendingConfirmation({
                    isOpen: true,
                    title: 'Eliminar registro',
                    message: `¿Borrar el registro del ${selectedDate} para ${modalWorker?.name}?`,
                    type: 'danger',
                    action: () => executeSave(null, ''),
                  });
                }}
                disabled={!currentRecord || isSaving || useRange}
              >
                Borrar
              </Button>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setIsModalOpen(false)} disabled={isSaving}>Cancelar</Button>
                <Button onClick={handleSaveAttempt} icon="check" isLoading={isSaving}>Guardar</Button>
              </div>
            </div>
          ) : (
            <div className="flex justify-end w-full">
              <Button variant="secondary" onClick={() => setIsModalOpen(false)}>Cerrar</Button>
            </div>
          )
        }
      >
        <div className="space-y-4">
          {/* Sub-tabs: Formulario / Historial de cambios */}
          <div className="flex justify-between items-center gap-2 pb-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setModalTab('form')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${modalTab === 'form' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}`}
              >
                Registro y Novedad
              </button>
              <button
                type="button"
                onClick={() => setModalTab('history')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${modalTab === 'history' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}`}
              >
                Historial de cambios ({cellHistory.length})
              </button>
            </div>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Responsable: <strong className="text-slate-800 dark:text-gray-100">{user?.name} ({user?.username})</strong>
            </span>
          </div>
          <div className="divider-fade" />

          {modalTab === 'history' ? (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {isLoadingHistory ? (
                <p className="text-xs text-slate-400 text-center py-6">Cargando historial…</p>
              ) : cellHistory.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-6">Sin movimientos registrados para esta fecha.</p>
              ) : (
                cellHistory.map(h => (
                  <div key={h.id} className="p-3 rounded-xl border border-slate-100 dark:border-gray-700 bg-slate-50/70 dark:bg-gray-900/40 text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <Badge className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200">{h.action} · {h.source}</Badge>
                      <span className="text-[11px] text-slate-400">{new Date(h.changedAt).toLocaleString('es-CL')}</span>
                    </div>
                    <div className="text-slate-700 dark:text-gray-200">
                      {h.previousTypeCode || h.previousStatus ? `${h.previousTypeCode ?? h.previousStatus} → ` : ''}
                      <strong>{h.newTypeCode ?? h.newStatus ?? 'ELIMINADO'}</strong>
                      {h.section ? ` · Sección: ${h.section}` : ''}
                    </div>
                    {(h.newReason || h.newComment || h.newDocumentRef) && (
                      <div className="text-[11px] text-slate-500">
                        {h.newReason ? `Motivo: ${h.newReason} ` : ''}
                        {h.newComment ? `Obs: ${h.newComment} ` : ''}
                        {h.newDocumentRef ? `Doc: ${h.newDocumentRef}` : ''}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">Por: {h.changedBy ?? 'sistema'}</div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              {/* Datos del trabajador auto-cargados */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 dark:bg-gray-900/50 border border-slate-200 dark:border-gray-700 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Trabajador</span>
                  <span className="font-bold dark:text-white">{modalWorker?.name}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">RUT / ID</span>
                  <span className="font-mono font-semibold dark:text-gray-200">{modalWorker?.rut}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Sección ({modalSection === modalWorker?.section ? 'BD auto' : 'manual'})</span>
                  <select
                    aria-label="Sección del registro"
                    value={modalSection}
                    onChange={e => setModalSection(e.target.value)}
                    className="w-full mt-0.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-xs font-semibold"
                  >
                    {sections.map(sec => <option key={sec} value={sec}>{sec}</option>)}
                    {modalSection && !sections.includes(modalSection) && <option value={modalSection}>{modalSection}</option>}
                  </select>
                </div>
              </div>

              {/* Contexto automático de programación laboral y feriado */}
              {modalDaySchedule && (
                <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-indigo-900 dark:text-indigo-200">
                      Programación: {SCHEDULE_LABELS[modalDaySchedule.effectiveSchedule]} ({modalDaySchedule.scheduleWindowText.match(/\(([^)]+)\)/)?.[1] ?? `${modalScheduledStart}–${modalScheduledEnd}`}{modalDaySchedule.crossesMidnight ? ' · Cruce medianoche +1 día' : ''})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {modalDaySchedule.effectiveShift && (
                        <Badge className="bg-indigo-100 text-indigo-700">Turno {modalDaySchedule.effectiveShift}</Badge>
                      )}
                      <Badge className={modalDaySchedule.isRestDay ? 'bg-teal-100 text-teal-800' : 'bg-emerald-100 text-emerald-700'}>
                        {modalDaySchedule.isRestDay ? 'Descanso programado (LIB)' : `Día laboral (${modalDaySchedule.scheduledHours} hrs prog.)`}
                      </Badge>
                    </div>
                  </div>
                  {modalDaySchedule.holiday && (
                    <div className="font-semibold text-red-600 dark:text-red-300">
                      Feriado Oficial: {modalDaySchedule.holiday.name} ({modalDaySchedule.holiday.holidayType} · {modalDaySchedule.holiday.territorialScope})
                      {modalDaySchedule.holiday.irrenunciable && ' · IRRENUNCIABLE (Ley N° 19.973)'}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500">Origen: {modalDaySchedule.sourceLabel} · Fecha laboral de referencia: {selectedDate}</div>
                </div>
              )}

              {validationWarning && <div className="p-3 bg-amber-50 text-amber-800 text-xs font-bold rounded-xl border border-amber-200">{validationWarning}</div>}
              {scheduleCheck.requiresExceptionAuth && (
                <label className="flex items-center gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-xs font-bold text-red-700 dark:text-red-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={modalExceptionAuthAck}
                    onChange={e => { setModalExceptionAuthAck(e.target.checked); setValidationError(null); }}
                  />
                  Confirmo excepción/autorización explícita para registrar inasistencia en día libre/feriado.
                </label>
              )}
              {validationError && <div className="p-3 bg-red-50 text-red-600 text-xs font-bold rounded-xl border border-red-200">{validationError}</div>}

              {/* Catálogo centralizado oficial */}
              <div>
                <span className="text-[11px] font-bold uppercase text-slate-500 mb-2 block">Código oficial de asistencia o novedad</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                  {activeCatalog.map(item => {
                    const selected = modalTypeCode === item.code && draftStatus !== null;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => {
                          setModalTypeCode(item.code);
                          setDraftStatus(item.baseStatus);
                          setValidationError(null);
                        }}
                        aria-pressed={selected}
                        className={`p-2.5 rounded-xl border-2 text-left flex items-center gap-2 transition-all ${selected ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-900/30 ring-2 ring-indigo-500/40' : 'border-slate-100 dark:border-gray-700 hover:bg-slate-50 dark:hover:bg-gray-700'}`}
                      >
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-black text-white shrink-0" style={{ backgroundColor: item.color }}>
                          {item.shortCode}
                        </span>
                        <span className="font-bold text-xs dark:text-gray-200 leading-tight">{item.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Campos contextuales según código oficial seleccionado */}
              {modalTypeCode === 'PP' && (
                <div className="p-3 rounded-xl bg-teal-50/60 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 space-y-2 text-xs">
                  <div className="font-bold text-teal-800 dark:text-teal-200">Detalle PP (Presente con retiro anticipado / salida con permiso)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Entrada</span><input type="time" value={modalActualStart} onChange={e => setModalActualStart(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Salida real</span><input type="time" value={modalActualEnd} onChange={e => setModalActualEnd(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Término prog.</span><input type="time" value={modalScheduledEnd} onChange={e => setModalScheduledEnd(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Modalidad</span>
                      <select value={modalExitMode} onChange={e => setModalExitMode(e.target.value as 'EARLY_EXIT' | 'TEMPORARY_EXIT')} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-bold">
                        <option value="EARLY_EXIT">Retiro anticipado</option>
                        <option value="TEMPORARY_EXIT">Salida temporal c/regreso</option>
                      </select>
                    </label>
                  </div>
                  <input type="text" value={modalAuthorizedBy} onChange={e => setModalAuthorizedBy(e.target.value)} placeholder="Autorizado por..." className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" />
                </div>
              )}

              {modalTypeCode === 'AT' && (
                <div className="p-3 rounded-xl bg-orange-50/60 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 space-y-2 text-xs">
                  <div className="font-bold text-orange-800 dark:text-orange-200">
                    Detalle AT (Atrasado){modalScheduledStart && modalActualStart ? ` · Atraso calculado: ${diffMinutesClock(modalScheduledStart, modalActualStart, Boolean(modalDaySchedule?.crossesMidnight)) ?? 0} min` : ''}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Entrada programada</span><input type="time" value={modalScheduledStart} onChange={e => setModalScheduledStart(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Entrada real</span><input type="time" value={modalActualStart} onChange={e => setModalActualStart(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Autorizado por (opc.)</span><input type="text" value={modalAuthorizedBy} onChange={e => setModalAuthorizedBy(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                  </div>
                </div>
              )}

              {modalTypeCode === 'AC' && (
                <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Quién informó el aviso</span><input type="text" value={modalNotifiedBy} onChange={e => setModalNotifiedBy(e.target.value)} placeholder="Ej: Trabajador vía llamada/WhatsApp" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                  <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Fecha / hora del aviso</span><input type="text" value={modalNotifiedAt} onChange={e => setModalNotifiedAt(e.target.value)} placeholder="Ej: 07:10 hrs" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                </div>
              )}

              {['LIC', 'VAC', 'PE'].includes(modalTypeCode) && (
                <div className="p-3 rounded-xl bg-purple-50/60 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Fecha término período ({modalTypeCode})</span><input type="date" min={selectedDate ?? undefined} value={modalPeriodEndDate} onChange={e => setModalPeriodEndDate(e.target.value)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                  <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Responsable autorización</span><input type="text" value={modalAuthorizedBy} onChange={e => setModalAuthorizedBy(e.target.value)} placeholder="Jefatura / RRHH" className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                  {modalTypeCode === 'LIC' && <p className="sm:col-span-2 text-[11px] text-pink-700 dark:text-pink-300 font-semibold">Licencia médica confidencial: restringida al rol autorizado; L/C y L se normalizan a LIC.</p>}
                </div>
              )}

              {modalTypeCode === 'PC' && (
                <div className="p-3 rounded-xl bg-indigo-50/60 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 space-y-2 text-xs">
                  <div className="font-bold text-indigo-800 dark:text-indigo-200">Acuerdo de Pacto Compensatorio (PC — nunca se auto-convierte en LIB ni inasistencia)</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Fecha acuerdo</span><input type="date" value={modalPcAgreementDate} onChange={e => setModalPcAgreementDate(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Fecha compensación</span><input type="date" value={modalPcCompensationDate} onChange={e => setModalPcCompensationDate(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Horas pactadas</span><input type="number" step="0.5" min="0" value={modalPcAgreedHours} onChange={e => setModalPcAgreedHours(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Período relacionado</span><input type="text" value={modalPcCompensablePeriod} onChange={e => setModalPcCompensablePeriod(e.target.value)} placeholder="Ej: Nov 2026" className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Estado cumplimiento</span>
                      <select value={modalPcStatus} onChange={e => setModalPcStatus(e.target.value as 'PENDIENTE' | 'PARCIAL' | 'CUMPLIDO' | 'ANULADO')} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white font-bold">
                        <option value="PENDIENTE">Pendiente</option>
                        <option value="PARCIAL">Parcial</option>
                        <option value="CUMPLIDO">Cumplido</option>
                        <option value="ANULADO">Anulado</option>
                      </select>
                    </label>
                    <label className="block"><span className="text-[10px] font-bold text-slate-500 dark:text-gray-400">Autorizó</span><input type="text" value={modalAuthorizedBy} onChange={e => setModalAuthorizedBy(e.target.value)} className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" /></label>
                  </div>
                  <input type="text" value={modalPcConditions} onChange={e => setModalPcConditions(e.target.value)} placeholder="Condiciones del acuerdo compensatorio (Art. 32 / Ley laboral)..." className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white" />
                </div>
              )}

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-900/50 border border-slate-200 dark:border-gray-700 space-y-2">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-gray-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRange}
                    onChange={e => setUseRange(e.target.checked)}
                  />
                  Aplicar a un rango de fechas (vacaciones, licencias, permisos)
                </label>
                {useRange && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <label className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                      Hasta:
                      <input
                        type="date"
                        min={selectedDate ?? undefined}
                        value={rangeEndDate}
                        onChange={e => setRangeEndDate(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 dark:text-white text-xs"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-500 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipOffDays}
                        onChange={e => setSkipOffDays(e.target.checked)}
                      />
                      Omitir fines de semana y feriados
                    </label>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="attendance-reason" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">
                    Motivo {selectedCatalogItem?.requiresReason && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="attendance-reason"
                    type="text"
                    list="attendance-reasons-list"
                    value={modalReason}
                    onChange={e => { setModalReason(e.target.value); setValidationError(null); }}
                    placeholder="Ej. Control médico, permiso sindical, turno..."
                    className="w-full px-3 py-2 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                  <datalist id="attendance-reasons-list">
                    {effectiveReasons.map(r => <option key={r} value={r} />)}
                  </datalist>
                </div>
                <div>
                  <label htmlFor="attendance-doc" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">
                    Documento justificativo {selectedCatalogItem?.requiresDocument && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    id="attendance-doc"
                    type="text"
                    value={modalDocumentRef}
                    onChange={e => { setModalDocumentRef(e.target.value); setValidationError(null); }}
                    placeholder="Ej. Folio IST #4821, Lic. Médica..."
                    className="w-full px-3 py-2 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="attendance-comment" className="text-xs font-bold text-slate-500 dark:text-gray-400 uppercase mb-1 block">Observaciones</label>
                <textarea
                  id="attendance-comment"
                  className="w-full p-3 border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-xl text-xs focus:ring-2 focus:ring-indigo-500 outline-none resize-none h-20"
                  placeholder="Detalle adicional (horario de retiro/atraso, autorización, etc.)…"
                  maxLength={APP_CONFIG.limits.maxCommentLength}
                  value={comment}
                  onChange={event => { setComment(event.target.value); setValidationError(null); }}
                />
                <p className="text-[10px] text-slate-400 text-right">{comment.length}/{APP_CONFIG.limits.maxCommentLength}</p>
              </div>
            </>
          )}
        </div>
      </BaseModal>
    </div>
  );
};
