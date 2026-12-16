import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserRole } from '../../types/domain';
import { APP_CONFIG } from '../../config/appConfig';
import { Button, Card, Icon } from '../../components/common/UiComponents';

export const LoginPage = () => {
  const { login, loginWithToken } = useApp();
  const [isLoading, setIsLoading] = useState<UserRole | 'TOKEN' | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [tokenInput, setTokenInput] = useState('');

  const handleLogin = async (role: UserRole, forceLocal = false) => {
    if (isLoading) return;
    setIsLoading(role);
    setAuthError(null);
    try {
      const outcome = await login(role, { forceLocal });
      if (!outcome.ok) {
        if (outcome.requiresToken) setShowTokenForm(true);
        setAuthError(outcome.message ?? 'No se pudo iniciar sesión.');
      }
    } finally {
      setIsLoading(null);
    }
  };

  const handleTokenSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isLoading) return;
    setIsLoading('TOKEN');
    setAuthError(null);
    try {
      const outcome = await loginWithToken(tokenInput);
      if (!outcome.ok) setAuthError(outcome.message ?? 'Token inválido.');
    } finally {
      setIsLoading(null);
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-slate-100 via-indigo-50 to-slate-200 dark:from-gray-900 dark:via-gray-900 dark:to-gray-800 flex items-center justify-center p-4 font-sans">
       <Card className="w-full max-w-md overflow-hidden shadow-2xl border-0 animate-fadeIn">
          <div className="p-10 pb-8 text-center bg-white dark:bg-gray-800 relative">
             <h2 className="text-3xl font-black text-slate-800 dark:text-white tracking-tight">Bienvenido</h2>
             <p className="text-slate-500 dark:text-gray-400 mt-2 text-sm font-medium">Sistema de Control de Asistencia Corporativo</p>
          </div>
          
          <div className="p-8 pt-4 space-y-4 bg-slate-50 dark:bg-gray-900/50">
             {authError && (
               <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                 {authError}
               </div>
             )}

             {showTokenForm ? (
               <form onSubmit={e => void handleTokenSubmit(e)} className="space-y-3 bg-white dark:bg-gray-800 p-4 rounded-2xl border border-slate-200 dark:border-gray-700">
                 <label htmlFor="oidc-token" className="block text-xs font-bold text-slate-600 dark:text-gray-300 uppercase">
                   Token Bearer (OIDC / JWT)
                 </label>
                 <textarea
                   id="oidc-token"
                   className="w-full p-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-900 text-xs font-mono h-24 outline-none focus:ring-2 focus:ring-indigo-500 dark:text-white"
                   placeholder="Pega aquí tu token JWT emitido por Keycloak…"
                   value={tokenInput}
                   onChange={e => setTokenInput(e.target.value)}
                 />
                 <div className="flex gap-2">
                   <Button type="submit" isLoading={isLoading === 'TOKEN'} className="flex-1">Ingresar con token</Button>
                   <Button type="button" variant="secondary" onClick={() => void handleLogin(UserRole.ADMIN, true)}>Modo local</Button>
                 </div>
               </form>
             ) : (
             <>
             <button 
                onClick={() => void handleLogin(UserRole.ADMIN)} 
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
                onClick={() => void handleLogin(UserRole.SUPERVISOR)} 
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
                onClick={() => void handleLogin(UserRole.VIEWER)} 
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
             </>
             )}
          </div>
          
          <div className="p-5 text-center border-t border-slate-100 dark:border-gray-800 bg-white dark:bg-gray-800">
              <p className="text-[10px] text-slate-400 uppercase font-bold tracking-widest opacity-70">Powered by {APP_CONFIG.brandName}</p>
          </div>
       </Card>
    </div>
  );
};