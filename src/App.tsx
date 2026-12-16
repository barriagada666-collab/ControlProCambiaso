import React, { Suspense, useMemo, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { AppLayout } from './components/layout/AppLayout';
import { LoginPage } from './features/auth/LoginPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { APP_ROUTES } from './config/appConfig';
import { MenuRouteId, UserRole } from './types/domain';

// Vistas consolidadas cargadas bajo demanda
const Dashboard = React.lazy(() =>
  import('./features/dashboard/Dashboard').then(m => ({ default: m.Dashboard }))
);
const AttendanceCalendar = React.lazy(() =>
  import('./features/attendance/AttendanceCalendar').then(m => ({ default: m.AttendanceCalendar }))
);
const WorkersHubView = React.lazy(() =>
  import('./features/workers/WorkersHubView').then(m => ({ default: m.WorkersHubView }))
);
const ImportsView = React.lazy(() =>
  import('./features/imports/ImportsView').then(m => ({ default: m.ImportsView }))
);
const ReportsView = React.lazy(() =>
  import('./features/reports/ReportsView').then(m => ({ default: m.ReportsView }))
);
const MaintainersView = React.lazy(() =>
  import('./features/maintainers/MaintainersView').then(m => ({ default: m.MaintainersView }))
);
const AdminView = React.lazy(() =>
  import('./features/admin/AdminView').then(m => ({ default: m.AdminView }))
);

const ViewLoader = () => (
  <div className="flex items-center justify-center h-64">
    <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
  </div>
);

const AppContent = () => {
  const { user, rolePermissions } = useApp();
  const [currentView, setCurrentView] = useState('inicio');

  const effectiveView = useMemo(() => {
    if (!user) return 'inicio';
    const route = APP_ROUTES.find(r => r.path === currentView);
    if (!route) return 'inicio';
    const allowed = rolePermissions[user.role]?.includes(route.path as MenuRouteId) ??
      (route.roles as readonly UserRole[]).includes(user.role);
    return allowed ? currentView : 'inicio';
  }, [user, currentView, rolePermissions]);

  if (!user) return <LoginPage />;

  return (
    <AppLayout currentView={effectiveView} setView={setCurrentView}>
      <ErrorBoundary resetKey={effectiveView}>
        <Suspense fallback={<ViewLoader />}>
          {effectiveView === 'inicio' && <Dashboard />}
          {effectiveView === 'calendario' && <AttendanceCalendar />}
          {effectiveView === 'trabajadores' && <WorkersHubView />}
          {effectiveView === 'importacion' && <ImportsView />}
          {effectiveView === 'informes' && <ReportsView />}
          {effectiveView === 'mantenedores' && <MaintainersView />}
          {effectiveView === 'administracion' && <AdminView />}
        </Suspense>
      </ErrorBoundary>
    </AppLayout>
  );
};

const App = () => {
  return (
    <AppProvider>
      <NotificationsProvider>
        <AppContent />
      </NotificationsProvider>
    </AppProvider>
  );
};

export default App;
