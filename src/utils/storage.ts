import { logEvent } from './logger';

/**
 * Acceso seguro a almacenamiento local.
 * - Nunca lanza: modo privado, cuota llena o JSON corrupto devuelven el fallback.
 * - Permite inyectar otro Storage para pruebas.
 */

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const getLocalStorage = (): KeyValueStorage | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
};

export const readJson = <T>(
  key: string,
  fallback: T,
  validate?: (value: unknown) => T | null,
  storage: KeyValueStorage | null = getLocalStorage()
): T => {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!validate) return parsed as T;
    return validate(parsed) ?? fallback;
  } catch {
    return fallback;
  }
};

export const writeJson = (
  key: string,
  value: unknown,
  storage: KeyValueStorage | null = getLocalStorage()
): boolean => {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    logEvent('warn', 'storage', 'writeJson', `No se pudo guardar "${key}" en localStorage`, { err: error });
    return false;
  }
};

export const readString = (
  key: string,
  fallback: string,
  storage: KeyValueStorage | null = getLocalStorage()
): string => {
  if (!storage) return fallback;
  try {
    return storage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};

export const writeString = (
  key: string,
  value: string,
  storage: KeyValueStorage | null = getLocalStorage()
): boolean => {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch (error) {
    logEvent('warn', 'storage', 'writeString', `No se pudo guardar "${key}" en localStorage`, { err: error });
    return false;
  }
};
