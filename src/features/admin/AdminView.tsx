import React, { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ConfirmationModal,
  Icon,
  Input,
  Toast,
} from '../../components/common/UiComponents';
import { APP_ROUTES } from '../../config/appConfig';
import { useApp } from '../../context/AppContext';
import { useToast } from '../../hooks/useToast';
import { AiConnectionStatus, MenuRouteId, SubqTestResult, UserRole } from '../../types/domain';
import { downloadJsonFile } from '../../services/excelExportService';
import type { DatabaseResetMode, DatabaseResetPreview, DatabaseResetResult } from '../../services/apiClient';

type AdminTab = 'ai' | 'users' | 'permissions' | 'config' | 'audit' | 'backup';

const STATUS_BADGE_MAP: Record<AiConnectionStatus, { label: string; cls: string }> = {
  UNCONFIGURED: { label: 'Sin configurar', cls: 'bg-slate-200 text-slate-700' },
  PENDING_TEST: { label: 'Pendiente de prueba', cls: 'bg-amber-100 text-amber-800' },
  CONNECTED: { label: 'Conectado (Verificado)', cls: 'bg-emerald-100 text-emerald-700' },
  AUTH_ERROR: { label: 'Error de autenticación (401/403)', cls: 'bg-red-100 text-red-700' },
  RATE_LIMIT: { label: 'Límite alcanzado (429)', cls: 'bg-orange-100 text-orange-800' },
  TIMEOUT: { label: 'Tiempo agotado (Timeout)', cls: 'bg-amber-100 text-amber-800' },
  ERROR: { label: 'Error de conexión', cls: 'bg-red-100 text-red-700' },
};

export const AdminView: React.FC = () => {
  const {
    user,
    backendMode,
    aiConfig,
    appUsers,
    systemParams,
    rolePermissions,
    adminAudit,
    saveAiConfig,
    deleteAiConfig,
    testAiConnection,
    refreshAiConfig,
    refreshUsers,
    createAppUser,
    updateAppUser,
    toggleAppUserActive,
    saveSystemParams,
    saveRolePermissions,
    refreshAdminAudit,
    rollbackImportBatch,
    exportSystemBackup,
    restoreSystemBackup,
    previewDatabaseReset,
    resetDatabase,
    loadDemoData,
  } = useApp();
  const { toast, showToast, hideToast } = useToast();

  const [tab, setTab] = useState<AdminTab>('ai');

  // --- Estado SubQ Savant 1.4 ---
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [modelInput, setModelInput] = useState(aiConfig?.model ?? 'subq-savant-1.4');
  const [endpointInput, setEndpointInput] = useState(aiConfig?.endpointUrl ?? 'https://api.subq.ai/v1');
  const [enabledInput, setEnabledInput] = useState(aiConfig?.enabled ?? true);
  const [savingAi, setSavingAi] = useState(false);
  const [testingAi, setTestingAi] = useState(false);
  const [lastTestResult, setLastTestResult] = useState<SubqTestResult | null>(null);
  const [confirmDeleteAi, setConfirmDeleteAi] = useState(false);

  // --- Estado Usuarios ---
  const [newUsername, setNewUsername] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>(UserRole.SUPERVISOR);
  const [creatingUser, setCreatingUser] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // --- Estado Parámetros & Permisos ---
  const [minThreshold, setMinThreshold] = useState(Math.round(systemParams.minAttendanceThreshold * 100));
  const [maxConsec, setMaxConsec] = useState(systemParams.maxConsecutiveAbsences);
  const [workingDays, setWorkingDays] = useState<number[]>(systemParams.workingDays);
  const [defaultShift, setDefaultShift] = useState<'Mañana' | 'Tarde' | 'Noche'>(systemParams.defaultShift);
  const [permsDraft, setPermsDraft] = useState(rolePermissions);
  const [savingPerms, setSavingPerms] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // --- Estado Respaldo ---
  const [backupBusy, setBackupBusy] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [restoreConfirm, setRestoreConfirm] = useState<unknown | null>(null);
  const [rollbackConfirmId, setRollbackConfirmId] = useState<string | null>(null);
  const [busyConfirm, setBusyConfirm] = useState(false);

  // --- Estado Limpieza de base de datos ---
  const [resetPreview, setResetPreview] = useState<DatabaseResetPreview | null>(null);
  const [resetMode, setResetMode] = useState<DatabaseResetMode>('OPERATIONAL');
  const [resetPhrase, setResetPhrase] = useState('');
  const [resetReason, setResetReason] = useState('');
  const [resetPreviewBusy, setResetPreviewBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetResult, setResetResult] = useState<DatabaseResetResult | null>(null);

  useEffect(() => {
    if (aiConfig) {
      setModelInput(aiConfig.model);
      setEndpointInput(aiConfig.endpointUrl);
      setEnabledInput(aiConfig.enabled);
    }
  }, [aiConfig]);

  useEffect(() => {
    setPermsDraft(rolePermissions);
  }, [rolePermissions]);

  useEffect(() => {
    setMinThreshold(Math.round(systemParams.minAttendanceThreshold * 100));
    setMaxConsec(systemParams.maxConsecutiveAbsences);
    setWorkingDays(systemParams.workingDays);
    setDefaultShift(systemParams.defaultShift);
  }, [systemParams]);

  const resetPlan = resetPreview ? (resetMode === 'FULL' ? resetPreview.full : resetPreview.operational) : null;
  const resetPhraseMatches = Boolean(resetPlan && resetPhrase.trim() === resetPlan.confirmationPhrase);

  const loadResetPreview = async () => {
    setResetPreviewBusy(true);
    try {
      const preview = await previewDatabaseReset();
      if (preview) {
        setResetPreview(preview);
        setResetResult(null);
        setResetPhrase('');
      } else {
        showToast('No se pudo obtener la vista previa de la limpieza.', 'error');
      }
    } finally {
      setResetPreviewBusy(false);
    }
  };

  const executeReset = async () => {
    if (!resetPlan || !resetPhraseMatches) return;
    setResetBusy(true);
    try {
      const result = await resetDatabase({
        mode: resetMode,
        confirmation: resetPlan.confirmationPhrase,
        reason: resetReason.trim() || undefined,
      });
      if (result) {
        setResetResult(result);
        setResetPreview(null);
        setResetPhrase('');
        setResetReason('');
        void refreshAdminAudit();
        showToast(
          result.mode === 'FULL' ? 'Base restablecida. Recarga la aplicación para continuar.' : 'Datos operativos eliminados correctamente.',
          'success'
        );
      } else {
        showToast('No se pudo ejecutar la limpieza; no se modificaron datos.', 'error');
      }
    } finally {
      setResetBusy(false);
    }
  };

  if (user?.role !== UserRole.ADMIN) {
    return (
      <Card className="max-w-2xl mx-auto p-8 text-center">
        <Icon name="shield" className="w-10 h-10 text-red-500 mx-auto mb-3" />
        <h2 className="text-xl font-black text-slate-800 dark:text-white">Acceso restringido</h2>
        <p className="text-sm text-slate-500 mt-1">
          El módulo Administración está reservado exclusivamente para cuentas con rol Administrador.
        </p>
      </Card>
    );
  }

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAi(true);
    try {
      const saved = await saveAiConfig({
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        model: modelInput,
        endpointUrl: endpointInput.trim(),
        enabled: enabledInput,
      });
      if (saved) {
        setApiKeyInput('');
        setShowKey(false);
        showToast(
          apiKeyInput.trim()
            ? 'API Key de SubQ cifrada y guardada en servidor'
            : 'Configuración de SubQ actualizada',
          'success'
        );
      }
    } finally {
      setSavingAi(false);
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    try {
      const result = await testAiConnection({
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        model: modelInput,
        endpointUrl: endpointInput.trim(),
      });
      if (result) {
        setLastTestResult(result);
        showToast(
          result.ok ? 'Conexión real verificada con SubQ Savant 1.4' : result.message,
          result.ok ? 'success' : 'error'
        );
      }
    } finally {
      setTestingAi(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim() || !newUserName.trim()) {
      showToast('Completa usuario y nombre visible.', 'error');
      return;
    }
    setCreatingUser(true);
    try {
      const ok = await createAppUser({
        username: newUsername.trim(),
        name: newUserName.trim(),
        role: newUserRole,
        active: true,
      });
      if (ok) {
        setNewUsername('');
        setNewUserName('');
        showToast('Usuario creado', 'success');
      }
    } finally {
      setCreatingUser(false);
    }
  };

  const toggleMenuPerm = (role: UserRole, menu: MenuRouteId) => {
    if (role === UserRole.ADMIN && (menu === 'administracion' || menu === 'inicio')) return;
    setPermsDraft(prev => {
      const current = new Set(prev[role] ?? []);
      if (current.has(menu)) {
        if (current.size <= 1) return prev;
        current.delete(menu);
      } else {
        current.add(menu);
      }
      return { ...prev, [role]: Array.from(current) };
    });
  };

  const currentStatusMeta = STATUS_BADGE_MAP[aiConfig?.lastStatus ?? 'UNCONFIGURED'];

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-fadeIn pb-10">
      {toast && <div className="fixed bottom-6 right-6 z-50 pointer-events-none"><div className="pointer-events-auto"><Toast message={toast.message} type={toast.type} onClose={hideToast} /></div></div>}

      <div>
        <h2 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2">
          <Icon name="shield" className="w-6 h-6 text-indigo-600" />
          Administración del Sistema
        </h2>
        <p className="text-slate-500 dark:text-gray-400 text-sm">
          Gestión segura de usuarios, roles, Inteligencia Artificial SubQ Savant 1.4, auditoría y respaldos.
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 bg-white dark:bg-gray-800 p-1.5 rounded-2xl border border-slate-100 dark:border-gray-700 w-fit">
        {[
          { id: 'ai' as const, label: 'Inteligencia Artificial', icon: 'sparkles' },
          { id: 'users' as const, label: 'Usuarios', icon: 'users' },
          { id: 'permissions' as const, label: 'Roles y Permisos', icon: 'shield' },
          { id: 'config' as const, label: 'Configuración', icon: 'settings' },
          { id: 'audit' as const, label: 'Auditoría', icon: 'history' },
          { id: 'backup' as const, label: 'Respaldos', icon: 'database' },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              if (t.id === 'users') void refreshUsers();
              if (t.id === 'audit') void refreshAdminAudit();
              if (t.id === 'ai') void refreshAiConfig();
            }}
            className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition-all whitespace-nowrap ${
              tab === t.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-700'
            }`}
          >
            <Icon name={t.icon} className="w-4 h-4" />
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: INTELIGENCIA ARTIFICIAL SUBQ SAVANT 1.4 */}
      {tab === 'ai' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Card className="lg:col-span-2 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-black text-lg text-slate-800 dark:text-white flex items-center gap-2">
                  <Icon name="sparkles" className="w-5 h-5 text-indigo-600" />
                  SubQ Savant 1.4 — Integración Oficial Backend
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  La API Key se cifra en reposo con AES-256-GCM en PostgreSQL, nunca viaja al navegador después de guardarse ni se registra en logs.
                </p>
              </div>
              <Badge color={currentStatusMeta.cls}>{currentStatusMeta.label}</Badge>
            </div>

            {backendMode !== 'api' && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800">
                Estás en modo local sin servidor backend conectado; inicia sesión con el servidor activo para guardar credenciales SubQ.
              </div>
            )}

            <form onSubmit={handleSaveAi} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="subq-model-select" className="block text-xs font-bold text-slate-500 uppercase mb-1.5">
                    Modelo SubQ
                  </label>
                  <select
                    id="subq-model-select"
                    value={modelInput}
                    onChange={e => setModelInput(e.target.value)}
                    className="w-full h-[50px] px-3.5 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white text-sm font-bold outline-none focus:border-indigo-500"
                  >
                    <option value="subq-savant-1.4">subq-savant-1.4 (Razonamiento estándar)</option>
                    <option value="subq-savant-latest">subq-savant-latest</option>
                    <option value="subq-snap-1.3">subq-snap-1.3 (Alta velocidad estructurada)</option>
                    <option value="subq-snap-latest">subq-snap-latest</option>
                  </select>
                </div>
                <Input
                  label="Endpoint Base SubQ (HTTPS)"
                  value={endpointInput}
                  onChange={e => setEndpointInput(e.target.value)}
                  placeholder="https://api.subq.ai/v1"
                />
              </div>

              <div>
                <label htmlFor="subq-api-key" className="block text-xs font-bold text-slate-500 uppercase mb-1.5">
                  {aiConfig?.hasApiKey ? 'Reemplazar API Key SubQ' : 'API Key SubQ'}
                </label>
                <div className="relative flex items-center">
                  <input
                    id="subq-api-key"
                    type={showKey ? 'text' : 'password'}
                    autoComplete="off"
                    value={apiKeyInput}
                    onChange={e => setApiKeyInput(e.target.value)}
                    placeholder={
                      aiConfig?.hasApiKey
                        ? `Clave guardada (${aiConfig.keyHint}) — ingresa una nueva para reemplazar`
                        : 'Ingresa tu API Key de SubQ (ej: subq_...)'
                    }
                    className="w-full pl-4 pr-12 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-mono outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(s => !s)}
                    aria-label={showKey ? 'Ocultar API Key' : 'Mostrar API Key'}
                    className="absolute right-3 p-1.5 text-slate-400 hover:text-indigo-600"
                  >
                    <Icon name={showKey ? 'eyeOff' : 'eye'} className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-gray-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabledInput}
                  onChange={e => setEnabledInput(e.target.checked)}
                />
                Habilitar análisis con SubQ Savant 1.4 en el Importador Inteligente
              </label>

              <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-gray-700">
                <Button type="submit" size="sm" className="whitespace-nowrap" isLoading={savingAi} disabled={backendMode !== 'api'}>
                  {aiConfig?.hasApiKey ? 'Guardar configuración' : 'Guardar clave'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="soft"
                  className="whitespace-nowrap"
                  isLoading={testingAi}
                  disabled={backendMode !== 'api' || (!apiKeyInput.trim() && !aiConfig?.hasApiKey)}
                  onClick={() => void handleTestAi()}
                >
                  Probar conexión real
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="whitespace-nowrap"
                  disabled={backendMode !== 'api'}
                  onClick={() => void refreshAiConfig().then(() => showToast('Estado SubQ actualizado', 'success'))}
                >
                  Consultar estado
                </Button>
                {aiConfig?.hasApiKey && (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    className="whitespace-nowrap sm:ml-auto"
                    disabled={backendMode !== 'api'}
                    onClick={() => setConfirmDeleteAi(true)}
                  >
                    Eliminar clave
                  </Button>
                )}
              </div>
            </form>
          </Card>

          {/* Telemetría y Documentación */}
          <Card className="p-6 space-y-4">
            <h3 className="font-bold text-slate-800 dark:text-white">Estado y Diagnóstico SubQ</h3>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-gray-700">
                <dt className="text-slate-400 font-bold">Clave almacenada</dt>
                <dd className="font-mono font-bold text-slate-700 dark:text-gray-200">
                  {aiConfig?.hasApiKey ? aiConfig.keyHint : 'No configurada'}
                </dd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-gray-700">
                <dt className="text-slate-400 font-bold">Modelo activo</dt>
                <dd className="font-mono font-bold text-indigo-600">{aiConfig?.model ?? 'subq-savant-1.4'}</dd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-gray-700">
                <dt className="text-slate-400 font-bold">Última latencia</dt>
                <dd className="font-mono">{aiConfig?.lastLatencyMs != null ? `${aiConfig.lastLatencyMs} ms` : '—'}</dd>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100 dark:border-gray-700">
                <dt className="text-slate-400 font-bold">Última verificación</dt>
                <dd>{aiConfig?.lastTestedAt ? new Date(aiConfig.lastTestedAt).toLocaleString('es-CL') : 'Nunca'}</dd>
              </div>
            </dl>

            {(lastTestResult?.message || aiConfig?.lastError) && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  lastTestResult?.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <div className="font-black mb-1">
                  {lastTestResult ? `Resultado real (${lastTestResult.status})` : 'Último error registrado'}
                </div>
                <p className="break-words">{lastTestResult?.message ?? aiConfig?.lastError}</p>
                {lastTestResult?.sampleReply && (
                  <p className="mt-1 font-mono text-[11px] opacity-80">Respuesta: {lastTestResult.sampleReply}</p>
                )}
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-gray-900 text-[11px] text-slate-500 space-y-1">
              <div className="font-bold text-slate-700 dark:text-gray-300">Documentación oficial</div>
              <div>Endpoint: <span className="font-mono">/v1/chat/completions</span> &amp; <span className="font-mono">/v1/models</span></div>
              <div>Autenticación: <span className="font-mono">Bearer &lt;API_KEY&gt;</span></div>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 2: USUARIOS */}
      {tab === 'users' && (
        <div className="space-y-6">
          <Card className="p-5">
            <h3 className="font-bold text-slate-800 dark:text-white mb-3">Crear usuario del sistema</h3>
            <form onSubmit={handleCreateUser} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <Input
                label="Usuario de acceso"
                value={newUsername}
                onChange={e => setNewUsername(e.target.value)}
                placeholder="ej: maria.jefa"
              />
              <Input
                label="Nombre completo"
                value={newUserName}
                onChange={e => setNewUserName(e.target.value)}
                placeholder="María González"
              />
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Rol</label>
                <select
                  value={newUserRole}
                  onChange={e => setNewUserRole(e.target.value as UserRole)}
                  className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
                >
                  <option value={UserRole.ADMIN}>Administrador</option>
                  <option value={UserRole.SUPERVISOR}>Supervisor</option>
                  <option value={UserRole.VIEWER}>Visualizador</option>
                </select>
              </div>
              <Button type="submit" isLoading={creatingUser} icon="plus">Crear usuario</Button>
            </form>
          </Card>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-gray-700/50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-3">Usuario</th>
                  <th className="p-3">Nombre</th>
                  <th className="p-3">Rol</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                {appUsers.map(u => (
                  <tr key={u.id}>
                    <td className="p-3 font-mono font-bold">{u.username}</td>
                    <td className="p-3">{u.name}</td>
                    <td className="p-3">
                      <select
                        aria-label={`Rol de ${u.username}`}
                        value={u.role}
                        disabled={Boolean(busyUserId)}
                        onChange={async e => {
                          const nextRole = e.target.value as UserRole;
                          setBusyUserId(u.id);
                          try {
                            const ok = await updateAppUser(u.id, { role: nextRole });
                            showToast(ok ? 'Rol actualizado' : 'No se pudo actualizar el rol.', ok ? 'success' : 'error');
                          } finally {
                            setBusyUserId(null);
                          }
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-bold disabled:opacity-50"
                      >
                        <option value={UserRole.ADMIN}>ADMIN</option>
                        <option value={UserRole.SUPERVISOR}>SUPERVISOR</option>
                        <option value={UserRole.VIEWER}>VIEWER</option>
                      </select>
                    </td>
                    <td className="p-3">
                      <Badge color={u.active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-slate-200 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}>
                        {u.active ? 'Activo' : 'Inactivo'}
                      </Badge>
                    </td>
                    <td className="p-3 text-right">
                      <Button
                        size="sm"
                        variant={u.active ? 'danger' : 'soft'}
                        isLoading={busyUserId === u.id}
                        disabled={Boolean(busyUserId)}
                        onClick={async () => {
                          setBusyUserId(u.id);
                          try {
                            const ok = await toggleAppUserActive(u.id);
                            showToast(ok ? 'Estado actualizado' : 'No se pudo cambiar el estado del usuario.', ok ? 'success' : 'error');
                          } finally {
                            setBusyUserId(null);
                          }
                        }}
                      >
                        {u.active ? 'Desactivar' : 'Activar'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </Card>
        </div>
      )}

      {/* TAB 3: ROLES Y PERMISOS */}
      {tab === 'permissions' && (
        <Card className="p-6 space-y-4">
          <div className="flex justify-between items-center">
            <div>
              <h3 className="font-bold text-lg text-slate-800 dark:text-white">Matriz de Permisos por Rol</h3>
              <p className="text-xs text-slate-500">Define qué módulos del menú principal puede visitar cada rol.</p>
            </div>
            <Button
              isLoading={savingPerms}
              disabled={savingPerms}
              onClick={async () => {
                setSavingPerms(true);
                try {
                  const ok = await saveRolePermissions(permsDraft);
                  showToast(ok ? 'Matriz de permisos guardada' : 'No se pudo guardar la matriz de permisos.', ok ? 'success' : 'error');
                } finally {
                  setSavingPerms(false);
                }
              }}
            >
              Guardar permisos
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-gray-700/50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="p-3">Módulo</th>
                  <th className="p-3 text-center">ADMIN</th>
                  <th className="p-3 text-center">SUPERVISOR</th>
                  <th className="p-3 text-center">VIEWER</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                {APP_ROUTES.map(route => (
                  <tr key={route.path}>
                    <td className="p-3 font-bold">{route.label}</td>
                    {[UserRole.ADMIN, UserRole.SUPERVISOR, UserRole.VIEWER].map(role => {
                      const checked = permsDraft[role]?.includes(route.path as MenuRouteId) ?? false;
                      const locked = role === UserRole.ADMIN && (route.path === 'administracion' || route.path === 'inicio');
                      return (
                        <td key={role} className="p-3 text-center">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={locked}
                            onChange={() => toggleMenuPerm(role, route.path as MenuRouteId)}
                            aria-label={`${role} acceso a ${route.label}`}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* TAB 4: CONFIGURACIÓN */}
      {tab === 'config' && (
        <Card className="p-6 space-y-5">
          <h3 className="font-bold text-lg text-slate-800 dark:text-white">Configuración Operativa</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Input
              label="Meta mínima de asistencia (%)"
              type="number"
              min={10}
              max={100}
              value={minThreshold}
              onChange={e => setMinThreshold(Number(e.target.value))}
            />
            <Input
              label="Días seguidos sin registro para alerta"
              type="number"
              min={1}
              max={30}
              value={maxConsec}
              onChange={e => setMaxConsec(Number(e.target.value))}
            />
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase mb-1.5">Jornada predeterminada</label>
              <select
                value={defaultShift}
                onChange={e => setDefaultShift(e.target.value as 'Mañana' | 'Tarde' | 'Noche')}
                className="w-full px-3 py-3 rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-bold"
              >
                <option value="Mañana">Mañana</option>
                <option value="Tarde">Tarde</option>
                <option value="Noche">Noche</option>
              </select>
            </div>
          </div>

          <div>
            <span className="block text-xs font-bold text-slate-500 uppercase mb-2">Días laborales habituales</span>
            <div className="flex flex-wrap gap-2">
              {[
                { day: 1, label: 'Lunes' },
                { day: 2, label: 'Martes' },
                { day: 3, label: 'Miércoles' },
                { day: 4, label: 'Jueves' },
                { day: 5, label: 'Viernes' },
                { day: 6, label: 'Sábado' },
                { day: 0, label: 'Domingo' },
              ].map(d => {
                const active = workingDays.includes(d.day);
                return (
                  <button
                    key={d.day}
                    type="button"
                    onClick={() =>
                      setWorkingDays(prev =>
                        active && prev.length > 1
                          ? prev.filter(x => x !== d.day)
                          : Array.from(new Set([...prev, d.day]))
                      )
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                      active ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-200 text-slate-600 dark:border-gray-700 dark:text-slate-300'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              isLoading={savingConfig}
              disabled={savingConfig}
              onClick={async () => {
                if (!Number.isFinite(minThreshold) || minThreshold < 10 || minThreshold > 100) {
                  showToast('La meta mínima de asistencia debe estar entre 10% y 100%.', 'error');
                  return;
                }
                if (!Number.isFinite(maxConsec) || maxConsec < 1 || maxConsec > 30) {
                  showToast('Los días seguidos de alerta deben estar entre 1 y 30.', 'error');
                  return;
                }
                setSavingConfig(true);
                try {
                  const ok = await saveSystemParams({
                    minAttendanceThreshold: Math.min(1, Math.max(0.1, minThreshold / 100)),
                    maxConsecutiveAbsences: Math.min(30, Math.max(1, maxConsec)),
                    workingDays,
                    defaultShift,
                  });
                  showToast(ok ? 'Configuración guardada' : 'No se pudo guardar la configuración.', ok ? 'success' : 'error');
                } finally {
                  setSavingConfig(false);
                }
              }}
            >
              Guardar configuración
            </Button>
          </div>
        </Card>
      )}

      {/* TAB 5: AUDITORÍA */}
      {tab === 'audit' && (
        <div className="space-y-6">
          <Card className="p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-800 dark:text-white">Lotes de Importación</h3>
              <Button size="sm" variant="secondary" icon="refresh" onClick={() => void refreshAdminAudit()}>
                Actualizar
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-gray-700/50 text-slate-500 uppercase">
                  <tr>
                    <th className="p-2.5">Fecha</th>
                    <th className="p-2.5">Origen</th>
                    <th className="p-2.5">Usuario</th>
                    <th className="p-2.5">Aceptados</th>
                    <th className="p-2.5">Estado</th>
                    <th className="p-2.5 text-right">Rollback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-gray-700">
                  {(adminAudit?.batches ?? []).map(b => (
                    <tr key={b.id}>
                      <td className="p-2.5">{new Date(b.createdAt).toLocaleString('es-CL')}</td>
                      <td className="p-2.5 font-bold">{b.sourceName} ({b.sourceType})</td>
                      <td className="p-2.5">{b.importedBy ?? 'sistema'}</td>
                      <td className="p-2.5 font-mono">{b.acceptedCount}</td>
                      <td className="p-2.5">
                        <Badge color={b.status === 'APPLIED' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-slate-200 text-slate-700 dark:bg-gray-700 dark:text-slate-200'}>
                          {b.status}
                        </Badge>
                      </td>
                      <td className="p-2.5 text-right">
                        {b.status === 'APPLIED' && (
                          <Button size="sm" variant="danger" onClick={() => setRollbackConfirmId(b.id)}>
                            Revertir lote
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {(!adminAudit || adminAudit.batches.length === 0) && (
                    <tr><td colSpan={6} className="p-4 text-center text-slate-400">Sin lotes de importación registrados.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="font-bold text-slate-900 dark:text-white">Auditoría de Configuración, Seguridad y Exportaciones</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Trazabilidad inmutable de cambios de usuarios, secciones, catálogo, API SubQ, respaldos y descargas XLSX/CSV/PDF.
            </p>
            <div className="divider-fade" />
            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100/90 dark:bg-gray-900 text-slate-700 dark:text-slate-200 uppercase font-bold sticky top-0 border-b border-slate-200 dark:border-gray-700">
                  <tr>
                    <th className="p-2.5">Fecha</th>
                    <th className="p-2.5">Módulo / Entidad</th>
                    <th className="p-2.5">Acción</th>
                    <th className="p-2.5">Resumen</th>
                    <th className="p-2.5">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-gray-700/70">
                  {(adminAudit?.configChanges ?? []).map(ev => (
                    <tr key={ev.id} className="hover:bg-slate-50/70 dark:hover:bg-gray-700/30">
                      <td className="p-2.5 font-mono whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {new Date(ev.changedAt).toLocaleString('es-CL')}
                      </td>
                      <td className="p-2.5 font-bold text-slate-900 dark:text-white">{ev.entityType}</td>
                      <td className="p-2.5">
                        <Badge tone="info">{ev.action}</Badge>
                      </td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-200">
                        {ev.sectionName ? <span className="font-semibold text-indigo-700 dark:text-indigo-300 mr-1.5">[{ev.sectionName}]</span> : null}
                        {ev.reason ?? ev.entityId}
                      </td>
                      <td className="p-2.5 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">{ev.changedBy ?? 'sistema'}</td>
                    </tr>
                  ))}
                  {(!adminAudit?.configChanges || adminAudit.configChanges.length === 0) && (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-500 dark:text-slate-400">
                        Sin eventos de configuración o exportación registrados aún.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="font-bold text-slate-900 dark:text-white">Últimos Cambios en Asistencia</h3>
            <div className="max-h-80 overflow-y-auto divide-y divide-slate-200/70 dark:divide-gray-700/70">
              {(adminAudit?.changes ?? []).map(c => (
                <div key={c.id} className="py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">{c.workerName}</span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 ml-2">{c.dateKey}</span>
                    <span className="ml-2 text-indigo-700 dark:text-indigo-300 font-bold">{c.previousStatus ?? '—'} → {c.newStatus ?? c.action}</span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400">
                    {c.changedBy ?? 'sistema'} · {c.source} · {new Date(c.changedAt).toLocaleString('es-CL')}
                  </div>
                </div>
              ))}
              {(!adminAudit || adminAudit.changes.length === 0) && (
                <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">Sin cambios registrados todavía.</div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* TAB 6: RESPALDOS */}
      {tab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card className="p-6 space-y-4">
            <h3 className="font-bold text-lg text-slate-800 dark:text-white">Exportar Respaldo Completo</h3>
            <p className="text-xs text-slate-500">
              Descarga un archivo JSON íntegro con trabajadores, secciones, catálogo y registros de asistencia (sin incluir API Keys ni secretos).
            </p>
            <Button
              icon="download"
              isLoading={backupBusy}
              onClick={async () => {
                setBackupBusy(true);
                try {
                  const data = await exportSystemBackup();
                  if (data) {
                    downloadJsonFile(`Respaldo_ControlPro_${new Date().toISOString().slice(0, 10)}.json`, data);
                    showToast('Respaldo JSON descargado', 'success');
                  }
                } finally {
                  setBackupBusy(false);
                }
              }}
            >
              Descargar Respaldo JSON
            </Button>
          </Card>

          <Card className="p-6 space-y-4">
            <h3 className="font-bold text-lg text-slate-800 dark:text-white">Restaurar o Inicializar</h3>
            <div className="flex flex-wrap gap-3">
              <label className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-50 text-indigo-700 font-bold text-sm ${backupBusy || busyConfirm ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}>
                <Icon name="upload" className="w-4 h-4" />
                Cargar archivo de respaldo (.json)
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  disabled={backupBusy || busyConfirm}
                  onChange={async e => {
                    const inputEl = e.target;
                    const file = inputEl.files?.[0];
                    if (!file) return;
                    try {
                      const text = await file.text();
                      setRestoreConfirm(JSON.parse(text));
                    } catch {
                      showToast('El archivo JSON no tiene formato válido.', 'error');
                    } finally {
                      inputEl.value = '';
                    }
                  }}
                />
              </label>

              <Button
                variant="secondary"
                isLoading={loadingDemo}
                disabled={loadingDemo || backupBusy || busyConfirm}
                onClick={async () => {
                  setLoadingDemo(true);
                  try {
                    const count = await loadDemoData();
                    showToast(count > 0 ? `${count} trabajadores demo cargados` : 'Datos demo ya existentes', 'success');
                  } catch {
                    showToast('No se pudieron cargar los datos de ejemplo.', 'error');
                  } finally {
                    setLoadingDemo(false);
                  }
                }}
              >
                Cargar datos de ejemplo
              </Button>
            </div>
          </Card>

          <div className="md:col-span-2">
            <Card className="p-6 space-y-4 border-red-200/80 dark:border-red-900/50">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-lg text-slate-800 dark:text-white flex items-center gap-2">
                    <Icon name="database" className="w-5 h-5 text-red-600 dark:text-red-400" />
                    Limpiar base de datos
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                    Solo administradores. Se genera y verifica un respaldo JSON antes de eliminar, y todo se ejecuta en una transacción con auditoría.
                  </p>
                </div>
                <Button variant="secondary" icon="refresh" isLoading={resetPreviewBusy} disabled={resetBusy} onClick={loadResetPreview}>
                  {resetPreview ? 'Actualizar vista previa' : 'Ver vista previa'}
                </Button>
              </div>

              {resetPreview && resetPlan && (
                <div className="space-y-4">
                  <div className="inline-flex flex-wrap gap-1.5 rounded-2xl bg-slate-100 dark:bg-gray-900 p-1.5" role="tablist" aria-label="Alcance de la limpieza">
                    {(['OPERATIONAL', 'FULL'] as const).map(mode => {
                      const active = resetMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => { setResetMode(mode); setResetPhrase(''); }}
                          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${active ? 'bg-white dark:bg-gray-700 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
                        >
                          {mode === 'OPERATIONAL' ? 'Limpiar datos operativos' : 'Restablecer toda la base'}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-red-200 dark:border-red-900/50 overflow-hidden">
                      <div className="px-3 py-2 bg-red-50 dark:bg-red-950/40 flex items-center justify-between gap-2">
                        <span className="text-xs font-black uppercase text-red-700 dark:text-red-300">Se eliminará</span>
                        <span className="text-xs font-bold text-red-700 dark:text-red-300">{resetPlan.totalToDelete} registros</span>
                      </div>
                      <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-gray-700 text-xs">
                        {resetPlan.deleteTables.map(t => (
                          <li key={t.key} className="px-3 py-2 flex items-center justify-between gap-3">
                            <span className="text-slate-700 dark:text-slate-200">{t.label}</span>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">{t.count}</span>
                          </li>
                        ))}
                        {resetPlan.deleteTables.length === 0 && (
                          <li className="px-3 py-3 text-center text-slate-500">Sin registros para eliminar.</li>
                        )}
                      </ul>
                    </div>
                    <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/50 overflow-hidden">
                      <div className="px-3 py-2 bg-emerald-50 dark:bg-emerald-950/40">
                        <span className="text-xs font-black uppercase text-emerald-700 dark:text-emerald-300">Se conservará</span>
                      </div>
                      <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-gray-700 text-xs">
                        {resetPlan.preserveTables.map(t => (
                          <li key={t.key} className="px-3 py-2">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-slate-700 dark:text-slate-200">{t.label}</span>
                              <span className="font-mono font-bold text-slate-900 dark:text-white">{t.count}</span>
                            </div>
                            {t.reason && <p className="text-[11px] text-slate-500 mt-0.5">{t.reason}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <ul className="space-y-1.5 text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-2xl p-3">
                    {resetPlan.warnings.map(w => (
                      <li key={w} className="flex gap-2">
                        <Icon name="alert" className="w-4 h-4 shrink-0" />
                        <span>{w}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1fr_1fr_auto] gap-3 items-end">
                    <Input
                      label="Motivo (opcional)"
                      value={resetReason}
                      maxLength={300}
                      disabled={resetBusy}
                      onChange={e => setResetReason(e.target.value)}
                      placeholder="Ej: inicio de año 2026"
                    />
                    <Input
                      label={`Escribe: ${resetPlan.confirmationPhrase}`}
                      value={resetPhrase}
                      disabled={resetBusy}
                      onChange={e => setResetPhrase(e.target.value)}
                      placeholder={resetPlan.confirmationPhrase}
                    />
                    <Button variant="danger" icon="trash" isLoading={resetBusy} disabled={!resetPhraseMatches || resetBusy} onClick={executeReset}>
                      Ejecutar limpieza
                    </Button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {resetMode === 'FULL'
                      ? 'Al finalizar deberás recargar la aplicación. Se conserva una cuenta de acceso.'
                      : 'Los trabajadores, usuarios y configuraciones se conservan.'}
                  </p>
                </div>
              )}

              {resetResult && (
                <div className="rounded-2xl border border-slate-200 dark:border-gray-700 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-sm font-black text-slate-800 dark:text-white">Limpieza completada</h4>
                    <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200">
                      {resetResult.mode === 'FULL' ? 'Restablecimiento total' : 'Datos operativos'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 break-all">
                    Respaldo: <span className="font-mono">{resetResult.backupPath}</span>
                    {resetResult.preservedAdmin ? ` · Cuenta conservada: ${resetResult.preservedAdmin}` : ''}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(resetResult.deleted).filter(([, n]) => n > 0).map(([key, n]) => (
                      <span key={key} className="text-[11px] font-bold px-2 py-1 rounded-lg bg-slate-100 dark:bg-gray-900 text-slate-700 dark:text-slate-200">
                        {key}: {n}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      icon="download"
                      onClick={() => downloadJsonFile(`Respaldo_ControlPro_${resetResult.mode}_${new Date().toISOString().slice(0, 10)}.json`, resetResult.backup)}
                    >
                      Descargar respaldo
                    </Button>
                    <Button variant="secondary" icon="refresh" onClick={() => window.location.reload()}>
                      Recargar aplicación
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      <ConfirmationModal
        isOpen={confirmDeleteAi}
        title="Eliminar API Key de SubQ"
        message="Se borrará la API Key cifrada y el historial de última conexión SubQ. Podrás configurarla nuevamente cuando desees."
        type="danger"
        isLoading={busyConfirm}
        onCancel={() => { if (!busyConfirm) setConfirmDeleteAi(false); }}
        onConfirm={async () => {
          if (busyConfirm) return;
          setBusyConfirm(true);
          try {
            const ok = await deleteAiConfig();
            setLastTestResult(null);
            setConfirmDeleteAi(false);
            showToast(ok ? 'Configuración SubQ eliminada' : 'No se pudo eliminar la configuración SubQ.', ok ? 'success' : 'error');
          } finally {
            setBusyConfirm(false);
          }
        }}
      />

      {rollbackConfirmId && (
        <ConfirmationModal
          isOpen
          title="Revertir lote de importación"
          message="Se restaurarán los registros previos y se removerán los trabajadores creados únicamente por ese lote."
          type="danger"
          isLoading={busyConfirm}
          onCancel={() => { if (!busyConfirm) setRollbackConfirmId(null); }}
          onConfirm={async () => {
            if (busyConfirm) return;
            const id = rollbackConfirmId;
            setBusyConfirm(true);
            try {
              const ok = await rollbackImportBatch(id);
              setRollbackConfirmId(null);
              if (ok) {
                void refreshAdminAudit();
                showToast('Lote revertido correctamente', 'success');
              } else {
                showToast('No se pudo revertir el lote.', 'error');
              }
            } finally {
              setBusyConfirm(false);
            }
          }}
        />
      )}

      {restoreConfirm !== null && (
        <ConfirmationModal
          isOpen
          title="Restaurar respaldo completo"
          message="Esta operación fusionará o actualizará trabajadores, catálogo y marcas desde el JSON seleccionado."
          type="warning"
          isLoading={busyConfirm}
          onCancel={() => { if (!busyConfirm) setRestoreConfirm(null); }}
          onConfirm={async () => {
            if (busyConfirm) return;
            const payload = restoreConfirm;
            setBusyConfirm(true);
            try {
              const res = await restoreSystemBackup(payload);
              setRestoreConfirm(null);
              if (res) {
                showToast(
                  `Restaurado: ${res.restoredWorkers} trabajadores y ${res.restoredAttendance} marcas`,
                  'success'
                );
              } else {
                showToast('No se pudo restaurar el respaldo JSON.', 'error');
              }
            } finally {
              setBusyConfirm(false);
            }
          }}
        />
      )}
    </div>
  );
};
