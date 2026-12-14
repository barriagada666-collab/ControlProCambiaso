import { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastState {
  message: string;
  type: 'success' | 'error';
}

/**
 * Toast con autodescarte y limpieza del temporizador al desmontar
 * (evita actualizar estado en componentes desmontados).
 */
export const useToast = (durationMs = 3500) => {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const hideToast = useCallback(() => {
    clearTimer();
    setToast(null);
  }, [clearTimer]);

  const showToast = useCallback((message: string, type: ToastState['type'] = 'success') => {
    clearTimer();
    setToast({ message, type });
    timer.current = setTimeout(() => setToast(null), durationMs);
  }, [clearTimer, durationMs]);

  useEffect(() => clearTimer, [clearTimer]);

  return { toast, showToast, hideToast };
};
