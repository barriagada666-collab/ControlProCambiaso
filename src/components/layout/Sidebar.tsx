
import React from 'react';
import { APP_ROUTES } from '../../config/appConfig';
import { Icon } from '../common/UiComponents';
import { UserRole } from '../../types/domain';

interface SidebarProps {
  isOpen: boolean;
  setIsOpen: (v: boolean) => void;
  currentView: string;
  setView: (v: string) => void;
  userRole: UserRole;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ isOpen, setIsOpen, currentView, setView, userRole, onLogout }) => {
  const allowedRoutes = APP_ROUTES.filter(r => r.roles.includes(userRole));

  return (
    <aside className={`${isOpen ? 'w-72' : 'w-20'} bg-white dark:bg-gray-850 border-r border-slate-200 dark:border-gray-800 flex flex-col transition-all duration-300 ease-in-out z-20 shadow-xs hidden md:flex`}>
      <div className="p-6 flex items-center justify-center border-b border-slate-50 dark:border-gray-800">
          {isOpen ? <span className="font-black text-xl text-slate-800 dark:text-white">Asistencia<span className="text-indigo-600">Pro</span></span> : <div className="w-8 h-8 bg-indigo-600 rounded-lg"></div>}
      </div>

      <nav className="flex-1 py-6 px-3 space-y-2 overflow-y-auto">
        {allowedRoutes.map((route) => (
            <button 
              key={route.path} 
              onClick={() => setView(route.path)}
              className={`w-full flex items-center gap-4 px-3 py-3 rounded-xl font-bold transition-all ${currentView === route.path ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-500/30' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-gray-800 hover:text-indigo-600'}`}
            >
              <div className="w-6 h-6 flex justify-center"><Icon name={route.icon} /></div>
              <span className={`${isOpen ? 'opacity-100 w-auto' : 'opacity-0 w-0 hidden'} transition-all whitespace-nowrap`}>{route.label}</span>
            </button>
        ))}

      </nav>

      <div className="p-4 border-t border-slate-100 dark:border-gray-800">
         <button onClick={() => setIsOpen(!isOpen)} className="w-full p-2 hover:bg-slate-100 dark:hover:bg-gray-800 rounded-lg flex justify-center mb-2 text-slate-400">
           <Icon name={isOpen ? "chevronLeft" : "chevronRight"} />
         </button>
         <button onClick={onLogout} className="w-full flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-gray-700 hover:bg-red-50 dark:hover:bg-red-900/20 hover:text-red-600 transition-colors font-bold text-sm text-slate-600 dark:text-gray-400 justify-center">
            <Icon name="logout" /> 
            {isOpen && <span>Salir</span>}
         </button>
      </div>
    </aside>
  );
};
