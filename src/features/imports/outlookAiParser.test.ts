import { describe, expect, it } from 'vitest';
import { DEFAULT_ATTENDANCE_CATALOG } from '../../config/appConfig';
import { AttendanceData, AttendanceStatus, Worker } from '../../types/domain';
import {
  buildSmartRowsFromHybridSubq,
  buildSmartRowsFromSubq,
  parseOutlookTextWithAI,
  parsePastedTsvMatrixToSheets,
  prepareTabularHybridForSubq,
  revalidateSmartRows,
  serializeExtractedSheetsForSubq,
} from './outlookAiParser';

const makeWorker = (id: string, name: string, rut: string, section = 'Sellado'): Worker => ({
  id,
  name,
  rut,
  section,
  department: 'Planta 1',
  jobTitle: 'Operador',
  hireDate: '2022-01-01',
  active: true,
  shift: 'Mañana',
});

const workers: Worker[] = [
  makeWorker('w1', 'Jonathan Fernández', '18.031.944-1'),
  makeWorker('w2', 'José Vega', '8.859.468-1'),
  makeWorker('w3', 'Luis Apablaza', '10.445.448-8'),
  makeWorker('w4', 'Sergio Astorga', '15.079.703-9'),
  makeWorker('w5', 'Carlos Perez', '8.985.782-1'),
  makeWorker('w6', 'Exequiel Jaramillo', '19.773.583-K'),
  makeWorker('w7', 'Henry Urzua', '14.337.485-8'),
  makeWorker('w8', 'Dylan Jorquera', '19.728.693-8'),
  makeWorker('w9', 'Luis Zúñiga', '8.688.984-6'),
  makeWorker('w10', 'Felipe Astorga', '19.397.092-3'),
  makeWorker('w11', 'Sebastián Fajardo', '20.724.833-9'),
  makeWorker('w12', 'Oscar Villarroel', '17.326.875-0'),
  makeWorker('w13', 'Raúl Duran', '18.037.603-8'),
  makeWorker('w14', 'Luis Norambuena', '18.308.315-5'),
];

describe('outlookAiParser', () => {
  it('interpreta correo real de Outlook (Noviembre), retiros, L/M, S/Aviso, atrasos e IST', () => {
    const email = `
Boris buenas tardes
Asistencia sellado noviembre 2026.

02-11-2026
Jonathan Fernández       RUT: 18.031.944-1     L / M
Luis Apablaza   RUT: 10.445.448-8     S / Aviso
Sergio Astorga    RUT: 15.079.703-9     Se retira a las 07:46 horas

19-11-2026
Exequiel Jaramillo   RUT: 19.773.583-k     Ingresa a las 08:35 horas

27-11-2026
Henry Urzua                  Rut: 14.337.485-8     Se retira a las 12:00 horas IST
Dylan Jorquera            Rut: 19.728.693-8     Se retira a
`;
    const res = parseOutlookTextWithAI(email, workers, {}, DEFAULT_ATTENDANCE_CATALOG, {
      knownSections: ['Sellado', 'Extrusión'],
    });

    expect(res.detectedSection).toBe('Sellado');
    expect(res.dominantPeriod).toEqual({ year: 2026, month: 11 });
    expect(res.rows).toHaveLength(6);

    const [jonathan, luis, sergio, exequiel, henry, dylan] = res.rows;
    expect(jonathan).toMatchObject({ dateKey: '2026-11-02', typeCode: 'LIC', originalCode: 'L / M', status: AttendanceStatus.LICENSE, classification: 'VALID' });
    expect(luis).toMatchObject({ dateKey: '2026-11-02', typeCode: 'AS', status: AttendanceStatus.ABSENT, classification: 'VALID' });
    expect(sergio).toMatchObject({ dateKey: '2026-11-02', typeCode: 'PP', status: AttendanceStatus.PRESENT, classification: 'VALID' });
    expect(sergio.comment).toContain('07:46');
    expect(exequiel).toMatchObject({ dateKey: '2026-11-19', typeCode: 'AT', status: AttendanceStatus.LATE, classification: 'VALID' });
    expect(henry).toMatchObject({ dateKey: '2026-11-27', typeCode: 'PP', documentRef: 'IST', classification: 'VALID' });
    expect(dylan.classification).toBe('INCOMPLETE');
    expect(dylan.issues.some(i => i.includes('incompleto'))).toBe(true);
  });

  it('reconoce los 10 ejemplos oficiales del catálogo central y normaliza L/C, L, V, VA', () => {
    const sample = `
02-11-2026
Jonathan Fernández RUT: 18.031.944-1 L/C
José Vega RUT: 8.859.468-1 VA
Luis Apablaza RUT: 10.445.448-8 ausente sin aviso
Sergio Astorga RUT: 15.079.703-9 avisó que no asistirá
Carlos Perez RUT: 8.985.782-1 está libre
Exequiel Jaramillo RUT: 19.773.583-K asistió normalmente
Henry Urzua RUT: 14.337.485-8 salió antes con permiso
Dylan Jorquera RUT: 19.728.693-8 Permiso por matrimonio
Luis Zúñiga RUT: 8.688.984-6 llegó atrasado
Felipe Astorga RUT: 19.397.092-3 Pacto compensatorio
`;
    const parsed = parseOutlookTextWithAI(sample, workers, {}, DEFAULT_ATTENDANCE_CATALOG);
    expect(parsed.rows.map(r => r.typeCode)).toEqual(['LIC', 'VAC', 'AS', 'AC', 'LIB', 'P', 'PP', 'PE', 'AT', 'PC']);
    expect(parsed.rows[0].originalCode).toBe('L/C');
    expect(parsed.rows[1].originalCode).toBe('VA');
  });

  it('detecta conflictos de RUT, repara formatos rotos, divide líneas pegadas, maneja mojibake y detecta duplicados', () => {
    const tricky = `
21-10-2026
Oscar Villarroel            Rut: 17.326.875-0; El día 22 – 10-2026 falta al turno sin aviso
Sebastián Fajargo       RUT: 20.724.8339     Vacaciones
Luis Aplablaza                  RUT: 10.445.44-8-8    S / Aviso

27-07-2026
Luis Apablaza    RUT:  10.445.448-8    Ausente Felipe Astorga     RUT:  19.397.092-3     Ausente

13-08-2026
Raúl Duran            RUT:     18.037.603-8     L/M
Raúl Duran            RUT:     18.037.603-8     L/M

09/03/26
Luis Z??iga Rut: 8.688.984-6     L/M

05-11-2026
Sergio Astorga    RUT: 19.079-703-9      Se retira a las 14:00 horas
`;
    const res = parseOutlookTextWithAI(tricky, workers, {}, DEFAULT_ATTENDANCE_CATALOG);

    const oscar = res.rows.find(r => r.workerId === 'w12');
    expect(oscar?.dateKey).toBe('2026-10-22'); // Override inline "El día 22 – 10-2026"
    expect(oscar?.typeCode).toBe('AS');

    const seb = res.rows.find(r => r.workerId === 'w11');
    expect(seb?.rut).toBe('20.724.833-9'); // Reparado de "20.724.8339" + matched por apellido fuzzy "Fajargo"

    const felipe = res.rows.find(r => r.workerId === 'w10');
    expect(felipe?.dateKey).toBe('2026-07-27'); // Dividido desde línea concatenada con Luis Apablaza

    const raulRows = res.rows.filter(r => r.workerId === 'w13' && r.dateKey === '2026-08-13');
    expect(raulRows).toHaveLength(2);
    expect(raulRows[1].classification).toBe('DUPLICATE');

    const zuniga = res.rows.find(r => r.workerId === 'w9');
    expect(zuniga?.typeCode).toBe('LIC'); // Match pese a mojibake "Z??iga" y normalizado a LIC

    const sergioBadRut = res.rows.find(r => r.workerId === 'w4');
    expect(sergioBadRut?.classification).toBe('CONFLICT'); // RUT en texto difiere de BD
    expect(sergioBadRut?.suggestions.rut).toBe('15.079.703-9');
  });

  it('detecta conflictos contra base de datos existente, rangos de fecha y anomalías de mes', () => {
    const existing: AttendanceData = {
      w1: {
        '2026-04-06': { dateKey: '2026-04-06', status: AttendanceStatus.PRESENT, typeCode: 'P', updatedAt: Date.now() },
      },
    };
    const email = `
Asistencia mes de Abril.
06/04/26
Jonathan Fernández  RUT: 18.031.944-1  Ausente
07/04/26
José Vega  RUT: 8.859.468-1  Vacaciones
08/04/26
Luis Apablaza RUT: 10.445.448-8 L/M
09/04/26
Carlos Perez RUT: 8.985.782-1 L/M
10/04/26
Felipe Astorga RUT: 19.397.092-3 L/M
07/06/26
Dylan Jorquera RUT: 19.728.693-8 Ausente
`;
    const res = parseOutlookTextWithAI(email, workers, existing, DEFAULT_ATTENDANCE_CATALOG);
    const conflict = res.rows.find(r => r.workerId === 'w1');
    expect(conflict?.classification).toBe('CONFLICT');
    expect(conflict?.existingConflict?.status).toBe(AttendanceStatus.PRESENT);

    const outOfPeriod = res.rows.find(r => r.workerId === 'w8');
    expect(outOfPeriod?.classification).toBe('REQUIRES_REVIEW');
    expect(outOfPeriod?.suggestions.dateKey).toBe('2026-04-07');

    // Rangos de fechas expandidos
    const ranged = parseOutlookTextWithAI('del 01-11-2026 al 03-11-2026\nJonathan Fernández RUT: 18.031.944-1 Vacaciones', workers, {}, DEFAULT_ATTENDANCE_CATALOG);
    expect(ranged.rows.map(r => r.dateKey)).toEqual(['2026-11-01', '2026-11-02', '2026-11-03']);

    // Revalidación cuando una fila incompleta tiene RUT válido sin editar vs tras edición manual
    const incompleteEmail = '02-11-2026\nDylan Jorquera RUT: 19.728.693-8 Se retira a';
    const incParsed = parseOutlookTextWithAI(incompleteEmail, workers, {}, DEFAULT_ATTENDANCE_CATALOG);
    const incReval = revalidateSmartRows(incParsed.rows, workers, {}, DEFAULT_ATTENDANCE_CATALOG);
    expect(incReval.rows[0].classification).toBe('INCOMPLETE');

    const fixedReval = revalidateSmartRows(
      [{ ...incParsed.rows[0], typeCode: 'PP', status: AttendanceStatus.PRESENT, reason: 'Retiro autorizado', comment: '15:00 hrs', modified: true }],
      workers,
      {},
      DEFAULT_ATTENDANCE_CATALOG
    );
    expect(fixedReval.rows[0].classification).toBe('VALID');

    // Revalidación cuando un nuevo trabajador es marcado para creación
    const unknownText = '02-11-2026\nNuevo Trabajador RUT: 11.222.333-9 Licencia';
    const unknownRes = parseOutlookTextWithAI(unknownText, workers, {}, DEFAULT_ATTENDANCE_CATALOG);
    expect(unknownRes.rows[0].classification).toBe('NEW');
    const reval = revalidateSmartRows(
      [{ ...unknownRes.rows[0], createNewWorker: true, accepted: true }],
      workers,
      {},
      DEFAULT_ATTENDANCE_CATALOG
    );
    expect(reval.rows[0].classification).toBe('NEW');
    expect(reval.rows[0].proposedAction).toContain('Crear trabajador');
  });

  it('convierte resultados JSON de SubQ Savant 1.4 expandiendo rangos y detectando conflictos con BD', () => {
    const existing: AttendanceData = {
      w1: {
        '2026-11-02': { dateKey: '2026-11-02', status: AttendanceStatus.PRESENT, typeCode: 'P', updatedAt: Date.now() },
      },
    };
    const subqResult = buildSmartRowsFromSubq(
      [
        {
          workerName: 'Jonathan Fernández',
          rut: '18.031.944-1',
          section: 'Sellado',
          date: '',
          dateStart: '2026-11-02',
          dateEnd: '2026-11-03',
          typeCode: 'LICENSE',
          typeName: 'Licencia médica',
          status: 'LICENSE',
          reason: 'Reposo médico',
          observations: 'L / M',
          documentRef: '',
          missingInfo: [],
          confidence: 0.96,
        },
        {
          workerName: 'Trabajador Nuevo Test',
          rut: '11.222.333-9',
          section: 'Extrusión',
          date: '2026-11-04',
          dateStart: '2026-11-04',
          dateEnd: '2026-11-04',
          typeCode: 'ABSENT',
          typeName: 'Ausente',
          status: 'ABSENT',
          reason: '',
          observations: 'Falta sin aviso',
          documentRef: '',
          missingInfo: [],
          confidence: 0.91,
        },
      ],
      workers,
      existing,
      DEFAULT_ATTENDANCE_CATALOG
    );

    expect(subqResult.rows).toHaveLength(3);
    expect(subqResult.rows[0].classification).toBe('CONFLICT');
    expect(subqResult.rows[1].classification).toBe('VALID');
    expect(subqResult.rows[2].classification).toBe('NEW');
  });

  it('serializa planillas Excel anchas a CSV compacto para SubQ AI excluyendo porcentajes y distingue nóminas puras', () => {
    const attendanceWorkbook = [
      {
        name: 'SELLADO NOVIEMBRE 2026',
        matrix: [
          [null, 'Año 2026', 'Mes : NOVIEMBRE', '(PP) PRESENTE', '(L) LICENCIA'],
          ['filtro', 'Trabajador / Operador', 'RUT', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 'PORCENTAJE DE AUSENCIA'],
          [1, 'Jonathan Fernández', '18.031.944-1', null, 'L', 'L', 'L', 'L', 'L', null, null, 'L', null, 0.2],
          [2, 'Carlos Perez', '8.985.782-1', null, 'PP', null, null, null, null, null, null, null, null, 0],
          [3, 'IMPRESORES ZIPPER', 'RUT', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null],
        ],
      },
    ];
    const serialized = serializeExtractedSheetsForSubq('SELLADO.xlsx', attendanceWorkbook);
    expect(serialized.hasAttendanceData).toBe(true);
    expect(serialized.isPureWorkerRoster).toBe(false);
    expect(serialized.chunks).toHaveLength(1);
    expect(serialized.chunks[0].text).toContain('2026-11-02,2026-11-06,L');
    expect(serialized.chunks[0].text).toContain('2026-11-09,2026-11-09,L');
    expect(serialized.chunks[0].text).toContain('2026-11-02,2026-11-02,PP');
    expect(serialized.chunks[0].text).not.toContain('0.2');

    // Pipeline híbrido CSV + SubQ: genera 1 sola solicitud compacta y expande todo normalizado
    const hybrid = prepareTabularHybridForSubq('SELLADO.xlsx', attendanceWorkbook);
    expect(hybrid.useHybridCsvMode).toBe(true);
    expect(hybrid.hybridPromptText).toContain('[MODO_NORMALIZACION_TABULAR_CSV]');
    expect(hybrid.hybridPromptText).toContain('CODIGOS_CELDA_CSV:');
    expect(hybrid.deterministicEvents).toHaveLength(3);

    const expanded = buildSmartRowsFromHybridSubq({
      events: hybrid.deterministicEvents,
      codeMap: { L: 'LIC', PP: 'PP' },
      ambiguousRecords: [],
      workers,
      attendance: {},
      catalog: DEFAULT_ATTENDANCE_CATALOG,
      defaultSection: hybrid.detectedSection,
    });
    expect(expanded.rows).toHaveLength(7);
    expect(expanded.rows.filter(r => r.workerId === 'w1' && r.typeCode === 'LIC' && r.originalCode === 'L')).toHaveLength(6);
    expect(expanded.rows.some(r => r.workerId === 'w5' && r.typeCode === 'PP' && r.classification === 'VALID')).toBe(true);

    const pureRoster = [
      {
        name: 'Nomina',
        matrix: [
          ['Nombre', 'RUT', 'Sección', 'Cargo', 'Turno'],
          ['Juan Test', '12.345.678-5', 'Sellado', 'Operador', 'Mañana'],
        ],
      },
    ];
    const rosterSerialized = serializeExtractedSheetsForSubq('Nomina.xlsx', pureRoster);
    expect(rosterSerialized.hasAttendanceData).toBe(false);
    expect(rosterSerialized.isPureWorkerRoster).toBe(true);
    expect(rosterSerialized.chunks).toHaveLength(0);
  });

  it('procesa matrices tabulares TSV pegadas desde Outlook/Excel (Extrusión Noviembre 2026) con C/P, L/M, V, A, *, cabeceras apiladas y RUT inválido', () => {
    const extWorkers: Worker[] = [
      makeWorker('e1', 'Jeremi Díaz', '20.476.827-7', 'Extrusión'),
      makeWorker('e2', 'Gonzalo Durán', '18.268.434-1', 'Extrusión'),
      makeWorker('e3', 'Aldo Recabarren', '12.447.981-9', 'Extrusión'),
      makeWorker('e4', 'Camilo Caceres V', '19.542.430-6', 'Extrusión'),
      makeWorker('e5', 'Manuel Aguilera S', '20.359.514-K', 'Extrusión'),
    ];
    const pastedTsv = [
      '\t\t\tASISTENCIA SECCION EXTRUSION NOVIEMBRE 2026',
      '',
      '\t\tDOM\tLUN\tMAR\tMIÉ\tJUE\tVIE\tSÁB\tDOM\tLUN\tMAR\tMIÉ\tJUE\tVIE\tSÁB\tDOM\tLUN\tMAR\tMIÉ\tJUE\tVIE\tSÁB\tDOM\tLUN\tMAR\tMIÉ\tJUE\tVIE\tSÁB\tDOM\tLUN\tDIAS DE AUSENCIA\tDIAS LIBRES\tPORCENTAJE AUSENCIA',
      'NOMBRES\tCODIGO\t1\t2\t3\t4\t5\t6\t7\t8\t9\t10\t11\t12\t13\t14\t15\t16\t17\t18\t19\t20\t21\t22\t23\t24\t25\t26\t27\t28\t29\t30\t\t\t',
      'ALDO RECABARREN\t12447981-9\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tP\tP\tP\tV\tP\tLIB\tLIB\tP\t0\t7\t0,0 %',
      'JEREMI DIAZ\t20476827-7\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tP\tP\tP\tP\tP\tA\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tP\t1\t7\t4,3 %',
      'MANUEL AGUILERA S\t20.359.514-K\tLIB\t*\t*\t*\t*\t*\tLIB\tLIB\t*\t*\t*\t*\t*\t*\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tL/M\t0\t8\t0,0 %',
      'GONZALO DURAN\t18268434-1\tLIB\tP\tAT\tP\tP\tP\tLIB\tLIB\tP\tP\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\tL/M\t0\t3\t0,0 %',
      'CAMILO CACERES V\t19.542.430-6\tLIB\t*\t*\t*\t*\t*\t*\tLIB\t*\t*\t*\t*\t*\t*\tLIB\tP\tP\tP\tP\tP\tLIB\tLIB\tP\tP\tP\tP\tP\tC/P\tLIB\tP\t0\t6\t0,0 %',
      'HECTOR MONTIEL\t18.32.343-0\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tP\tP\tP\tP\tP\tP\tLIB\tA\tP\tP\tP\tP\tP\tLIB\tP\t1\t5\t4,3 %',
      '\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t0,6 %',
    ].join('\n');

    const sheets = parsePastedTsvMatrixToSheets(pastedTsv, ['Sellado', 'Extrusión', 'Alusa', 'Bodega']);
    expect(sheets).not.toBeNull();
    expect(sheets?.[0].name).toBe('Extrusión');

    const res = parseOutlookTextWithAI(pastedTsv, extWorkers, {}, DEFAULT_ATTENDANCE_CATALOG, {
      knownSections: ['Sellado', 'Extrusión', 'Alusa', 'Bodega'],
    });
    expect(res.detectedSection).toBe('Extrusión');
    expect(res.dominantPeriod).toEqual({ year: 2026, month: 11 });

    // No debe crear filas desde la fila resumen "0,6 %" ni para '*' de Manuel Aguilera
    expect(res.rows.some(r => r.workerName === '0,6 %' || r.rawLine.includes('0,6 %'))).toBe(false);
    expect(res.rows.some(r => r.workerId === 'e5' && r.dateKey === '2026-11-02')).toBe(false);

    // Códigos específicos mapeados correctamente
    const vacRec = res.rows.find(r => r.workerId === 'e3' && r.dateKey === '2026-11-26');
    expect(vacRec?.typeCode).toBe('VAC');
    expect(vacRec?.originalCode).toBe('V');

    const absRec = res.rows.find(r => r.workerId === 'e1' && r.dateKey === '2026-11-21');
    expect(absRec?.typeCode).toBe('A');

    const licRec = res.rows.find(r => r.workerId === 'e2' && r.dateKey === '2026-11-11');
    expect(licRec?.typeCode).toBe('LIC');
    expect(licRec?.originalCode).toBe('L/M');

    const atRec = res.rows.find(r => r.workerId === 'e2' && r.dateKey === '2026-11-03');
    expect(atRec?.typeCode).toBe('AT');

    const cpRec = res.rows.find(r => r.workerId === 'e4' && r.dateKey === '2026-11-28');
    expect(cpRec?.typeCode).toBe('C/P');
    expect(cpRec?.originalCode).toBeUndefined();

    // Hector Montiel con RUT inválido 18.32.343-0 queda marcado para revisión sin bloquear al resto
    const hectorRows = res.rows.filter(r => r.workerName.includes('HECTOR MONTIEL'));
    expect(hectorRows).toHaveLength(30);
    expect(hectorRows.every(r => r.classification === 'INCOMPLETE')).toBe(true);
  });

  it('minimiza PII en filas ambiguas enviadas a SubQ usando refKey y rehidrata al construir resultados', () => {
    const extWorkers: Worker[] = [
      makeWorker('w1', 'Brian Soublett', '19.643.163-2', 'Sellado'),
    ];
    const sheet = [
      {
        name: 'SELLADO NOVIEMBRE 2026',
        matrix: [
          ['Año 2026', 'Mes : NOVIEMBRE', null, null, null, null, null],
          ['NOMBRES', 'RUT', 1, 2, 3, 4, 5],
          ['Brian Soublett', '19.643.163-2', 'Permiso por matrimonio civil', 'P', 'P', 'P', 'P'],
        ],
      },
    ];
    const plan = prepareTabularHybridForSubq('SELLADO.xlsx', sheet);
    expect(plan.useHybridCsvMode).toBe(true);
    expect(plan.ambiguousEvents).toHaveLength(1);
    expect(plan.ambiguousEvents[0].refKey).toBe('AMB_1');
    expect(plan.hybridPromptText).toContain('AMB_1');
    expect(plan.hybridPromptText).not.toContain('Brian Soublett');
    expect(plan.hybridPromptText).not.toContain('19.643.163-2');

    const built = buildSmartRowsFromHybridSubq({
      events: plan.deterministicEvents,
      ambiguousEvents: plan.ambiguousEvents,
      codeMap: { P: 'P' },
      ambiguousRecords: [
        {
          workerName: 'AMB_1',
          rut: '',
          section: 'Sellado',
          date: '2026-11-01',
          dateStart: '2026-11-01',
          dateEnd: '2026-11-01',
          status: 'PE',
          typeCode: 'PE',
          typeName: 'Permiso especial',
          reason: 'Matrimonio',
          observations: '',
          documentRef: '',
          missingInfo: [],
          confidence: 0.98,
        },
      ],
      workers: extWorkers,
      attendance: {},
      catalog: DEFAULT_ATTENDANCE_CATALOG,
      defaultSection: 'Sellado',
    });

    const peRow = built.rows.find(r => r.typeCode === 'PE');
    expect(peRow?.workerId).toBe('w1');
    expect(peRow?.workerName).toBe('Brian Soublett');
    expect(peRow?.rut).toBe('19.643.163-2');
  });
});
