import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { calculateScheduleDuration, getInitialSectionSchedulePreset } from '../domain/scheduleEngine.js';
import { generateOfficialChileanHolidays } from '../domain/chileanHolidays.js';
import { authHeaders, createTestContext, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.close();
});

beforeEach(async () => {
  await ctx.reset();
});

describe('módulo integral de jornadas, turnos A/B/C/D, LIB/PE y feriados de Chile', () => {
  it('calcula cruce de medianoche en jornada nocturna y genera feriados oficiales chilenos', () => {
    const night = calculateScheduleDuration('23:00', '07:00');
    expect(night).toEqual({ durationMinutes: 480, crossesMidnight: true });
    const day = calculateScheduleDuration('07:00', '15:00');
    expect(day).toEqual({ durationMinutes: 480, crossesMidnight: false });

    const holidays2026 = generateOfficialChileanHolidays(2026);
    expect(holidays2026.some(h => h.dateKey === '2026-09-18' && h.irrenunciable)).toBe(true);
    expect(holidays2026.some(h => h.dateKey === '2026-05-01' && h.holidayType === 'IRRENUNCIABLE')).toBe(true);
    expect(holidays2026.some(h => h.holidayType === 'REGIONAL')).toBe(true);
    expect(holidays2026.some(h => h.holidayType === 'COMUNAL')).toBe(true);
    expect(holidays2026.some(h => h.holidayType === 'TRASLADABLE')).toBe(true);
  });

  it('inicializa configuraciones por sección (Sellado, Extrusión, Alusa, Bodega) y mantiene independencia al copiar o editar', async () => {
    const admin = await authHeaders('ADMIN');
    for (const sec of ['Sellado', 'Extrusión', 'Alusa', 'Bodega']) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/sections',
        headers: admin,
        payload: { name: sec },
      });
      expect(res.statusCode).toBe(201);
    }

    const bootRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/planning/bootstrap',
      headers: admin,
    });
    expect(bootRes.statusCode).toBe(200);
    const boot = bootRes.json<{
      workSchedules: Array<{ code: string; crossesMidnight: boolean }>;
      sectionSchedules: Array<{ sectionName: string; weeklyMatrix: Record<string, { morning: boolean; afternoon: boolean; night: boolean; isRestDay: boolean }> }>;
      holidays: Array<{ dateKey: string; irrenunciable: boolean }>;
    }>();

    expect(boot.workSchedules.map(w => w.code).sort()).toEqual(['MANANA', 'NOCHE', 'TARDE']);
    expect(boot.workSchedules.find(w => w.code === 'NOCHE')?.crossesMidnight).toBe(true);

    const sellado = boot.sectionSchedules.find(s => s.sectionName === 'Sellado');
    expect(sellado?.weeklyMatrix['1']).toEqual({ morning: true, afternoon: true, night: false, isRestDay: false });
    expect(sellado?.weeklyMatrix['6']).toEqual({ morning: true, afternoon: true, night: false, isRestDay: false });
    expect(sellado?.weeklyMatrix['0'].isRestDay).toBe(true);

    const extrusion = boot.sectionSchedules.find(s => s.sectionName === 'Extrusión');
    expect(extrusion?.weeklyMatrix['6']).toEqual({ morning: true, afternoon: true, night: true, isRestDay: false });
    expect(extrusion?.weeklyMatrix['0'].isRestDay).toBe(true);

    const alusa = boot.sectionSchedules.find(s => s.sectionName === 'Alusa');
    expect(alusa?.weeklyMatrix['5']).toEqual({ morning: true, afternoon: false, night: false, isRestDay: false });
    expect(alusa?.weeklyMatrix['6'].isRestDay).toBe(true);

    const bodega = boot.sectionSchedules.find(s => s.sectionName === 'Bodega');
    expect(bodega?.weeklyMatrix['5'].morning).toBe(true);
    expect(bodega?.weeklyMatrix['6'].isRestDay).toBe(true);

    // Modificar Alusa habilitando noche NO debe alterar Bodega
    const alusaNext = {
      weeklyMatrix: {
        ...alusa!.weeklyMatrix,
        '1': { morning: true, afternoon: true, night: true, isRestDay: false },
      },
      holidayPolicy: { mode: 'MORNING_ONLY', morning: true, afternoon: false, night: false },
      active: true,
      reason: 'Turno piloto Alusa',
    };
    const patchAlusa = await ctx.app.inject({
      method: 'PUT',
      url: '/api/planning/sections/Alusa',
      headers: admin,
      payload: alusaNext,
    });
    expect(patchAlusa.statusCode).toBe(200);

    const bootAfter = await ctx.app.inject({ method: 'GET', url: '/api/planning/bootstrap', headers: admin });
    const parsedAfter = bootAfter.json<{ sectionSchedules: typeof boot.sectionSchedules }>();
    expect(parsedAfter.sectionSchedules.find(s => s.sectionName === 'Bodega')?.weeklyMatrix['1'].night).toBe(false);
    expect(parsedAfter.sectionSchedules.find(s => s.sectionName === 'Alusa')?.weeklyMatrix['1'].night).toBe(true);

    // Verificar presets locales consistentes
    expect(getInitialSectionSchedulePreset('Alusa').weeklyMatrix['6'].isRestDay).toBe(true);
  });

  it('prohíbe el turno TOD, administra turnos A/B/C/D, asignaciones históricas, feriados irrenunciables y códigos LIB/PE', async () => {
    const admin = await authHeaders('ADMIN');
    const sup = await authHeaders('SUPERVISOR');

    // Rechazar TOD en trabajadores, configuración de turnos y excepciones
    const todWorker = await ctx.app.inject({
      method: 'POST',
      url: '/api/workers',
      headers: admin,
      payload: {
        rut: '12.345.678-5',
        name: 'Juan Prueba',
        section: 'Extrusión',
        hireDate: '2024-01-01',
        rotatingShiftCode: 'TOD',
      },
    });
    expect(todWorker.statusCode).toBe(400);

    const secRes = await ctx.app.inject({ method: 'POST', url: '/api/sections', headers: admin, payload: { name: 'Extrusión' } });
    expect(secRes.statusCode).toBe(201);

    const todShift = await ctx.app.inject({
      method: 'PUT',
      url: '/api/planning/shifts/Extrusi%C3%B3n/TOD',
      headers: admin,
      payload: {
        workingDays: [1, 2, 3, 4, 5],
        restDays: [0, 6],
        allowedSchedules: ['NOCHE'],
      },
    });
    expect(todShift.statusCode).toBe(400);

    // Configurar Turno C de Extrusión para trabajar jornada Noche
    const shiftC = await ctx.app.inject({
      method: 'PUT',
      url: '/api/planning/shifts/Extrusi%C3%B3n/C',
      headers: admin,
      payload: {
        name: 'Turno C Nocturno',
        workingDays: [1, 2, 3, 4, 5, 6],
        restDays: [0],
        allowedSchedules: ['NOCHE'],
        reason: 'Rotación nocturna Extrusión',
      },
    });
    expect(shiftC.statusCode).toBe(200);

    // Crear trabajador sin inventar turno automáticamente cuando no se informa, luego asignar Turno C + Noche
    const createdWorkerRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/workers',
      headers: admin,
      payload: {
        rut: '12.345.678-5',
        name: 'Juan Operador Nocturno',
        section: 'Extrusión',
        hireDate: '2024-01-01',
        shift: 'Noche',
      },
    });
    expect(createdWorkerRes.statusCode).toBe(201);
    const worker = createdWorkerRes.json<{ id: string; scheduleCode: string; rotatingShiftCode: string | null }>();
    expect(worker.scheduleCode).toBe('NOCHE');
    expect(worker.rotatingShiftCode).toBeNull();

    const assign1 = await ctx.app.inject({
      method: 'POST',
      url: `/api/planning/workers/${worker.id}/assignments`,
      headers: admin,
      payload: {
        shiftCode: 'C',
        scheduleCode: 'NOCHE',
        workingDays: [1, 2, 3, 4, 5, 6],
        restDays: [0],
        validFrom: '2026-11-01',
        reason: 'Inicio Turno C',
      },
    });
    expect(assign1.statusCode).toBe(201);

    // Intentar excepción laboral en feriado irrenunciable 18-09 sin confirmación legal debe rechazarse
    const blockedHolidayEx = await ctx.app.inject({
      method: 'POST',
      url: '/api/planning/exceptions',
      headers: admin,
      payload: {
        dateKey: '2026-09-18',
        scope: 'SECTION',
        sectionName: 'Extrusión',
        workStatus: 'WORKS',
        allowedSchedules: ['NOCHE'],
        shiftCode: 'C',
        reason: 'Turno continuo caldera',
        legalWarningAck: false,
      },
    });
    expect(blockedHolidayEx.statusCode).toBe(400);

    // Supervisor tampoco puede autorizar excepción sobre irrenunciable incluso marcando ack
    const supHolidayEx = await ctx.app.inject({
      method: 'POST',
      url: '/api/planning/exceptions',
      headers: sup,
      payload: {
        dateKey: '2026-09-18',
        scope: 'SECTION',
        sectionName: 'Extrusión',
        workStatus: 'WORKS',
        allowedSchedules: ['NOCHE'],
        shiftCode: 'C',
        reason: 'Turno continuo caldera',
        legalWarningAck: true,
      },
    });
    expect(supHolidayEx.statusCode).toBe(400);

    const okHolidayEx = await ctx.app.inject({
      method: 'POST',
      url: '/api/planning/exceptions',
      headers: admin,
      payload: {
        dateKey: '2026-09-18',
        scope: 'SECTION',
        sectionName: 'Extrusión',
        workStatus: 'WORKS',
        allowedSchedules: ['NOCHE'],
        shiftCode: 'C',
        reason: 'Proceso continuo autorizado Art. 38',
        legalWarningAck: true,
      },
    });
    expect(okHolidayEx.statusCode).toBe(201);

    // Normalización histórica y registro completo de los 10 códigos oficiales: AS, AC, LIB, LIC (L/C, L), P, PP, PE, VAC (V, VA), AT, PC
    const viewer = await authHeaders('VIEWER');
    const recExpectations: Array<{ dateKey: string; payload: Record<string, unknown>; expectCode: string; expectOriginal?: string }> = [
      { dateKey: '2026-11-01', payload: { typeCode: 'LIB', status: 'LIB' }, expectCode: 'LIB' },
      { dateKey: '2026-11-02', payload: { typeCode: 'PE', reason: 'Matrimonio' }, expectCode: 'PE' },
      { dateKey: '2026-11-03', payload: { typeCode: 'L/C', reason: 'Reposo 3 días', documentRef: 'LIC-8812' }, expectCode: 'LIC', expectOriginal: 'L/C' },
      { dateKey: '2026-11-04', payload: { typeCode: 'L', documentRef: 'LIC-8813' }, expectCode: 'LIC', expectOriginal: 'L' },
      { dateKey: '2026-11-05', payload: { typeCode: 'V' }, expectCode: 'VAC', expectOriginal: 'V' },
      { dateKey: '2026-11-06', payload: { typeCode: 'VA' }, expectCode: 'VAC', expectOriginal: 'VA' },
      { dateKey: '2026-11-07', payload: { typeCode: 'AS' }, expectCode: 'AS' },
      { dateKey: '2026-11-08', payload: { typeCode: 'AC', reason: 'Enfermo', notifiedBy: 'Trabajador vía WhatsApp', notifiedAt: '07:10' }, expectCode: 'AC' },
      { dateKey: '2026-11-09', payload: { typeCode: 'PP', reason: 'Control médico', actualStartTime: '07:00', actualEndTime: '13:30', scheduledEndTime: '15:00', earlyExitMinutes: 90, exitMode: 'EARLY_EXIT', authorizedBy: 'admin' }, expectCode: 'PP' },
      { dateKey: '2026-11-10', payload: { typeCode: 'AT', scheduledStartTime: '07:00', actualStartTime: '07:25', lateMinutes: 25, reason: 'Locomoción' }, expectCode: 'AT' },
      { dateKey: '2026-11-11', payload: { typeCode: 'PC', reason: 'Devolución horas extras', authorizedBy: 'admin', compensatoryData: { agreementDate: '2026-11-10', agreedHours: 4, compensationDate: '2026-11-11', fulfillmentStatus: 'CUMPLIDO' } }, expectCode: 'PC' },
      {
        dateKey: '2026-11-12',
        payload: {
          typeCode: 'P',
          scheduleCode: 'NOCHE',
          rotatingShiftCode: 'C',
          scheduledHours: 8,
          workedHours: 7.5,
          actualStartTime: '23:00',
          actualEndTime: '06:30',
          crossesMidnight: true,
        },
        expectCode: 'P',
      },
    ];

    for (const item of recExpectations) {
      const res = await ctx.app.inject({
        method: 'PUT',
        url: `/api/attendance/${worker.id}/${item.dateKey}`,
        headers: sup,
        payload: item.payload,
      });
      expect(res.statusCode).toBe(200);
      const saved = res.json<{ typeCode: string; originalCode: string | null }>();
      expect(saved.typeCode).toBe(item.expectCode);
      if (item.expectOriginal) expect(saved.originalCode).toBe(item.expectOriginal);
    }

    // Verificar privacidad médica sobre LIC para rol VIEWER
    const viewerAttRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/attendance?workerId=${worker.id}`,
      headers: viewer,
    });
    expect(viewerAttRes.statusCode).toBe(200);
    const licForViewer = viewerAttRes.json<Array<{ dateKey: string; typeCode: string; documentRef: string; reason: string }>>().find(r => r.dateKey === '2026-11-03');
    expect(licForViewer?.typeCode).toBe('LIC');
    expect(licForViewer?.documentRef).toBe('[Documento médico restringido]');

    const nightRecRes = await ctx.app.inject({ method: 'GET', url: `/api/attendance?workerId=${worker.id}`, headers: admin });
    const nightRec = nightRecRes.json<Array<{ dateKey: string; crossesMidnight: boolean; scheduledMinutes: number; workedMinutes: number }>>().find(r => r.dateKey === '2026-11-12');
    expect(nightRec?.crossesMidnight).toBe(true);
    expect(nightRec?.scheduledMinutes).toBe(480);
    expect(nightRec?.workedMinutes).toBe(450);

    // Verificar auditoría persistida
    const auditRes = await ctx.app.inject({ method: 'GET', url: '/api/planning/audit', headers: admin });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json<unknown[]>().length).toBeGreaterThanOrEqual(3);
  });
});
