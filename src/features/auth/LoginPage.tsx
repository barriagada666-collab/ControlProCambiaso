import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserRole } from '../../types/domain';
import { APP_CONFIG } from '../../config/appConfig';
import { Card, Icon } from '../../components/common/UiComponents';

export const LoginPage = () => {
  const { login } = useApp();
  const [isLoading, setIsLoading] = useState<UserRole | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const handleLogin = (role: UserRole) => {
    if (isLoading) return;
    setIsLoading(role);
    // Pequeña transición visual; el login real es local e inmediato.
    timer.current = setTimeout(() => {
      login(role);
      setIsLoading(null);
    }, 250);
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-100 via-indigo-50 to-slate-200 dark:from-gray-900 dark:via-gray-900 dark:to-gray-800 flex items-center justify-center p-4 font-sans">
       <Card className="w-full max-w-md overflow-hidden shadow-2xl border-0 animate-fadeIn">
          <div className="p-10 pb-8 text-center bg-white dark:bg-gray-800 relative">
             <h2 className="text-3xl font-black text-slate-800 dark:text-white tracking-tight">Bienvenido</h2>
             <p className="text-slate-500 dark:text-gray-400 mt-2 text-sm font-medium">Sistema de Control de Asistencia Corporativo</p>
          </div>
          
          <div className="p-8 pt-4 space-y-4 bg-slate-50 dark:bg-gray-900/50">
             <button 
                onClick={() => handleLogin(UserRole.ADMIN)} 
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border-2 border-transparent hover:border-indigo-500 hover:shadow-xl hover:shadow-indigo-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                      {isLoading === UserRole.ADMIN ? <div className="w-5 h-5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="upload" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-indigo-600 transition-colors">Administrador</span>
                       <span className="block text-xs text-slate-400 font-semibold uppercase tracking-wide">Acceso total</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-300 group-hover:text-indigo-500 transform group-hover:translate-x-1 transition-all" />
             </button>

             <button 
                onClick={() => handleLogin(UserRole.SUPERVISOR)} 
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border-2 border-transparent hover:border-emerald-500 hover:shadow-xl hover:shadow-emerald-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                       {isLoading === UserRole.SUPERVISOR ? <div className="w-5 h-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="users" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-emerald-600 transition-colors">Supervisor</span>
                       <span className="block text-xs text-slate-400 font-semibold uppercase tracking-wide">Gestión de Equipos</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-300 group-hover:text-emerald-500 transform group-hover:translate-x-1 transition-all" />
             </button>

             <button 
                onClick={() => handleLogin(UserRole.VIEWER)} 
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border-2 border-transparent hover:border-sky-500 hover:shadow-xl hover:shadow-sky-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-sky-50 text-sky-600 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                       {isLoading === UserRole.VIEWER ? <div className="w-5 h-5 border-2 border-sky-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="search" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-sky-600 transition-colors">Visualizador</span>
                       <span className="block text-xs text-slate-400 font-semibold uppercase tracking-wide">Solo Lectura</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-300 group-hover:text-sky-500 transform group-hover:translate-x-1 transition-all" />
             </button>
          </div>
          
          <div className="p-5 text-center border-t border-slate-100 dark:border-gray-800 bg-white dark:bg-gray-800">
              <p className="text-[10px] text-slate-400 uppercase font-bold tracking-widest opacity-70">Powered by {APP_CONFIG.brandName}</p>
          </div>
       </Card>
    </div>
  );
};