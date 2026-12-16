import { useCallback, useEffect, useState } from 'react';
import { APP_CONFIG } from '../config/appConfig';
import { loadSections, sanitizeSections, saveSections } from '../context/appStorage';

/**
 * Secciones (áreas) de la empresa, persistidas y validadas.
 */
export const useSections = (persistLocal = true) => {
  const [sections, setSections] = useState<string[]>(() =>
    loadSections(APP_CONFIG.defaultSections)
  );

  useEffect(() => {
    if (persistLocal) saveSections(sections);
  }, [sections, persistLocal]);

  const addSection = useCallback((newSection: string): boolean => {
    const trimmed = newSection.trim().slice(0, 80);
    if (!trimmed || sections.some(s => s.toLowerCase() === trimmed.toLowerCase())) return false;
    setSections(prev =>
      prev.some(s => s.toLowerCase() === trimmed.toLowerCase()) ? prev : [...prev, trimmed]
    );
    return true;
  }, [sections]);

  const replaceSections = useCallback((nextSections: string[]) => {
    setSections(sanitizeSections(nextSections) ?? []);
  }, []);

  const removeSection = useCallback((sectionToRemove: string) => {
    setSections(prev => prev.filter(s => s !== sectionToRemove));
  }, []);

  const resetSections = useCallback(() => {
    setSections(sanitizeSections(APP_CONFIG.defaultSections) ?? []);
  }, []);

  return { sections, addSection, replaceSections, removeSection, resetSections };
};
