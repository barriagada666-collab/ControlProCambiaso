import { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { UserRole } from '../../types/domain';
import { APP_CONFIG } from '../../config/appConfig';
import { Button, Card, Icon } from '../../components/common/UiComponents';
import { BrandLogo } from '../../components/common/BrandLogo';
import cambiasoBanner from '../../assets/branding/cambiaso-industrial-banner.jpg';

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
    if (!tokenInput.trim()) {
      setAuthError('Pega un token JWT válido antes de intentar iniciar sesión.');
      return;
    }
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
    <div
      className="min-h-screen flex items-center justify-center p-4 font-sans"
      style={{
        background: 'linear-gradient(135deg, #082840 0%, #025e87 48%, #f0f8f9 100%)',
      }}
    >
       <Card className="w-full max-w-4xl overflow-hidden shadow-2xl border border-slate-200/30 animate-fadeIn grid grid-cols-1 lg:grid-cols-12">
          {/* Panel visual corporativo Cambiaso */}
          <div
            className="lg:col-span-5 relative flex flex-col justify-between items-center text-center p-8 text-white min-h-[240px]"
            style={{ backgroundColor: '#082840' }}
          >
            <img
              src={cambiasoBanner}
              alt="Cambiaso División Mantención Industrial Placilla Valparaíso"
              className="absolute inset-0 w-full h-full object-cover object-left opacity-40"
            />
            <div
              className="absolute inset-0"
              style={{
                background: 'linear-gradient(180deg, rgba(8,40,64,0.9) 0%, rgba(2,94,135,0.68) 60%, rgba(8,40,64,0.95) 100%)',
              }}
            />
            <div className="relative z-10 w-full flex justify-center pt-2">
              <BrandLogo centered />
            </div>
            <div className="relative z-10 mt-8 pt-4 border-t w-full" style={{ borderColor: 'rgba(200,168,120,0.4)' }}>
              <p className="text-xs font-black uppercase tracking-[0.18em]" style={{ color: '#c8a878' }}>
                Cambiaso S.A.C. · Desde 1875
              </p>
              <p className="text-sm font-bold text-white/95 mt-1.5">
                Control Integral de Asistencia y Gestión Operativa
              </p>
              <p className="text-[11px] text-slate-300 mt-1">
                División Industrial · Placilla, Valparaíso
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col justify-between bg-white dark:bg-gray-800">
          <div className="p-8 pb-4 text-left bg-white dark:bg-gray-800 relative">
             <span className="inline-block text-[10px] font-black uppercase tracking-[0.2em] px-2.5 py-1 rounded-full mb-2" style={{ backgroundColor: '#f0f8f9', color: '#025e87' }}>
               Portal Corporativo
             </span>
             <h2 className="text-2xl font-black text-slate-800 dark:text-white tracking-tight">
               Iniciar Sesión
             </h2>
             <p className="text-slate-600 dark:text-slate-300 mt-1 text-sm font-medium">Selecciona tu perfil operativo o ingresa con token institucional</p>
          </div>
          <div className="divider-fade" />
          
          <div className="p-8 pt-5 space-y-4 bg-slate-50/70 dark:bg-gray-900/50 flex-1">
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
                 <div className="flex flex-wrap gap-2">
                   <Button type="submit" isLoading={isLoading === 'TOKEN'} className="flex-1">Ingresar con token</Button>
                   <Button type="button" variant="secondary" onClick={() => void handleLogin(UserRole.ADMIN, true)}>Modo local</Button>
                   <Button type="button" variant="ghost" onClick={() => { setShowTokenForm(false); setAuthError(null); }}>Volver</Button>
                 </div>
               </form>
             ) : (
             <>
             <button
                type="button"
                onClick={() => void handleLogin(UserRole.ADMIN)}
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border border-slate-200/80 dark:border-gray-700 hover:border-indigo-500 hover:shadow-xl hover:shadow-indigo-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-indigo-50 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-200 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                      {isLoading === UserRole.ADMIN ? <div className="w-5 h-5 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="shield" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-indigo-600 transition-colors">Administrador</span>
                       <span className="block text-xs text-slate-600 dark:text-slate-300 font-semibold uppercase tracking-wide">Acceso total</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-500 group-hover:text-indigo-600 transform group-hover:translate-x-1 transition-all" />
             </button>

             <button
                type="button"
                onClick={() => void handleLogin(UserRole.SUPERVISOR)}
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border border-slate-200/80 dark:border-gray-700 hover:border-emerald-500 hover:shadow-xl hover:shadow-emerald-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                       {isLoading === UserRole.SUPERVISOR ? <div className="w-5 h-5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="users" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-emerald-600 transition-colors">Supervisor</span>
                       <span className="block text-xs text-slate-600 dark:text-slate-300 font-semibold uppercase tracking-wide">Gestión de Equipos</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-500 group-hover:text-emerald-600 transform group-hover:translate-x-1 transition-all" />
             </button>

             <button
                type="button"
                onClick={() => void handleLogin(UserRole.VIEWER)}
                disabled={isLoading !== null}
                className="w-full p-4 flex items-center justify-between bg-white dark:bg-gray-800 border border-slate-200/80 dark:border-gray-700 hover:border-sky-500 hover:shadow-xl hover:shadow-sky-500/10 rounded-2xl transition-all duration-300 group active:scale-95"
             >
                <div className="flex items-center gap-4">
                   <div className="w-12 h-12 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200 rounded-xl flex items-center justify-center group-hover:scale-110 group-hover:rotate-3 transition-all duration-300 shadow-xs">
                       {isLoading === UserRole.VIEWER ? <div className="w-5 h-5 border-2 border-sky-600 border-t-transparent rounded-full animate-spin"/> : <Icon name="eye" className="w-6 h-6" />}
                   </div>
                   <div className="text-left">
                       <span className="block font-black text-slate-800 dark:text-white text-base group-hover:text-sky-600 transition-colors">Visualizador</span>
                       <span className="block text-xs text-slate-600 dark:text-slate-300 font-semibold uppercase tracking-wide">Solo Lectura</span>
                   </div>
                </div>
                <Icon name="chevronRight" className="w-5 h-5 text-slate-500 group-hover:text-sky-600 transform group-hover:translate-x-1 transition-all" />
             </button>
             </>
             )}
          </div>
          
          <div className="divider-fade" />
          <div className="p-4 text-center bg-white dark:bg-gray-800">
              <p className="text-[11px] text-slate-600 dark:text-slate-300 uppercase font-bold tracking-widest">{APP_CONFIG.brandName} · v{APP_CONFIG.version} · Desde 1875</p>
          </div>
          </div>
       </Card>
    </div>
  );
};