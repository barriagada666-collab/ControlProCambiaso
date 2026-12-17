
import React, { useEffect, useRef, useState } from 'react';
import { Icon, Badge } from '../common/UiComponents';
import { User } from '../../types/domain';
import { useNotifications } from '../../context/NotificationsContext';
import { useApp } from '../../context/AppContext';

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
  active?: boolean;
}

interface TopBarProps {
  breadcrumbs: BreadcrumbItem[];
  user: User | null;
  toggleTheme: () => void;
  isDark: boolean;
  onMenuClick: () => void;
  onLogout: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({ breadcrumbs, user, toggleTheme, isDark, onMenuClick, onLogout }) => {
  const { alerts, dismissAlert } = useNotifications();
  const { backendMode } = useApp();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const activeBreadcrumb = breadcrumbs.find(b => b.active) ?? breadcrumbs[breadcrumbs.length - 1];

  // Cierra los menús con Escape o al hacer clic fuera de la zona de acciones.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowNotifications(false);
        setShowProfileMenu(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && actionsRef.current && !actionsRef.current.contains(target)) {
        setShowNotifications(false);
        setShowProfileMenu(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, []);

  return (
    <header className="h-20 bg-white dark:bg-gray-900 flex items-center justify-between gap-3 px-4 md:px-6 relative z-30 shrink-0">
       <div className="divider-fade absolute bottom-0 left-0 right-0 pointer-events-none" />
       {/* Mobile Menu Toggle & Title */}
       <div className="md:hidden flex items-center gap-4">
          <button
            type="button"
            aria-label="Abrir menú de navegación"
            onClick={onMenuClick}
            className="p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
          >
            <Icon name="menu" className="w-6 h-6" />
          </button>
          <span className="font-black text-lg text-slate-800 dark:text-white truncate">{activeBreadcrumb?.label}</span>
       </div>
       
       {/* Desktop Breadcrumbs */}
       <div className="hidden md:flex flex-col justify-center min-w-0 flex-1">
          <nav className="flex items-center text-xs font-bold text-slate-600 dark:text-slate-300 mb-1 space-x-1.5 whitespace-nowrap overflow-hidden">
             <button
               type="button"
               onClick={breadcrumbs[0]?.onClick}
               className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
             >
                <Icon name="grid" className="w-3 h-3" />
                <span>Sistema</span>
             </button>
             {breadcrumbs.map((item, index) => (
               <React.Fragment key={index}>
                 <Icon name="chevronRight" className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                 <button
                    type="button"
                    onClick={item.onClick}
                    disabled={!item.onClick || item.active}
                    className={`
                      px-2 py-0.5 rounded-md transition-colors
                      ${item.active 
                        ? 'text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/40 cursor-default' 
                        : 'hover:text-slate-900 dark:hover:text-white cursor-pointer'
                      }
                    `}
                 >
                   {item.label}
                 </button>
               </React.Fragment>
             ))}
          </nav>
          <h1 className="text-xl font-black text-slate-900 dark:text-white tracking-tight leading-none">
            {activeBreadcrumb?.label}
          </h1>
       </div>
       
       {/* Right Actions Area */}
       <div ref={actionsRef} className="flex items-center gap-2 lg:gap-3 shrink-0 relative z-40">
          <span
            title={backendMode === 'api' ? 'Conectado a PostgreSQL vía API' : 'Almacenamiento local del navegador'}
            className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wide whitespace-nowrap shrink-0 ${backendMode === 'api' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : 'bg-slate-100 text-slate-700 dark:bg-gray-800 dark:text-slate-300'}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${backendMode === 'api' ? 'bg-emerald-500' : 'bg-slate-500'}`} />
            {backendMode === 'api' ? 'API DB' : 'Local'}
          </span>
          
          {/* Notifications */}
          <div className="relative">
              <button
                   type="button"
                   aria-label="Notificaciones"
                   aria-expanded={showNotifications}
                   onClick={() => {
                     setShowProfileMenu(false);
                     setShowNotifications(prev => !prev);
                   }}
                   className="relative w-10 h-10 rounded-full flex items-center justify-center bg-slate-100/80 hover:bg-slate-200/80 dark:bg-gray-800 dark:hover:bg-gray-700 border border-slate-200/70 dark:border-gray-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                 >
                 <Icon name="bell" className="w-5 h-5" />
                 {alerts.length > 0 && (
                   <span className="absolute top-2 right-2 w-2 h-2 bg-red-500 rounded-full ring-2 ring-white dark:ring-gray-800 animate-pulse pointer-events-none"></span>
                 )}
              </button>
              
              {/* Notification Dropdown */}
              {showNotifications && (
                <div className="surface-card bg-white dark:bg-gray-800 absolute right-0 mt-3 w-80 rounded-2xl shadow-2xl shadow-slate-900/15 dark:shadow-black/60 z-50 overflow-hidden origin-top-right">
                      <div className="p-4 font-bold text-sm flex justify-between items-center bg-slate-50/70 dark:bg-gray-900/60 text-slate-800 dark:text-white">
                        <span>Notificaciones</span>
                        {alerts.length > 0 && <Badge className="bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200">{alerts.length} Nuevas</Badge>}
                      </div>
                      <div className="divider-fade" />
                      <div className="max-h-80 overflow-y-auto p-2 space-y-1 custom-scrollbar">
                          {alerts.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-8 text-slate-600 dark:text-slate-300">
                               <Icon name="bell" className="w-8 h-8 mb-2 opacity-40" />
                               <span className="text-xs font-medium">Sin novedades</span>
                            </div>
                          ) : alerts.map(a => (
                              <div key={a.id} className={`group p-3 rounded-xl text-xs border flex gap-3 transition-all ${a.type === 'danger' ? 'bg-red-50/60 border-red-200/80 text-red-900 dark:bg-red-900/20 dark:border-red-800/50 dark:text-red-200 hover:bg-red-50' : 'bg-blue-50/60 border-blue-200/80 text-blue-900 dark:bg-blue-900/20 dark:border-blue-800/50 dark:text-blue-200 hover:bg-blue-50'}`}>
                                  <div className={`w-1.5 self-stretch rounded-full shrink-0 ${a.type === 'danger' ? 'bg-red-500' : 'bg-blue-500'}`}></div>
                                  <div className="flex-1">
                                    <strong className="block mb-0.5 text-sm">{a.title}</strong>
                                    <p className="opacity-90 leading-relaxed">{a.message}</p>
                                    <span className="text-[10px] opacity-75 mt-1 block">{a.date}</span>
                                  </div>
                                  <button
                                    type="button"
                                    aria-label="Descartar alerta"
                                    onClick={(e) => { e.stopPropagation(); dismissAlert(a.id); }}
                                    className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white h-6 w-6 flex items-center justify-center rounded-full hover:bg-black/5 transition-colors sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                                  >
                                    ✕
                                  </button>
                              </div>
                          ))}
                      </div>
                  </div>
              )}
          </div>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Activar modo claro' : 'Activar modo oscuro'}
            className="w-10 h-10 rounded-full hidden sm:flex items-center justify-center bg-slate-100/80 hover:bg-slate-200/80 dark:bg-gray-800 dark:hover:bg-gray-700 border border-slate-200/70 dark:border-gray-700 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
              <Icon name={isDark ? 'sun' : 'moon'} className="w-5 h-5" />
          </button>
          
          {/* User Profile Dropdown */}
          <div className="divider-fade-v h-7 my-auto hidden sm:block mx-1" />
          <div className="relative pl-1 sm:pl-2">
              <button
                type="button"
                onClick={() => { setShowNotifications(false); setShowProfileMenu(prev => !prev); }}
                className="flex items-center gap-3 outline-none group cursor-pointer"
                aria-label="Menú de usuario"
                aria-haspopup="menu"
                aria-expanded={showProfileMenu}
              >
                  <div className="text-right hidden lg:block">
                      <p className="text-xs font-bold text-slate-800 dark:text-white group-hover:text-indigo-600">{user?.name}</p>
                      <div className="flex justify-end">
                        <span className="text-[10px] text-slate-700 dark:text-slate-300 uppercase tracking-wide font-semibold bg-slate-100 dark:bg-gray-800 px-1.5 py-0.5 rounded-md group-hover:bg-indigo-50 dark:group-hover:bg-indigo-900/20">
                            {user?.role}
                        </span>
                      </div>
                  </div>
                  <div className="relative">
                    <div className="w-10 h-10 rounded-full bg-linear-to-tr from-indigo-600 to-indigo-800 text-white flex items-center justify-center font-bold border-2 border-white dark:border-gray-700 shadow-md overflow-hidden">
                        {user?.avatar ? (
                          <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" />
                        ) : (
                          <span>{user?.name?.[0]}</span>
                        )}
                    </div>
                    <div className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 border-2 border-white dark:border-gray-800 rounded-full"></div>
                  </div>
              </button>

              {/* Profile Menu */}
              {showProfileMenu && (
                   <div className="surface-card bg-white dark:bg-gray-800 absolute right-0 mt-4 w-60 rounded-2xl shadow-xl shadow-slate-900/15 dark:shadow-black/60 z-50 overflow-hidden origin-top-right">
                       <div className="p-5 bg-slate-50/70 dark:bg-gray-900/60 text-center">
                           <div className="w-16 h-16 rounded-full bg-linear-to-tr from-indigo-600 to-indigo-800 text-white flex items-center justify-center font-bold text-2xl shadow-lg mx-auto mb-3 overflow-hidden border-2 border-white dark:border-gray-700">
                              {user?.avatar ? (
                                <img src={user.avatar} alt={user.name} className="w-full h-full object-cover" />
                              ) : (
                                <span>{user?.name?.[0] ?? '?'}</span>
                              )}
                           </div>
                           <h4 className="font-bold text-slate-800 dark:text-white">{user?.name}</h4>
                           <p className="text-xs text-slate-600 dark:text-slate-300 font-medium mt-0.5">{user?.role}</p>
                       </div>
                       <div className="divider-fade" />
                       <div className="p-2">
                           <button type="button" onClick={toggleTheme} className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-slate-50 dark:hover:bg-gray-700 text-slate-700 dark:text-slate-200 text-sm font-bold transition-colors sm:hidden">
                               <Icon name={isDark ? 'sun' : 'moon'} className="w-5 h-5" />
                               {isDark ? 'Modo Claro' : 'Modo Oscuro'}
                           </button>
                           <button type="button" onClick={onLogout} className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-red-50 dark:hover:bg-red-900/20 text-red-700 dark:text-red-300 text-sm font-bold transition-colors">
                               <Icon name="logout" className="w-5 h-5" />
                               Cerrar Sesión
                           </button>
                       </div>
                   </div>
              )}
          </div>
       </div>
    </header>
  );
};
