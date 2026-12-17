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
  const [isSidebarOpen, setIsSidebarOpen] = useState(true); // colapsado en escritorio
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
    <div className="flex h-screen bg-slate-50 dark:bg-gray-900 text-slate-800 dark:text-gray-100 font-sans overflow-hidden transition-colors duration-300">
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

        <main className="flex-1 overflow-y-auto p-4 sm:p-6 relative transition-all duration-300">
          <div className="max-w-7xl mx-auto">
            {storageError && (
              <div role="alert" className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
                <span>{storageError}</span>
                <button onClick={dismissStorageError} aria-label="Cerrar aviso" className="shrink-0 opacity-70 hover:opacity-100">
                  <Icon name="plus" className="w-4 h-4 rotate-45" />
                </button>
              </div>
            )}
            {children}
          </div>
        </main>

        {/* Navegación inferior en móvil */}
        <div className="md:hidden bg-white dark:bg-gray-850 border-t border-slate-200 dark:border-gray-800 flex justify-around p-2 pb-safe shrink-0 z-40 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
          {APP_ROUTES.filter(route => user && (rolePermissions[user.role]?.includes(route.path) ?? (route.roles as readonly UserRole[]).includes(user.role))).slice(0, 4).map(route => (
            <button
              key={route.path}
              onClick={() => navigate(route.path)}
              aria-label={route.label}
              aria-current={currentView === route.path ? 'page' : undefined}
              className={`p-3 rounded-xl transition-colors flex flex-col items-center gap-1 ${currentView === route.path ? 'text-indigo-600 bg-indigo-50 dark:bg-indigo-900/20' : 'text-slate-400'}`}
            >
              <Icon name={route.icon} className="w-6 h-6" />
            </button>
          ))}
          <button onClick={logout} aria-label="Cerrar sesión" className="p-3 rounded-xl text-slate-400 hover:text-red-500 flex flex-col items-center gap-1">
            <Icon name="logout" className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
};
