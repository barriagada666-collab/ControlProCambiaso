import React, { useEffect, useId, useRef } from 'react';

type IconName =
  | 'check' | 'chart' | 'users' | 'upload' | 'download' | 'history' | 'logout' | 'moon' | 'sun'
  | 'bell' | 'plus' | 'edit' | 'archive' | 'refresh' | 'camera' | 'search'
  | 'chevronLeft' | 'chevronRight' | 'menu' | 'trendingDown' | 'grid' | 'list' | 'alert' | 'mail' | 'undo' | 'file'
  | 'calendar' | 'shield' | 'settings' | 'sparkles' | 'eye' | 'eyeOff' | 'database' | 'trash';

const ICON_PATHS: Record<IconName, string> = {
  check: 'M5 13l4 4L19 7',
  chart: 'M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z',
  users: 'M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z',
  upload: 'M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12',
  download: 'M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4',
  history: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z',
  logout: 'M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1',
  moon: 'M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z',
  sun: 'M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z',
  bell: 'M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9',
  plus: 'M12 4v16m8-8H4',
  edit: 'M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.5L15.232 5.232z',
  archive: 'M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4',
  refresh: 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15',
  camera: 'M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9zM15 13a3 3 0 11-6 0 3 3 0 016 0z',
  search: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
  chevronLeft: 'M15 19l-7-7 7-7',
  chevronRight: 'M9 5l7 7-7 7',
  menu: 'M4 6h16M4 12h16M4 18h16',
  trendingDown: 'M13 17h8m0 0V9m0 8l-8-8-4 4-6-6',
  grid: 'M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z',
  list: 'M4 6h16M4 12h16M4 18h16',
  alert: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z',
  mail: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  undo: 'M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6',
  file: 'M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z',
  calendar: 'M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  settings: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
  sparkles: 'M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z',
  eye: 'M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z',
  eyeOff: 'M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21',
  database: 'M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4',
  trash: 'M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16',
};

export const Icon = ({ name, className }: { name: string; className?: string }) => {
  const sizeClass = className?.includes('w-') ? '' : 'w-6 h-6';
  const finalClass = `${sizeClass} shrink-0 ${className || ''}`.trim();
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className={finalClass}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
      focusable="false"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d={ICON_PATHS[name as IconName] ?? ICON_PATHS.check} />
    </svg>
  );
};

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'danger' | 'ghost' | 'glass';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  isLoading?: boolean;
  icon?: string;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-lg shadow-indigo-500/30',
  secondary: 'bg-white text-slate-800 border border-slate-300/90 hover:border-indigo-500 hover:bg-slate-50/70 dark:bg-gray-800 dark:text-slate-100 dark:border-gray-600 dark:hover:border-indigo-400',
  soft: 'bg-indigo-50 text-indigo-800 border border-indigo-200/70 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-200 dark:border-indigo-700/60',
  danger: 'bg-red-50 text-red-700 border border-red-200/70 hover:bg-red-100 dark:bg-red-900/35 dark:text-red-200 dark:border-red-800/60',
  ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-gray-200 dark:hover:bg-gray-800',
  glass: 'bg-white/80 backdrop-blur-sm hover:bg-white dark:bg-gray-800/80 dark:hover:bg-gray-800',
};

export const Button = ({
  children, variant = 'primary', size = 'md', className = '',
  isLoading = false, icon, type = 'button', disabled, ...props
}: ButtonProps) => (
  <button
    type={type}
    className={`flex items-center justify-center gap-2 font-bold rounded-xl transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none ${size === 'sm' ? 'px-3 py-2 text-sm' : 'px-4 py-2.5'} ${BUTTON_VARIANTS[variant]} ${className}`}
    disabled={isLoading || disabled}
    aria-busy={isLoading || undefined}
    {...props}
  >
    {isLoading ? (
      <span className="w-5 h-5 border-2 border-current border-t-transparent rounded-full animate-spin" aria-label="Cargando" />
    ) : (
      <>
        {icon && <Icon name={icon} className="w-5 h-5" />}
        {children}
      </>
    )}
  </button>
);

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  icon?: React.ReactNode;
}

export const Input = ({ label, error, icon, className = '', id, ...props }: InputProps) => {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-bold text-slate-600 dark:text-slate-300 uppercase mb-1.5">
          {label}
        </label>
      )}
      <div className="relative">
        {icon && <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 pointer-events-none">{icon}</div>}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`w-full px-4 py-3 rounded-xl border outline-none transition-all bg-white dark:bg-gray-900 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 ${icon ? 'pl-10' : ''} ${error ? 'border-red-500' : 'border-slate-300/90 dark:border-gray-600/80 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 dark:focus:ring-indigo-900/40'} ${className}`}
          {...props}
        />
      </div>
      {error && <p id={errorId} className="text-xs text-red-500 font-bold mt-1">{error}</p>}
    </div>
  );
};

export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  children: React.ReactNode;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  className?: string;
}

export const Card = ({ children, title, subtitle, className = '', ...props }: CardProps) => (
  <div {...props} className={`bg-white/95 dark:bg-gray-800/95 rounded-2xl surface-card ${className}`}>
    {(title || subtitle) && (
      <div>
        <div className="px-5 py-4">
          {title && <h3 className="font-bold text-base sm:text-lg text-slate-900 dark:text-white tracking-tight">{title}</h3>}
          {subtitle && <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{subtitle}</p>}
        </div>
        <div className="divider-fade" />
      </div>
    )}
    {children}
  </div>
);

export const BADGE_TONES = {
  active: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-200 dark:border-emerald-700/60',
  inactive: 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:border-slate-600',
  success: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/50 dark:text-emerald-200 dark:border-emerald-700/60',
  info: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-900/50 dark:text-sky-200 dark:border-sky-700/60',
  warning: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-900/50 dark:text-amber-200 dark:border-amber-700/60',
  danger: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-900/50 dark:text-rose-200 dark:border-rose-700/60',
  special: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-900/50 dark:text-violet-200 dark:border-violet-700/60',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-700/70 dark:text-slate-100 dark:border-slate-600',
} as const;

export type BadgeTone = keyof typeof BADGE_TONES;

export interface BadgeProps {
  children: React.ReactNode;
  color?: string;
  tone?: BadgeTone;
  className?: string;
}

export const Badge = ({ children, color, tone, className = '' }: BadgeProps) => (
  <span className={`inline-flex items-center justify-center min-h-[22px] px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wide leading-none whitespace-nowrap border ${tone ? BADGE_TONES[tone] : color ?? BADGE_TONES.neutral} ${className}`}>{children}</span>
);

export interface ToastProps {
  message: string;
  type: 'success' | 'error';
  onClose?: () => void;
}

export const Toast = ({ message, type, onClose }: ToastProps) => (
  <div
    role={type === 'error' ? 'alert' : 'status'}
    className={`flex items-center gap-3 px-4 py-3 rounded-xl shadow-2xl border animate-fadeIn ${type === 'success' ? 'bg-emerald-50 border-emerald-100 text-emerald-800' : 'bg-red-50 border-red-100 text-red-800'}`}
  >
    <Icon name={type === 'success' ? 'check' : 'bell'} className="w-5 h-5" />
    <span className="font-bold text-sm">{message}</span>
    {onClose && (
      <button onClick={onClose} className="ml-2 opacity-60 hover:opacity-100" aria-label="Cerrar notificación">
        <Icon name="plus" className="w-4 h-4 rotate-45" />
      </button>
    )}
  </div>
);

export interface BaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
}

const getFocusableElements = (root: HTMLElement | null): HTMLElement[] => {
  if (!root) return [];
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter(el => el.offsetParent !== null || root === document.activeElement);
};

const trapTabNavigation = (event: KeyboardEvent, container: HTMLElement | null) => {
  if (event.key !== 'Tab' || !container) return;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === container)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
};

export const BaseModal = ({ isOpen, onClose, title, children, footer, maxWidthClass = 'max-w-lg' }: BaseModalProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
      else trapTabNavigation(event, dialogRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      prevFocused?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : 'Diálogo'}
        tabIndex={-1}
        className={`bg-white dark:bg-gray-800 rounded-3xl shadow-2xl border border-slate-200/80 dark:border-gray-700/80 w-full ${maxWidthClass} overflow-hidden outline-none`}
      >
        <div className="px-6 py-4 flex justify-between items-center">
          <h3 className="font-bold text-lg text-slate-900 dark:text-white">{title}</h3>
          <button onClick={onClose} aria-label="Cerrar" className="text-slate-500 hover:text-slate-900 dark:text-gray-300 dark:hover:text-white transition-colors">
            <Icon name="plus" className="rotate-45" />
          </button>
        </div>
        <div className="divider-fade" />
        <div className="p-6 max-h-[70vh] overflow-y-auto">{children}</div>
        {footer && (
          <div>
            <div className="divider-fade" />
            <div className="p-4 bg-slate-50/80 dark:bg-gray-900/50 flex justify-end gap-3">{footer}</div>
          </div>
        )}
      </div>
    </div>
  );
};

export interface ConfirmationModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  type?: 'danger' | 'warning' | 'info';
  confirmText?: string;
  cancelText?: string;
  isLoading?: boolean;
}

export const ConfirmationModal = ({
  isOpen,
  title,
  message,
  onConfirm,
  onCancel,
  type = 'danger',
  confirmText = 'Confirmar',
  cancelText = 'Cancelar',
  isLoading = false,
}: ConfirmationModalProps) => {
  const alertRef = useRef<HTMLDivElement>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => { onCancelRef.current = onCancel; }, [onCancel]);

  useEffect(() => {
    if (!isOpen) return;
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelRef.current();
      else trapTabNavigation(event, alertRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    alertRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocused?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const styles = {
    danger: { bg: 'bg-red-100 dark:bg-red-900/30', text: 'text-red-600', btn: 'bg-red-600 hover:bg-red-700' },
    warning: { bg: 'bg-amber-100 dark:bg-amber-900/30', text: 'text-amber-600', btn: 'bg-amber-500 hover:bg-amber-600' },
    info: { bg: 'bg-blue-100 dark:bg-blue-900/30', text: 'text-blue-600', btn: 'bg-blue-600 hover:bg-blue-700' },
  }[type];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fadeIn">
      <div ref={alertRef} role="alertdialog" aria-modal="true" aria-label={title} tabIndex={-1} className="bg-white dark:bg-gray-800 rounded-3xl shadow-2xl max-w-sm w-full overflow-hidden animate-fadeIn outline-none">
        <div className="p-6 text-center">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${styles.bg}`}>
            <Icon name="alert" className={`w-8 h-8 ${styles.text}`} />
          </div>
          <h3 className="text-xl font-black text-slate-800 dark:text-white mb-2">{title}</h3>
          <p className="text-sm text-slate-500 dark:text-gray-400 mb-6 leading-relaxed">{message}</p>
          <div className="flex gap-3">
            <button type="button" disabled={isLoading} onClick={onCancel} className="flex-1 py-3 text-slate-600 dark:text-gray-300 font-bold hover:bg-slate-50 dark:hover:bg-gray-700 rounded-xl transition-colors disabled:opacity-50">{cancelText}</button>
            <button type="button" disabled={isLoading} onClick={onConfirm} className={`flex-1 py-3 text-white font-bold rounded-xl shadow-md transition-transform active:scale-95 disabled:opacity-50 ${styles.btn}`}>{isLoading ? 'Procesando…' : confirmText}</button>
          </div>
        </div>
      </div>
    </div>
  );
};
