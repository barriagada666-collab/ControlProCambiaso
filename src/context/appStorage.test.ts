import { describe, expect, it } from 'vitest';
import { sanitizeAttendance, sanitizeSections, sanitizeWorkers } from './appStorage';

describe('appStorage: validación de datos persistidos', () => {
  it('rechaza datos que no son arreglos', () => {
    expect(sanitizeWorkers(null)).toBeNull();
    expect(sanitizeWorkers({})).toBeNull();
    expect(sanitizeWorkers('texto')).toBeNull();
  });

  it('filtra trabajadores inválidos y elimina ids duplicados', () => {
    const result = sanitizeWorkers([
      { id: '1', name: 'Ana', rut: '12.345.678-5', section: 'A', active: true, shift: 'Tarde' },
      { id: '1', name: 'Duplicado', rut: '98.765.432-5', section: 'B' },
      { id: '2', name: '', rut: '1-9', section: 'A' },
      { id: '3', name: 'Beto', rut: '11.222.333-9', section: 'B', shift: 'raro', active: 'no' },
      'basura',
    ]);
    expect(result).toHaveLength(2);
    expect(result?.[0].name).toBe('Ana');
    expect(result?.[0].shift).toBe('Tarde');
    expect(result?.[1].id).toBe('3');
    expect(result?.[1].shift).toBe('Mañana');
    expect(result?.[1].active).toBe(true);
  });

  it('mantiene un arreglo vacío como válido', () => {
    expect(sanitizeWorkers([])).toEqual([]);
  });

  it('valida registros de asistencia', () => {
    const result = sanitizeAttendance({
      w1: {
        '2026-12-10': { status: 'PRESENT', updatedAt: 1, comment: 'ok' },
        '2026-02-31': { status: 'PRESENT' },
        '2026-12-11': { status: 'INVENTADO' },
      },
      w2: { '2026-12-10': { status: 'ABSENT' } },
      w3: 'basura',
    });
    expect(Object.keys(result ?? {})).toEqual(['w1', 'w2']);
    expect(result?.w1['2026-12-10'].status).toBe('PRESENT');
    expect(result?.w1['2026-12-11']).toBeUndefined();
    expect(result?.w2['2026-12-10'].comment).toBeUndefined();
  });

  it('rechaza fotos SVG/XSS y conserva imágenes base64 válidas', () => {
    const result = sanitizeWorkers([
      {
        id: '1',
        name: 'Ana Pérez',
        rut: '12.345.678-5',
        section: 'A',
        photo: 'data:image/svg+xml,<svg onload=alert(1)>',
      },
      {
        id: '2',
        name: 'Beto Díaz',
        rut: '11.222.333-9',
        section: 'B',
        photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      },
    ]);
    expect(result).toHaveLength(2);
    expect(result?.[0].photo).toBeUndefined();
    expect(result?.[1].photo).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');
  });

  it('normaliza secciones: recorta, limita y deduplica', () => {
    expect(sanitizeSections([' Extrusión ', 'extrusión', 'Sellado', '', 42])).toEqual(['Extrusión', 'Sellado']);
    expect(sanitizeSections('no')).toBeNull();
  });
});
