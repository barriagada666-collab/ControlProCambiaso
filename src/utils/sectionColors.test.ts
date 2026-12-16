import { describe, expect, it } from 'vitest';
import { APP_ROUTES } from '../config/appConfig';
import { getSectionBadgeStyle, getSectionColor } from './sectionColors';

describe('sectionColors & estructura de menús consolidada', () => {
  it('asigna colores únicos a las secciones principales distintos al rojo/verde/ámbar de estados', () => {
    const sections = ['Extrusión', 'Sellado', 'Alusa', 'Recuperado', 'Mantenimiento', 'Bodega'];
    const colors = sections.map(s => getSectionColor(s));
    expect(new Set(colors).size).toBe(sections.length);
    for (const c of colors) {
      expect(c).toMatch(/^#[0-9a-f]{6}$/);
      expect(['#10b981', '#ef4444', '#f59e0b']).not.toContain(c);
    }

    const custom = getSectionColor('Sellado', [{ name: 'Sellado', color: '#0f766e' }]);
    expect(custom).toBe('#0f766e');
    expect(getSectionBadgeStyle('#0f766e').color).toBe('#0f766e');
  });

  it('expone exactamente 7 menús principales sin duplicidades ni rutas vacías', () => {
    const paths = APP_ROUTES.map(r => r.path);
    expect(paths).toEqual([
      'inicio',
      'calendario',
      'trabajadores',
      'importacion',
      'informes',
      'mantenedores',
      'administracion',
    ]);
    expect(new Set(paths).size).toBe(7);
  });
});
