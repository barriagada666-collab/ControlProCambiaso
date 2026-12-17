import React from 'react';
import { useApp } from '../../context/AppContext';
import { APP_CONFIG, APP_ROUTES } from '../../config/appConfig';
import { Icon } from '../common/UiComponents';
import { BrandLogo } from '../common/BrandLogo';
import { UserRole } from '../../types/domain';

interface SidebarProps {
  isOpen: boolean;
  setIsOpen: (value: boolean) => void;
  currentView: string;
  setView: (view: string) => void;
  userRole: UserRole;
  onLogout: () => void;
  variant?: 'desktop' | 'mobile';
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen, setIsOpen, currentView, setView, userRole, onLogout, variant = 'desktop',
}) => {
  const isMobile = variant === 'mobile';
  const { rolePermissions } = useApp();
  const allowedPaths = rolePermissions[userRole];
  const allowedRoutes = APP_ROUTES.filter(route =>
    allowedPaths ? allowedPaths.includes(route.path) : route.roles.includes(userRole)
  );

  return (
    <aside
      aria-label="Navegación principal"
      className={`${isMobile ? 'flex w-72 h-full' : `${isOpen ? 'w-72' : 'w-20'} hidden md:flex`} bg-white dark:bg-gray-850 flex-col transition-[width] duration-300 ease-in-out z-20 relative shadow-[4px_0_24px_-12px_rgba(8,40,64,0.12)]`}
    >
      {!isMobile && <div className="divider-fade-v absolute right-0 top-0 bottom-0 pointer-events-none" />}
      <div
        className="min-h-[84px] px-4 py-3 flex items-center justify-center relative border-b-2 shrink-0"
        style={{ backgroundColor: '#082840', borderBottomColor: '#c8a878' }}
      >
        <BrandLogo compact={!isOpen} showSubtitle={isOpen} centered />
        {isMobile && (
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Cerrar menú"
            className="absolute right-3 top-3 p-1 text-slate-200 hover:text-white"
          >
            <Icon name="plus" className="rotate-45 w-5 h-5" />
          </button>
        )}
      </div>

      <nav className="flex-1 py-6 px-3 space-y-2 overflow-y-auto">
        {allowedRoutes.map(route => (
          <button
            key={route.path}
            type="button"
            title={!isOpen ? route.label : undefined}
            aria-label={route.label}
            onClick={() => setView(route.path)}
            aria-current={currentView === route.path ? 'page' : undefined}
            className={`w-full flex items-center gap-4 px-3 py-3 rounded-xl font-bold transition-all ${currentView === route.path ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/25' : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-gray-800 hover:text-indigo-700 dark:hover:text-indigo-300'}`}
          >
            <span className="w-6 h-6 flex justify-center"><Icon name={route.icon} /></span>
            <span className={`${isOpen ? 'opacity-100 w-auto' : 'opacity-0 w-0 hidden'} transition-all whitespace-nowrap`}>{route.label}</span>
          </button>
        ))}
      </nav>

      <div className="divider-fade" />
      <div className="p-4">
        {!isMobile && (
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? 'Contraer menú' : 'Expandir menú'}
            className="w-full p-2 hover:bg-slate-100 dark:hover:bg-gray-800 rounded-lg flex justify-center mb-2 text-slate-600 dark:text-slate-300"
          >
            <Icon name={isOpen ? 'chevronLeft' : 'chevronRight'} />
          </button>
        )}
        <button
          type="button"
          title={!isOpen ? 'Salir' : undefined}
          aria-label="Cerrar sesión"
          onClick={onLogout}
          className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-300/80 dark:border-gray-600/80 hover:bg-red-50 dark:hover:bg-red-900/25 hover:text-red-700 dark:hover:text-red-300 transition-colors font-bold text-sm text-slate-700 dark:text-gray-200 justify-center"
        >
          <Icon name="logout" />
          {isOpen && <span>Salir</span>}
        </button>
        <p className="mt-2.5 text-center text-[10px] font-bold tracking-wider text-slate-500 dark:text-slate-400">
          {isOpen ? `ControlPro Cambiaso v${APP_CONFIG.version}` : `v${APP_CONFIG.version}`}
        </p>
      </div>
    </aside>
  );
};
