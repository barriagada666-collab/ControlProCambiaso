import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { APP_ROUTES } from '../../config/appConfig';
import { Sidebar } from './Sidebar';
import { BreadcrumbItem, TopBar } from './TopBar';
import { Icon } from '../common/UiComponents';
import { UserRole } from '../../types/domain';

interface AppLayoutProps {
  currentView: string;
  setView: (view: string) => void;
}

export const AppLayout: React.FC<React.PropsWithChildren<AppLayoutProps>> = ({ children, currentView, setView }) => {
  const { user, logout, theme, toggleTheme, storageError, dismissStorageError, rolePermissions } = useApp();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true); // expandido en escritorio
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const currentRouteLabel = APP_ROUTES.find(route => route.path === currentView)?.label ?? 'Sistema';

  const breadcrumbs: BreadcrumbItem[] = [
    { label: 'Inicio', onClick: () => setView('inicio') },
    ...(currentView !== 'inicio'
      ? [{ label: currentRouteLabel, active: true }]
      : [{ label: 'Dashboard y Alertas', active: true }]),
  ];

  const navigate = (view: string) => {
    setView(view);
    setIsMobileMenuOpen(false);
  };

  return (
    <div className="flex h-screen bg-slate-50 dark:bg-gray-900 text-slate-800 dark:text-gray-100 font-sans overflow-hidden">
      <Sidebar
        isOpen={isSidebarOpen}
        setIsOpen={setIsSidebarOpen}
        currentView={currentView}
        setView={navigate}
        userRole={user?.role ?? UserRole.VIEWER}
        onLogout={logout}
      />

      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute inset-y-0 left-0 shadow-2xl">
            <Sidebar
              variant="mobile"
              isOpen
              setIsOpen={() => setIsMobileMenuOpen(false)}
              currentView={currentView}
              setView={navigate}
              userRole={user?.role ?? UserRole.VIEWER}
              onLogout={logout}
            />
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col h-screen overflow-hidden relative w-full">
        <TopBar
          breadcrumbs={breadcrumbs}
          user={user}
          toggleTheme={toggleTheme}
          isDark={theme === 'dark'}
          onMenuClick={() => setIsMobileMenuOpen(true)}
          onLogout={logout}
        />

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 relative">
          <div className="max-w-7xl mx-auto">
            {storageError && (
              <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
                <span>{storageError}</span>
                <button type="button" onClick={dismissStorageError} aria-label="Cerrar aviso" className="shrink-0 opacity-75 hover:opacity-100">
                  <Icon name="plus" className="w-4 h-4 rotate-45" />
                </button>
              </div>
            )}
            {children}
          </div>
        </main>

        {/* Navegación inferior en móvil */}
        <div className="divider-fade md:hidden" />
        <div className="md:hidden bg-white dark:bg-gray-850 flex items-center justify-around gap-1 px-2 py-1.5 overflow-x-auto pb-safe shrink-0 z-40 shadow-[0_-4px_10px_-2px_rgba(8,40,64,0.08)]">
          {APP_ROUTES.filter(route => user && (rolePermissions[user.role]?.includes(route.path) ?? (route.roles as readonly UserRole[]).includes(user.role))).map(route => (
            <button
              key={route.path}
              type="button"
              onClick={() => navigate(route.path)}
              aria-label={route.label}
              title={route.label}
              aria-current={currentView === route.path ? 'page' : undefined}
              className={`p-2.5 rounded-xl transition-colors flex flex-col items-center gap-0.5 shrink-0 ${currentView === route.path ? 'text-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 dark:text-indigo-200' : 'text-slate-600 dark:text-slate-300'}`}
            >
              <Icon name={route.icon} className="w-5 h-5" />
            </button>
          ))}
          <button type="button" onClick={logout} aria-label="Cerrar sesión" className="p-2.5 rounded-xl text-slate-600 dark:text-slate-300 hover:text-red-600 flex flex-col items-center gap-0.5 shrink-0">
            <Icon name="logout" className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};
