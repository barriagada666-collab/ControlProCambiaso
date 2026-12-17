import React, { useEffect, useMemo, useState } from 'react';
import { Badge, BaseModal, Button, Card, ConfirmationModal, Input } from '../../components/common/UiComponents';
import { useApp } from '../../context/AppContext';
import {
  ChileanHolidayType,
  HolidayWorkMode,
  RotatingShiftCode,
  SectionHolidayPolicy,
  UserRole,
  WeeklyScheduleMatrix,
  WorkScheduleCode,
  WorkScheduleConfig,
} from '../../types/domain';
import {
  calculateScheduleDuration,
  DAY_OF_WEEK_LABELS,
  DEFAULT_WORK_SCHEDULES,
  deriveHolidaySchedules,
  getInitialSectionPreset,
  ROTATING_SHIFT_CODES,
  SCHEDULE_LABELS,
  validateSectionMatrixContradictions,
} from '../../utils/scheduleEngine';
import { getOfficialHolidayInfo } from '../../utils/holidaysUtils';
import { formatDateKey } from '../../utils/dateUtils';
import { getSectionBadgeStyle, getSectionColor } from '../../utils/sectionColors';

interface NotifyProps {
  showToast: (msg: string, type?: 'success' | 'error') => void;
}

const cloneMatrix = (m: WeeklyScheduleMatrix): WeeklyScheduleMatrix => ({
  '0': { ...m['0'] },
  '1': { ...m['1'] },
  '2': { ...m['2'] },
  '3': { ...m['3'] },
  '4': { ...m['4'] },
  '5': { ...m['5'] },
  '6': { ...m['6'] },
});

const HOLIDAY_MODE_LABELS: Record<HolidayWorkMode, string> = {
  NO_WORK: 'No trabaja en feriados (Descanso)',
  MORNING_ONLY: 'Solo Jornada Mañana',
  MORNING_AFTERNOON: 'Mañana y Tarde',
  ALL_SHIFTS: 'Mañana, Tarde y Noche',
  WORK_ALL: 'Todas las jornadas',
  CUSTOM: 'Combinación personalizada',
};

// =========================================================================
// 1. MATRIZ SEMANAL POR SECCIÓN (MANTENEDORES -> JORNADAS Y TURNOS)
// =========================================================================
export const SectionScheduleMatrixTab: React.FC<NotifyProps> = ({ showToast }) => {
  const {
    user,
    sections,
    sectionItems,
    planning,
    saveSectionSchedule,
    copySectionSchedule,
  } = useApp();
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const [selectedSection, setSelectedSection] = useState<string>(sections[0] ?? 'Sellado');
  const [matrix, setMatrix] = useState<WeeklyScheduleMatrix>(() => getInitialSectionPreset(sections[0] ?? 'Sellado').weeklyMatrix);
  const [holidayPolicy, setHolidayPolicy] = useState<SectionHolidayPolicy>(() => getInitialSectionPreset(sections[0] ?? 'Sellado').holidayPolicy);
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [notes, setNotes] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [clipboardMatrix, setClipboardMatrix] = useState<{ matrix: WeeklyScheduleMatrix; holidayPolicy: SectionHolidayPolicy } | null>(null);
  const [copySourceSection, setCopySourceSection] = useState('');
  const [previewMonth, setPreviewMonth] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
  const [showPreview, setShowPreview] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);

  useEffect(() => {
    if (!sections.includes(selectedSection) && sections[0]) {
      setSelectedSection(sections[0]);
    }
  }, [sections, selectedSection]);

  useEffect(() => {
    const existing = planning.sectionSchedules.find(
      s => s.sectionName.toLowerCase() === selectedSection.toLowerCase()
    );
    if (existing) {
      setMatrix(cloneMatrix(existing.weeklyMatrix));
      setHolidayPolicy({ ...existing.holidayPolicy });
      setValidFrom(existing.validFrom ?? '');
      setValidTo(existing.validTo ?? '');
      setNotes(existing.notes ?? '');
    } else {
      const preset = getInitialSectionPreset(selectedSection);
      setMatrix(cloneMatrix(preset.weeklyMatrix));
      setHolidayPolicy({ ...preset.holidayPolicy });
      setValidFrom('');
      setValidTo('');
      setNotes('');
    }
    setChangeReason('');
  }, [selectedSection, planning.sectionSchedules]);

  const contradictions = useMemo(() => validateSectionMatrixContradictions(matrix), [matrix]);
  const secColor = getSectionColor(selectedSection, sectionItems);

  const toggleShiftCell = (dayKey: keyof WeeklyScheduleMatrix, field: 'morning' | 'afternoon' | 'night') => {
    setMatrix(prev => {
      const next = cloneMatrix(prev);
      const cell = { ...next[dayKey], [field]: !next[dayKey][field] };
      if (cell.morning || cell.afternoon || cell.night) cell.isRestDay = false;
      next[dayKey] = cell;
      return next;
    });
  };

  const toggleRestDay = (dayKey: keyof WeeklyScheduleMatrix) => {
    setMatrix(prev => {
      const next = cloneMatrix(prev);
      const nextRest = !next[dayKey].isRestDay;
      next[dayKey] = nextRest
        ? { morning: false, afternoon: false, night: false, isRestDay: true }
        : { ...next[dayKey], morning: true, isRestDay: false };
      return next;
    });
  };

  const selectAllDaysAndShifts = () => {
    const next = cloneMatrix(matrix);
    DAY_OF_WEEK_LABELS.forEach(d => {
      next[d.key] = { morning: true, afternoon: true, night: true, isRestDay: false };
    });
    setMatrix(next);
  };

  const disableAllShifts = () => {
    const next = cloneMatrix(matrix);
    DAY_OF_WEEK_LABELS.forEach(d => {
      next[d.key] = { morning: false, afternoon: false, night: false, isRestDay: true };
    });
    setMatrix(next);
  };

  const restoreSaved = () => {
    const existing = planning.sectionSchedules.find(
      s => s.sectionName.toLowerCase() === selectedSection.toLowerCase()
    );
    const src = existing ?? { ...getInitialSectionPreset(selectedSection), validFrom: null, validTo: null, notes: '' };
    setMatrix(cloneMatrix(src.weeklyMatrix));
    setHolidayPolicy({ ...src.holidayPolicy });
    setValidFrom(src.validFrom ?? '');
    setValidTo(src.validTo ?? '');
    setNotes(src.notes ?? '');
    showToast('Configuración restaurada al último estado guardado', 'success');
  };

  const restoreInitialPreset = () => {
    const preset = getInitialSectionPreset(selectedSection);
    setMatrix(cloneMatrix(preset.weeklyMatrix));
    setHolidayPolicy({ ...preset.holidayPolicy });
    showToast(`Preset inicial aplicado en vista previa para ${selectedSection} (pulsa Guardar para persistir)`, 'success');
  };

  const handleConfirmSave = async () => {
    if (validFrom && validTo && validTo < validFrom) {
      setConfirmSave(false);
      showToast('La vigencia hasta no puede ser anterior a la vigencia desde.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await saveSectionSchedule(selectedSection, {
        weeklyMatrix: matrix,
        holidayPolicy,
        validFrom: validFrom || null,
        validTo: validTo || null,
        active: true,
        notes: notes.trim() || undefined,
        reason: changeReason.trim() || undefined,
      });
      if (res.ok) {
        const warnNote = res.warnings.length > 0 ? ` (${res.warnings.join(' · ')})` : '';
        showToast(`Programación de ${selectedSection} guardada${warnNote}`, 'success');
        setChangeReason('');
        setConfirmSave(false);
      } else {
        showToast('No se pudo guardar la programación de la sección.', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const previewDays = useMemo(() => {
    const [y, m] = previewMonth.split('-').map(Number);
    if (!y || !m) return [];
    const total = new Date(y, m, 0).getDate();
    return Array.from({ length: total }, (_, idx) => new Date(y, m - 1, idx + 1));
  }, [previewMonth]);

  return (
    <div className="space-y-5">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Sección operativa</label>
              <select
                value={selectedSection}
                onChange={e => setSelectedSection(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
              >
                {sections.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            <span className="px-3 py-1 rounded-full text-xs font-black border mt-4" style={getSectionBadgeStyle(secColor)}>
              {selectedSection}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={copySourceSection}
              onChange={e => setCopySourceSection(e.target.value)}
              className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold dark:text-white"
            >
              <option value="">Copiar desde otra sección…</option>
              {sections.filter(s => s !== selectedSection).map(s => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <Button
              size="sm"
              variant="secondary"
              isLoading={copying}
              disabled={!copySourceSection || !canEdit || copying || saving}
              onClick={async () => {
                if (!copySourceSection || copying) return;
                setCopying(true);
                try {
                  const ok = await copySectionSchedule(selectedSection, copySourceSection);
                  showToast(
                    ok
                      ? `Configuración copiada desde ${copySourceSection} hacia ${selectedSection} (independiente)`
                      : `No se pudo clonar la matriz de ${copySourceSection}.`,
                    ok ? 'success' : 'error'
                  );
                } finally {
                  setCopying(false);
                }
              }}
            >
              Clonar matriz
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!canEdit} onClick={selectAllDaysAndShifts}>
            Seleccionar todos los días
          </Button>
          <Button size="sm" variant="secondary" disabled={!canEdit} onClick={disableAllShifts}>
            Desactivar todas las jornadas
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setClipboardMatrix({ matrix: cloneMatrix(matrix), holidayPolicy: { ...holidayPolicy } });
              showToast('Matriz copiada al portapapeles interno', 'success');
            }}
          >
            Copiar config
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!clipboardMatrix || !canEdit}
            onClick={() => {
              if (!clipboardMatrix) return;
              setMatrix(cloneMatrix(clipboardMatrix.matrix));
              setHolidayPolicy({ ...clipboardMatrix.holidayPolicy });
              showToast('Configuración pegada en la sección actual', 'success');
            }}
          >
            Pegar config
          </Button>
          <Button size="sm" variant="ghost" onClick={restoreSaved}>Cancelar cambios</Button>
          <Button size="sm" variant="ghost" disabled={!canEdit} onClick={restoreInitialPreset}>Preset inicial</Button>
          <Button size="sm" variant="soft" icon="calendar" onClick={() => setShowPreview(v => !v)}>
            {showPreview ? 'Ocultar calendario' : 'Previsualizar calendario'}
          </Button>
        </div>

        {contradictions.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-300 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 space-y-1">
            <div className="font-bold">Advertencias de consistencia en la matriz semanal:</div>
            <ul className="list-disc pl-5">
              {contradictions.map(w => <li key={w}>{w}</li>)}
            </ul>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs border border-slate-200 dark:border-gray-700 rounded-xl overflow-hidden">
            <thead className="bg-slate-50 dark:bg-gray-900 text-slate-600 dark:text-gray-300 uppercase font-bold">
              <tr>
                <th className="p-3 text-left">Día</th>
                <th className="p-3 text-center">Mañana</th>
                <th className="p-3 text-center">Tarde</th>
                <th className="p-3 text-center">Noche</th>
                <th className="p-3 text-center">Tipo de día</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {DAY_OF_WEEK_LABELS.map(d => {
                const cell = matrix[d.key];
                return (
                  <tr key={d.key} className={cell.isRestDay ? 'bg-teal-50/40 dark:bg-teal-900/10' : 'bg-white dark:bg-gray-800'}>
                    <td className="p-3 font-bold text-slate-800 dark:text-white">{d.label}</td>
                    {(['morning', 'afternoon', 'night'] as const).map(slot => {
                      const active = cell[slot];
                      return (
                        <td key={slot} className="p-2 text-center">
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() => toggleShiftCell(d.key, slot)}
                            className={`px-3 py-1.5 rounded-lg font-bold transition-all min-w-[92px] ${
                              active
                                ? 'bg-indigo-600 text-white shadow-xs'
                                : 'bg-slate-100 dark:bg-gray-700 text-slate-500 dark:text-gray-300 hover:bg-slate-200'
                            }`}
                          >
                            {active ? 'Activo' : 'Inactivo'}
                          </button>
                        </td>
                      );
                    })}
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleRestDay(d.key)}
                        className={`px-3 py-1.5 rounded-lg font-black ${
                          cell.isRestDay
                            ? 'bg-teal-600 text-white'
                            : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                        }`}
                      >
                        {cell.isRestDay ? 'Descanso (LIB)' : 'Día laboral'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Política en feriados oficiales</label>
            <select
              disabled={!canEdit}
              value={holidayPolicy.mode}
              onChange={e => {
                const mode = e.target.value as HolidayWorkMode;
                setHolidayPolicy(prev => ({
                  ...prev,
                  mode,
                  morning: mode === 'WORK_ALL' || mode === 'ALL_SHIFTS' || mode === 'MORNING_ONLY' || mode === 'MORNING_AFTERNOON' ? true : mode === 'NO_WORK' ? false : prev.morning,
                  afternoon: mode === 'WORK_ALL' || mode === 'ALL_SHIFTS' || mode === 'MORNING_AFTERNOON' ? true : mode === 'NO_WORK' || mode === 'MORNING_ONLY' ? false : prev.afternoon,
                  night: mode === 'WORK_ALL' || mode === 'ALL_SHIFTS' ? true : mode === 'NO_WORK' || mode === 'MORNING_ONLY' || mode === 'MORNING_AFTERNOON' ? false : prev.night,
                }));
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-xs font-bold"
            >
              {(Object.keys(HOLIDAY_MODE_LABELS) as HolidayWorkMode[]).map(m => (
                <option key={m} value={m}>{HOLIDAY_MODE_LABELS[m]}</option>
              ))}
            </select>
            {holidayPolicy.mode === 'CUSTOM' && (
              <div className="flex flex-wrap gap-3 mt-2 text-xs">
                {(['morning', 'afternoon', 'night'] as const).map(k => (
                  <label key={k} className="flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={holidayPolicy[k]}
                      onChange={e => setHolidayPolicy(prev => ({ ...prev, [k]: e.target.checked }))}
                    />
                    {k === 'morning' ? 'Mañana' : k === 'afternoon' ? 'Tarde' : 'Noche'}
                  </label>
                ))}
              </div>
            )}
          </div>
          <Input label="Vigencia desde" type="date" disabled={!canEdit} value={validFrom} onChange={e => setValidFrom(e.target.value)} />
          <Input label="Vigencia hasta" type="date" disabled={!canEdit} value={validTo} onChange={e => setValidTo(e.target.value)} />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input
            label="Notas operativas de la sección"
            disabled={!canEdit}
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Ej: Turnos especiales o exclusiones"
          />
          <Input
            label="Motivo de modificación (auditoría)"
            disabled={!canEdit}
            value={changeReason}
            onChange={e => setChangeReason(e.target.value)}
            placeholder="Ej: Habilitación de noche por demanda de temporada"
          />
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <Button
              icon="check"
              isLoading={saving}
              disabled={saving || copying}
              onClick={() => {
                if (validFrom && validTo && validTo < validFrom) {
                  showToast('La vigencia hasta no puede ser anterior a la vigencia desde.', 'error');
                  return;
                }
                setConfirmSave(true);
              }}
            >
              Guardar configuración de {selectedSection}
            </Button>
          </div>
        )}
      </Card>

      {showPreview && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-sm dark:text-white">Vista previa mensual — {selectedSection}</h4>
            <input
              type="month"
              value={previewMonth}
              onChange={e => setPreviewMonth(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
            />
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-[11px]">
            {previewDays.map(d => {
              const dk = formatDateKey(d);
              const dow = String(d.getDay()) as keyof WeeklyScheduleMatrix;
              const cell = matrix[dow];
              const hol = getOfficialHolidayInfo(dk, planning.holidays);
              const holidayScheds = hol ? deriveHolidaySchedules(holidayPolicy) : [];
              const works = hol ? holidayScheds.length > 0 : !cell.isRestDay && (cell.morning || cell.afternoon || cell.night);
              return (
                <div
                  key={dk}
                  className={`p-2 rounded-lg border text-center ${
                    hol
                      ? 'bg-red-50 border-red-200 text-red-700 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'
                      : works
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-200'
                        : 'bg-teal-50 border-teal-200 text-teal-800 dark:bg-teal-900/20 dark:border-teal-800 dark:text-teal-200'
                  }`}
                >
                  <div className="font-black">{d.getDate()}</div>
                  <div className="truncate font-semibold">
                    {hol ? (holidayScheds.length > 0 ? `Fer. ${holidayScheds.join('/')}` : 'Feriado LIB') : works ? [cell.morning && 'M', cell.afternoon && 'T', cell.night && 'N'].filter(Boolean).join('/') : 'LIB'}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <ConfirmationModal
        isOpen={confirmSave}
        title={`Confirmar cambios en ${selectedSection}`}
        message={
          contradictions.length > 0
            ? `Hay ${contradictions.length} advertencia(s) en la matriz: ${contradictions[0]}. ¿Confirmas guardar de todos modos?`
            : `¿Confirmas guardar la programación semanal y política de feriados para "${selectedSection}"?`
        }
        type={contradictions.length > 0 ? 'warning' : 'info'}
        isLoading={saving}
        onCancel={() => { if (!saving) setConfirmSave(false); }}
        onConfirm={() => void handleConfirmSave()}
      />
    </div>
  );
};

// =========================================================================
// 2. JORNADAS LABORALES (MAÑANA / TARDE / NOCHE + CRUCE DE MEDIANOCHE)
// =========================================================================
export const WorkSchedulesTab: React.FC<NotifyProps> = ({ showToast }) => {
  const { user, planning, updateWorkSchedule } = useApp();
  const isAdmin = user?.role === UserRole.ADMIN;
  const canEdit = isAdmin || user?.role === UserRole.SUPERVISOR;

  const baseList = planning.workSchedules.length > 0 ? planning.workSchedules : DEFAULT_WORK_SCHEDULES;
  const [drafts, setDrafts] = useState<Record<WorkScheduleCode, WorkScheduleConfig>>(() => {
    const map = {} as Record<WorkScheduleCode, WorkScheduleConfig>;
    baseList.forEach(s => { map[s.code] = { ...s }; });
    return map;
  });
  const [reasonByCode, setReasonByCode] = useState<Record<string, string>>({});
  const [confirmCode, setConfirmCode] = useState<WorkScheduleCode | null>(null);
  const [savingCode, setSavingCode] = useState<WorkScheduleCode | null>(null);

  useEffect(() => {
    const list = planning.workSchedules.length > 0 ? planning.workSchedules : DEFAULT_WORK_SCHEDULES;
    const map = {} as Record<WorkScheduleCode, WorkScheduleConfig>;
    list.forEach(s => { map[s.code] = { ...s }; });
    setDrafts(map);
  }, [planning.workSchedules]);

  const handleSave = async (code: WorkScheduleCode) => {
    const d = drafts[code];
    if (!d) return;
    if (d.validFrom && d.validTo && d.validTo < d.validFrom) {
      setConfirmCode(null);
      showToast('La vigencia hasta no puede ser anterior a la vigencia desde.', 'error');
      return;
    }
    setSavingCode(code);
    try {
      const ok = await updateWorkSchedule(code, {
        startTime: d.startTime,
        endTime: d.endTime,
        enabled: d.enabled,
        color: d.color,
        validFrom: d.validFrom,
        validTo: d.validTo,
        reason: reasonByCode[code]?.trim() || undefined,
      });
      if (ok) {
        showToast(`Jornada ${SCHEDULE_LABELS[code]} actualizada`, 'success');
        setConfirmCode(null);
      } else {
        showToast('Error actualizando jornada.', 'error');
      }
    } finally {
      setSavingCode(null);
    }
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
      {(['MANANA', 'TARDE', 'NOCHE'] as WorkScheduleCode[]).map(code => {
        const d = drafts[code];
        if (!d) return null;
        const calc = calculateScheduleDuration(d.startTime, d.endTime);
        return (
          <Card key={code} className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: d.color }} />
                <div>
                  <h3 className="font-black text-base dark:text-white">{SCHEDULE_LABELS[code]}</h3>
                  <span className="text-[11px] font-mono text-slate-400">{code}</span>
                </div>
              </div>
              <Badge className={calc.crossesMidnight ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}>
                {calc.crossesMidnight ? 'Cruza medianoche (+1 día)' : 'Mismo día'}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Hora inicio"
                type="time"
                disabled={!canEdit}
                value={d.startTime}
                onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, startTime: e.target.value } }))}
              />
              <Input
                label="Hora término"
                type="time"
                disabled={!canEdit}
                value={d.endTime}
                onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, endTime: e.target.value } }))}
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-900/40 text-xs flex justify-between items-center">
              <span className="text-slate-500">Duración programada:</span>
              <span className="font-black dark:text-white">
                {Math.round((calc.durationMinutes / 60) * 100) / 100} hrs ({calc.durationMinutes} min)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Vigencia desde"
                type="date"
                disabled={!canEdit}
                value={d.validFrom ?? ''}
                onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, validFrom: e.target.value || null } }))}
              />
              <Input
                label="Vigencia hasta"
                type="date"
                disabled={!canEdit}
                value={d.validTo ?? ''}
                onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, validTo: e.target.value || null } }))}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={d.enabled}
                  onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, enabled: e.target.checked } }))}
                />
                Jornada habilitada
              </label>
              <input
                type="color"
                disabled={!canEdit}
                value={d.color}
                onChange={e => setDrafts(prev => ({ ...prev, [code]: { ...d, color: e.target.value } }))}
                className="w-9 h-8 rounded border border-slate-200 cursor-pointer"
                aria-label={`Color jornada ${SCHEDULE_LABELS[code]}`}
              />
            </div>

            <Input
              label="Motivo cambio"
              disabled={!canEdit}
              value={reasonByCode[code] ?? ''}
              onChange={e => setReasonByCode(prev => ({ ...prev, [code]: e.target.value }))}
              placeholder="Ej: Ajuste de cambio de turno"
            />

            {canEdit && (
              <Button className="w-full" size="sm" onClick={() => setConfirmCode(code)}>
                Guardar Jornada {SCHEDULE_LABELS[code]}
              </Button>
            )}
          </Card>
        );
      })}

      <ConfirmationModal
        isOpen={Boolean(confirmCode)}
        title="Confirmar cambio de jornada"
        message={confirmCode ? `¿Guardar horario actualizado para jornada ${SCHEDULE_LABELS[confirmCode]}?` : ''}
        isLoading={Boolean(savingCode)}
        onCancel={() => { if (!savingCode) setConfirmCode(null); }}
        onConfirm={() => confirmCode && void handleSave(confirmCode)}
      />
    </div>
  );
};

// =========================================================================
// 3. TURNOS ROTATIVOS A, B, C, D POR SECCIÓN (PROHIBIDO TOD)
// =========================================================================
export const ShiftsConfigTab: React.FC<NotifyProps> = ({ showToast }) => {
  const { user, workers, sections, planning, saveShiftConfig } = useApp();
  const canEdit = user?.role === UserRole.ADMIN || user?.role === UserRole.SUPERVISOR;

  const [section, setSection] = useState(sections[0] ?? 'Extrusión');
  const [shiftCode, setShiftCode] = useState<RotatingShiftCode>('A');
  const [name, setName] = useState('Turno A');
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [allowedSchedules, setAllowedSchedules] = useState<WorkScheduleCode[]>(['MANANA']);
  const [cycleDays, setCycleDays] = useState(7);
  const [workDaysCount, setWorkDaysCount] = useState(5);
  const [restDaysCount, setRestDaysCount] = useState(2);
  const [sequenceText, setSequenceText] = useState('MANANA,MANANA,MANANA,MANANA,MANANA,LIB,LIB');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [active, setActive] = useState(true);
  const [savingShift, setSavingShift] = useState(false);
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    const existing = planning.shiftConfigs.find(
      s => s.sectionName.toLowerCase() === section.toLowerCase() && s.shiftCode === shiftCode
    );
    if (existing) {
      setName(existing.name);
      setWorkingDays(existing.workingDays);
      setAllowedSchedules(existing.allowedSchedules);
      setCycleDays(existing.rotationCycle.cycleDays);
      setWorkDaysCount(existing.rotationCycle.workDaysCount);
      setRestDaysCount(existing.rotationCycle.restDaysCount);
      setSequenceText(existing.rotationCycle.sequence.join(','));
      setValidFrom(existing.validFrom ?? '');
      setValidTo(existing.validTo ?? '');
      setActive(existing.active);
      setNotes(existing.notes ?? '');
    } else {
      setName(`Turno ${shiftCode}`);
      setWorkingDays([1, 2, 3, 4, 5]);
      setAllowedSchedules(['MANANA']);
      setCycleDays(7);
      setWorkDaysCount(5);
      setRestDaysCount(2);
      setSequenceText('MANANA,MANANA,MANANA,MANANA,MANANA,LIB,LIB');
      setValidFrom('');
      setValidTo('');
      setActive(true);
      setNotes('');
    }
    setReason('');
  }, [section, shiftCode, planning.shiftConfigs]);

  const assignedWorkers = useMemo(
    () => workers.filter(w => w.active && w.section.toLowerCase() === section.toLowerCase() && w.rotatingShiftCode === shiftCode),
    [workers, section, shiftCode]
  );

  const restDays = useMemo(
    () => [0, 1, 2, 3, 4, 5, 6].filter(d => !workingDays.includes(d)),
    [workingDays]
  );

  const toggleDay = (d: number) =>
    setWorkingDays(prev => (prev.includes(d) ? prev.filter(x => x !== d) : [...prev, d].sort((a, b) => a - b)));

  const toggleSchedule = (code: WorkScheduleCode) =>
    setAllowedSchedules(prev => (prev.includes(code) ? prev.filter(x => x !== code) : [...prev, code]));

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingShift) return;
    if (allowedSchedules.length === 0) {
      showToast('Selecciona al menos una jornada habilitada (Mañana, Tarde o Noche).', 'error');
      return;
    }
    if (validFrom && validTo && validTo < validFrom) {
      showToast('La vigencia hasta no puede ser anterior a la vigencia desde.', 'error');
      return;
    }
    if (!Number.isFinite(cycleDays) || cycleDays < 1 || cycleDays > 90) {
      showToast('La duración del ciclo debe estar entre 1 y 90 días.', 'error');
      return;
    }
    const seq = sequenceText
      .split(',')
      .map(s => s.trim().toUpperCase())
      .filter((s): s is WorkScheduleCode | 'LIB' => ['MANANA', 'TARDE', 'NOCHE', 'LIB'].includes(s));

    setSavingShift(true);
    try {
      const ok = await saveShiftConfig(section, shiftCode, {
        name: name.trim() || `Turno ${shiftCode}`,
        workingDays,
        restDays,
        allowedSchedules,
        rotationCycle: {
          cycleDays: Math.max(1, cycleDays),
          sequence: seq.length > 0 ? seq : ['MANANA'],
          workDaysCount: Math.max(0, workDaysCount),
          restDaysCount: Math.max(0, restDaysCount),
        },
        validFrom: validFrom || null,
        validTo: validTo || null,
        active,
        notes: notes.trim() || undefined,
        reason: reason.trim() || undefined,
      });
      if (ok) showToast(`Configuración de Turno ${shiftCode} en ${section} guardada`, 'success');
      else showToast('Error al guardar turno.', 'error');
    } finally {
      setSavingShift(false);
    }
  };

  return (
    <Card className="p-5 space-y-5">
      <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-800 dark:text-indigo-200">
        Turnos rotativos oficiales independientes por sección: <strong>Turno A, Turno B, Turno C y Turno D</strong>. El antiguo valor TOD está bloqueado en nuevas asignaciones y archivado para trazabilidad histórica.
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Sección</label>
            <select
              value={section}
              onChange={e => setSection(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
            >
              {sections.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Turno rotativo</label>
            <select
              value={shiftCode}
              onChange={e => setShiftCode(e.target.value as RotatingShiftCode)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold"
            >
              {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
            </select>
          </div>
          <Input label="Nombre descriptivo" disabled={!canEdit} value={name} onChange={e => setName(e.target.value)} />
          <div className="flex items-end">
            <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-gray-700 w-full text-xs font-bold">
              <input type="checkbox" disabled={!canEdit} checked={active} onChange={e => setActive(e.target.checked)} />
              Turno habilitado
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase block">Días de trabajo (el resto es LIB)</span>
            <div className="flex flex-wrap gap-1.5">
              {DAY_OF_WEEK_LABELS.map(d => {
                const on = workingDays.includes(d.num);
                return (
                  <button
                    key={d.num}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => toggleDay(d.num)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold ${on ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-gray-700 text-slate-500'}`}
                  >
                    {d.short}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-[11px] font-bold text-slate-500 uppercase block">Jornadas permitidas</span>
            <div className="flex flex-wrap gap-2">
              {(['MANANA', 'TARDE', 'NOCHE'] as WorkScheduleCode[]).map(code => {
                const on = allowedSchedules.includes(code);
                return (
                  <button
                    key={code}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => toggleSchedule(code)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold ${on ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-gray-700 text-slate-500'}`}
                  >
                    {SCHEDULE_LABELS[code]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <Input label="Ciclo total (días)" type="number" min={1} max={90} disabled={!canEdit} value={cycleDays} onChange={e => setCycleDays(Number(e.target.value))} />
          <Input label="Días trabajo ciclo" type="number" min={0} max={30} disabled={!canEdit} value={workDaysCount} onChange={e => setWorkDaysCount(Number(e.target.value))} />
          <Input label="Días descanso ciclo" type="number" min={0} max={30} disabled={!canEdit} value={restDaysCount} onChange={e => setRestDaysCount(Number(e.target.value))} />
          <Input label="Secuencia rotativa" disabled={!canEdit} value={sequenceText} onChange={e => setSequenceText(e.target.value)} placeholder="MANANA,TARDE,LIB" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <Input label="Vigencia desde" type="date" disabled={!canEdit} value={validFrom} onChange={e => setValidFrom(e.target.value)} />
          <Input label="Vigencia hasta" type="date" disabled={!canEdit} value={validTo} onChange={e => setValidTo(e.target.value)} />
          <Input label="Observaciones" disabled={!canEdit} value={notes} onChange={e => setNotes(e.target.value)} />
          <Input label="Motivo auditoría" disabled={!canEdit} value={reason} onChange={e => setReason(e.target.value)} />
        </div>

        <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-900/40 text-xs">
          <span className="font-bold">Trabajadores asignados en {section} · Turno {shiftCode} ({assignedWorkers.length}): </span>
          {assignedWorkers.length === 0 ? (
            <span className="text-slate-400">Ninguno asignado aún (puedes asignar en Trabajadores → Ficha).</span>
          ) : (
            <span className="text-slate-600 dark:text-gray-300">{assignedWorkers.map(w => w.name).join(', ')}</span>
          )}
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="submit" icon="check" isLoading={savingShift}>Guardar Turno {shiftCode} en {section}</Button>
          </div>
        )}
      </form>
    </Card>
  );
};

// =========================================================================
// 4. FERIADOS OFICIALES DE CHILE + EXCEPCIONES POR FECHA
// =========================================================================
export const HolidaysAndExceptionsTab: React.FC<NotifyProps> = ({ showToast }) => {
  const {
    user,
    workers,
    sections,
    planning,
    syncChileanHolidays,
    createCustomHoliday,
    deleteChileanHoliday,
    createScheduleException,
    deleteScheduleException,
  } = useApp();
  const isAdmin = user?.role === UserRole.ADMIN;
  const canEdit = isAdmin || user?.role === UserRole.SUPERVISOR;

  const [year, setYear] = useState(new Date().getFullYear());
  const [syncing, setSyncing] = useState(false);

  // Modal nuevo feriado regional/especial
  const [showHolModal, setShowHolModal] = useState(false);
  const [savingHol, setSavingHol] = useState(false);
  const [hDate, setHDate] = useState('');
  const [hName, setHName] = useState('');
  const [hType, setHType] = useState<ChileanHolidayType>('REGIONAL');
  const [hScope, setHScope] = useState('Región de Valparaíso');
  const [hIrrenunciable, setHIrrenunciable] = useState(false);

  // Excepción por fecha
  const [savingEx, setSavingEx] = useState(false);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<{ kind: 'holiday' | 'exception'; id: string; label: string } | null>(null);
  const [deletingItemBusy, setDeletingItemBusy] = useState(false);
  const [exDate, setExDate] = useState('');
  const [exScope, setExScope] = useState<'SECTION' | 'WORKER'>('SECTION');
  const [exSection, setExSection] = useState(sections[0] ?? 'Extrusión');
  const [exWorkerId, setExWorkerId] = useState(workers[0]?.id ?? '');
  const [exWorkStatus, setExWorkStatus] = useState<'WORKS' | 'RESTS'>('WORKS');
  const [exSchedules, setExSchedules] = useState<WorkScheduleCode[]>(['NOCHE']);
  const [exShift, setExShift] = useState<RotatingShiftCode | ''>('C');
  const [exReason, setExReason] = useState('');
  const [exLegalAck, setExLegalAck] = useState(false);

  const yearHolidays = useMemo(
    () =>
      [...planning.holidays]
        .filter(h => h.year === year)
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    [planning.holidays, year]
  );

  const exHoliday = useMemo(
    () => (exDate ? getOfficialHolidayInfo(exDate, planning.holidays) : null),
    [exDate, planning.holidays]
  );

  const handleSync = async () => {
    setSyncing(true);
    try {
      const holidays = await syncChileanHolidays(year);
      if (holidays) {
        showToast(`Feriados ${year} sincronizados (${holidays.length} feriados cargados).`, 'success');
      } else {
        showToast(`No se pudieron sincronizar los feriados de ${year}.`, 'error');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingHol) return;
    setSavingHol(true);
    try {
      const ok = await createCustomHoliday({
        dateKey: hDate,
        name: hName.trim(),
        holidayType: hType,
        territorialScope: hScope.trim(),
        irrenunciable: hIrrenunciable,
        movable: false,
        source: 'Registro interno autorizado (BCN / Ley Chilena)',
      });
      if (ok) {
        showToast('Feriado registrado correctamente', 'success');
        setShowHolModal(false);
        setHName('');
      } else {
        showToast('No se pudo registrar el feriado.', 'error');
      }
    } finally {
      setSavingHol(false);
    }
  };

  const handleAddException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingEx) return;
    if (!exDate || exReason.trim().length < 3) {
      showToast('Completa la fecha y el motivo de la excepción.', 'error');
      return;
    }
    if (exWorkStatus === 'WORKS' && exSchedules.length === 0) {
      showToast('Selecciona al menos una jornada habilitada para la excepción laboral.', 'error');
      return;
    }
    if (exHoliday && exWorkStatus === 'WORKS' && !exLegalAck) {
      showToast('Debes aceptar la advertencia legal antes de autorizar trabajo en feriado oficial.', 'error');
      return;
    }
    setSavingEx(true);
    try {
      const created = await createScheduleException({
        dateKey: exDate,
        scope: exScope,
        sectionName: exScope === 'SECTION' ? exSection : undefined,
        workerId: exScope === 'WORKER' ? exWorkerId : undefined,
        workStatus: exWorkStatus,
        allowedSchedules: exWorkStatus === 'WORKS' ? exSchedules : [],
        shiftCode: exShift || null,
        reason: exReason.trim(),
        legalWarningAck: exLegalAck,
      });
      if (created) {
        showToast('Excepción por fecha registrada con auditoría', 'success');
        setExReason('');
        setExLegalAck(false);
      } else {
        showToast('No se pudo registrar la excepción.', 'error');
      }
    } finally {
      setSavingEx(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h3 className="font-bold text-base dark:text-white">Calendario Oficial de Feriados de Chile</h3>
            <p className="text-xs text-slate-500">Nacionales, irrenunciables (Ley 19.973), trasladables, pueblos indígenas (Ley 21.357), regionales y comunales.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={year}
              onChange={e => setYear(Number(e.target.value))}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
            >
              {[2024, 2025, 2026, 2027, 2028].map(y => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            {isAdmin && (
              <>
                <Button size="sm" variant="secondary" icon="refresh" isLoading={syncing} onClick={handleSync}>
                  Sincronizar feriados {year}
                </Button>
                <Button size="sm" icon="plus" onClick={() => setShowHolModal(true)}>
                  Agregar regional/especial
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 dark:bg-gray-900 text-slate-500 uppercase font-bold">
              <tr>
                <th className="p-2.5">Fecha</th>
                <th className="p-2.5">Feriado</th>
                <th className="p-2.5">Tipo</th>
                <th className="p-2.5">Alcance</th>
                <th className="p-2.5">Fuente / Actualización</th>
                {isAdmin && <th className="p-2.5 text-right">Acción</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
              {yearHolidays.map(h => (
                <tr key={h.id}>
                  <td className="p-2.5 font-mono font-bold whitespace-nowrap">{h.dateKey}</td>
                  <td className="p-2.5 font-bold dark:text-white">
                    {h.name}
                    {h.irrenunciable && <Badge className="ml-2 bg-red-100 text-red-700">Irrenunciable</Badge>}
                  </td>
                  <td className="p-2.5"><Badge>{h.holidayType}</Badge></td>
                  <td className="p-2.5 text-slate-600 dark:text-gray-300">{h.territorialScope}</td>
                  <td className="p-2.5 text-slate-400">{h.source}</td>
                  {isAdmin && (
                    <td className="p-2.5 text-right">
                      {!h.source.includes('BCN Chile') && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setConfirmDeleteItem({ kind: 'holiday', id: h.id, label: `${h.dateKey} · ${h.name}` })}
                        >
                          Eliminar
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div>
          <h3 className="font-bold text-base dark:text-white">Excepciones Autorizadas por Fecha</h3>
          <p className="text-xs text-slate-500">
            Prevalecen solo durante su vigencia sobre la programación ordinaria. En feriado irrenunciable requiere autorización Administrador y aceptación legal explícita.
          </p>
        </div>

        {canEdit && (
          <form onSubmit={handleAddException} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-gray-900/40 border border-slate-200 dark:border-gray-700">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <Input label="Fecha" type="date" value={exDate} onChange={e => setExDate(e.target.value)} required />
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Alcance</label>
                <select
                  value={exScope}
                  onChange={e => setExScope(e.target.value as 'SECTION' | 'WORKER')}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold"
                >
                  <option value="SECTION">Por Sección</option>
                  <option value="WORKER">Por Trabajador</option>
                </select>
              </div>
              {exScope === 'SECTION' ? (
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Sección</label>
                  <select value={exSection} onChange={e => setExSection(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold">
                    {sections.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Trabajador</label>
                  <select value={exWorkerId} onChange={e => setExWorkerId(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold">
                    {workers.filter(w => w.active).map(w => <option key={w.id} value={w.id}>{w.name} ({w.section})</option>)}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Estado operativo</label>
                <select value={exWorkStatus} onChange={e => setExWorkStatus(e.target.value as 'WORKS' | 'RESTS')} className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold">
                  <option value="WORKS">Trabaja excepcionalmente</option>
                  <option value="RESTS">Descansa excepcionalmente (LIB)</option>
                </select>
              </div>
            </div>

            {exWorkStatus === 'WORKS' && (
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="font-bold text-slate-500">Jornadas autorizadas:</span>
                {(['MANANA', 'TARDE', 'NOCHE'] as WorkScheduleCode[]).map(c => (
                  <label key={c} className="flex items-center gap-1.5 font-semibold">
                    <input
                      type="checkbox"
                      checked={exSchedules.includes(c)}
                      onChange={e => setExSchedules(prev => e.target.checked ? [...prev, c] : prev.filter(x => x !== c))}
                    />
                    {SCHEDULE_LABELS[c]}
                  </label>
                ))}
                <select
                  value={exShift}
                  onChange={e => setExShift(e.target.value as RotatingShiftCode | '')}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 font-bold"
                >
                  <option value="">Cualquier turno</option>
                  {ROTATING_SHIFT_CODES.map(c => <option key={c} value={c}>Turno {c}</option>)}
                </select>
              </div>
            )}

            <Input label="Motivo / Respaldo operativo" value={exReason} onChange={e => setExReason(e.target.value)} placeholder="Ej: Turno especial autorizado" required />

            {exHoliday && exWorkStatus === 'WORKS' && (
              <div className={`p-3 rounded-xl border text-xs space-y-2 ${exHoliday.irrenunciable ? 'bg-red-50 border-red-300 text-red-800 dark:bg-red-900/20' : 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-900/20'}`}>
                <div className="font-bold">
                  {exHoliday.irrenunciable
                    ? `ADVERTENCIA LEGAL (Ley N° 19.973): "${exHoliday.name}" es feriado IRRENUNCIABLE. Una configuración administrativa NO sustituye la autorización legal vigente.`
                    : `Feriado oficial "${exHoliday.name}": verifica recargo/acuerdo legal aplicable.`}
                </div>
                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input type="checkbox" checked={exLegalAck} onChange={e => setExLegalAck(e.target.checked)} />
                  Confirmo cumplimiento de normativa laboral chilena y actividades exceptuadas
                </label>
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" size="sm" icon="plus" isLoading={savingEx}>Crear excepción por fecha</Button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          {planning.exceptions.length === 0 ? (
            <p className="text-xs text-slate-400">No hay excepciones por fecha registradas.</p>
          ) : (
            planning.exceptions.map(ex => (
              <div key={ex.id} className="p-3 rounded-xl border border-slate-100 dark:border-gray-700 flex flex-wrap justify-between items-center gap-2 text-xs">
                <div>
                  <span className="font-mono font-bold mr-2">{ex.dateKey}</span>
                  <Badge className={ex.workStatus === 'WORKS' ? 'bg-amber-100 text-amber-800' : 'bg-teal-100 text-teal-700'}>
                    {ex.workStatus === 'WORKS' ? `Trabaja (${ex.allowedSchedules.map(s => SCHEDULE_LABELS[s]).join(', ')})` : 'Descansa (LIB)'}
                  </Badge>
                  <span className="ml-2 font-bold">
                    {ex.scope === 'SECTION' ? `Sección ${ex.sectionName}` : workers.find(w => w.id === ex.workerId)?.name ?? ex.workerId}
                  </span>
                  {ex.shiftCode && <span className="ml-2 text-indigo-600 font-bold">Turno {ex.shiftCode}</span>}
                  <div className="text-slate-500 mt-0.5">{ex.reason} · Autorizó: {ex.authorizedBy}</div>
                </div>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => setConfirmDeleteItem({ kind: 'exception', id: ex.id, label: `${ex.dateKey} · ${ex.reason}` })}
                  >
                    Quitar
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      </Card>

      <BaseModal isOpen={showHolModal} onClose={() => { if (!savingHol) setShowHolModal(false); }} title="Registrar feriado regional / comunal / especial">
        <form onSubmit={handleAddHoliday} className="space-y-3">
          <Input label="Fecha" type="date" value={hDate} onChange={e => setHDate(e.target.value)} required />
          <Input label="Nombre del feriado" value={hName} onChange={e => setHName(e.target.value)} required />
          <select value={hType} onChange={e => setHType(e.target.value as ChileanHolidayType)} className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm">
            <option value="REGIONAL">Regional</option>
            <option value="COMUNAL">Comunal</option>
            <option value="ESPECIAL">Especial</option>
            <option value="NACIONAL">Nacional</option>
            <option value="IRRENUNCIABLE">Irrenunciable</option>
          </select>
          <Input label="Alcance territorial" value={hScope} onChange={e => setHScope(e.target.value)} required />
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={hIrrenunciable} onChange={e => setHIrrenunciable(e.target.checked)} />
            Feriado irrenunciable (Ley 19.973)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" disabled={savingHol} onClick={() => setShowHolModal(false)}>Cancelar</Button>
            <Button type="submit" isLoading={savingHol}>Guardar feriado</Button>
          </div>
        </form>
      </BaseModal>

      <ConfirmationModal
        isOpen={Boolean(confirmDeleteItem)}
        title={confirmDeleteItem?.kind === 'holiday' ? 'Eliminar feriado personalizado' : 'Quitar excepción de horario'}
        message={`¿Confirmas eliminar "${confirmDeleteItem?.label ?? ''}"?`}
        type="danger"
        isLoading={deletingItemBusy}
        onCancel={() => { if (!deletingItemBusy) setConfirmDeleteItem(null); }}
        onConfirm={async () => {
          if (!confirmDeleteItem || deletingItemBusy) return;
          setDeletingItemBusy(true);
          try {
            const ok = confirmDeleteItem.kind === 'holiday'
              ? await deleteChileanHoliday(confirmDeleteItem.id)
              : await deleteScheduleException(confirmDeleteItem.id);
            setConfirmDeleteItem(null);
            showToast(ok ? 'Registro eliminado correctamente' : 'No se pudo eliminar el registro.', ok ? 'success' : 'error');
          } finally {
            setDeletingItemBusy(false);
          }
        }}
      />
    </div>
  );
};

// =========================================================================
// 5. AUDITORÍA DE CONFIGURACIONES DE PLANIFICACIÓN
// =========================================================================
export const PlanningAuditTab: React.FC = () => {
  const { planning } = useApp();
  return (
    <Card className="p-5 space-y-3">
      <h3 className="font-bold text-base dark:text-white">Historial y Auditoría de Configuraciones</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 dark:bg-gray-900 text-slate-500 uppercase font-bold">
            <tr>
              <th className="p-2.5">Fecha</th>
              <th className="p-2.5">Entidad</th>
              <th className="p-2.5">Sección</th>
              <th className="p-2.5">Acción</th>
              <th className="p-2.5">Motivo</th>
              <th className="p-2.5">Usuario</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
            {planning.auditLogs.length === 0 ? (
              <tr><td colSpan={6} className="p-4 text-center text-slate-400">Sin cambios registrados aún.</td></tr>
            ) : (
              planning.auditLogs.map(log => (
                <tr key={log.id}>
                  <td className="p-2.5 font-mono whitespace-nowrap">{new Date(log.changedAt).toLocaleString('es-CL')}</td>
                  <td className="p-2.5 font-bold">{log.entityType}</td>
                  <td className="p-2.5">{log.sectionName ?? 'Global'}</td>
                  <td className="p-2.5"><Badge>{log.action}</Badge></td>
                  <td className="p-2.5 text-slate-600 dark:text-gray-300">{log.reason ?? '—'}</td>
                  <td className="p-2.5 font-semibold">{log.changedBy ?? 'Sistema'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
};
