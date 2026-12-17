import { count } from 'drizzle-orm';
import { loadConfig } from '../config.js';
import { createDb, createPool } from './client.js';
import { attendanceRecords, workers } from './schema.js';
import { ensureSection } from '../modules/sections/repository.js';
import { ensureAllSectionSchedules, ensureDefaultWorkSchedules, ensureOfficialChileanHolidays } from '../modules/schedules/repository.js';
import { todayKey } from '../domain/dates.js';

const DEFAULT_SECTIONS = ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'];

const DEMO_WORKERS = [
  { rut: '12.345.678-5', name: 'Juan Pérez', section: 'Extrusión', jobTitle: 'Operador', hireDate: '2022-01-01', shift: 'Mañana' },
  { rut: '98.765.432-5', name: 'María Soto', section: 'Sellado', jobTitle: 'Supervisora', hireDate: '2021-05-10', shift: 'Tarde' },
  { rut: '15.666.777-3', name: 'Carlos Díaz', section: 'Alusa', jobTitle: 'Ayudante', hireDate: '2023-08-15', shift: 'Mañana' },
  { rut: '18.999.000-6', name: 'Ana Rojas', section: 'Bodega', jobTitle: 'Encargada', hireDate: '2020-03-20', shift: 'Tarde' },
  { rut: '11.222.333-9', name: 'Pedro Silva', section: 'Mantenimiento', jobTitle: 'Técnico', hireDate: '2019-11-11', shift: 'Mañana' },
];

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const db = createDb(pool);

try {
  await db.transaction(async tx => {
    for (const section of DEFAULT_SECTIONS) await ensureSection(tx, section);
    await ensureDefaultWorkSchedules(tx);
    await ensureAllSectionSchedules(tx);
    const curYear = new Date().getFullYear();
    await ensureOfficialChileanHolidays(tx, [curYear - 1, curYear, curYear + 1]);

    const [workerCount] = await tx.select({ value: count() }).from(workers);
    if (Number(workerCount?.value ?? 0) === 0) {
      const inserted = await tx.insert(workers).values(DEMO_WORKERS).returning();
      const today = todayKey();
      if (inserted[0] && inserted[1]) {
        await tx.insert(attendanceRecords).values([
          { workerId: inserted[0].id, dateKey: today, status: 'PRESENT' },
          { workerId: inserted[1].id, dateKey: today, status: 'LATE', comment: 'Llegó 20 minutos tarde' },
        ]);
      }
      console.log(`Datos demo creados: ${inserted.length} trabajadores.`);
    } else {
      console.log('Ya existen trabajadores; no se sobrescribieron.');
    }
    console.log('Secciones aseguradas.');
  });
} catch (error) {
  console.error('Error en el seed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
