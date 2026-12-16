import React, { Suspense, useMemo, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { AppLayout } from './components/layout/AppLayout';
import { LoginPage } from './features/auth/LoginPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { APP_ROUTES } from './config/appConfig';

// Vistas pesadas cargadas bajo demanda (xlsx/excel, jspdf, calendario, etc.)
const SupervisorPanel = React.lazy(() =>
  import('./features/workers/SupervisorPanel').then(m => ({ default: m.SupervisorPanel }))
);
const AttendanceCalendar = React.lazy(() =>
  import('./features/attendance/AttendanceCalendar').then(m => ({ default: m.AttendanceCalendar }))
);
const Dashboard = React.lazy(() =>
  import('./features/dashboard/Dashboard').then(m => ({ default: m.Dashboard }))
);
const ReportsView = React.lazy(() =>
  import('./features/reports/ReportsView').then(m => ({ default: m.ReportsView }))
);
const CatalogView = React.lazy(() =>
  import('./features/catalog/CatalogView').then(m => ({ default: m.CatalogView }))
);
const DataCrudView = React.lazy(() =>
  import('./features/crud/DataCrudView').then(m => ({ default: m.DataCrudView }))
);

const ViewLoader = () => (
  <div className="flex items-center justify-center h-64">
    <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
  </div>
);

const AppContent = () => {
  const { user } = useApp();
  const [currentView, setCurrentView] = useState('dashboard');

  const effectiveView = useMemo(() => {
    if (!user) return 'dashboard';
    const route = APP_ROUTES.find(r => r.path === currentView);
    return route && route.roles.includes(user.role) ? currentView : 'dashboard';
  }, [user, currentView]);

  if (!user) return <LoginPage />;

  return (
    <AppLayout currentView={effectiveView} setView={setCurrentView}>
      <ErrorBoundary resetKey={effectiveView}>
        <Suspense fallback={<ViewLoader />}>
          {effectiveView === 'dashboard' && <Dashboard />}
          {effectiveView === 'reports' && <ReportsView />}
          {effectiveView === 'workers' && <SupervisorPanel key="workers" />}
          {effectiveView === 'attendance' && <AttendanceCalendar />}
          {effectiveView === 'imports' && <SupervisorPanel key="imports" initialTab="import" />}
          {effectiveView === 'catalog' && <CatalogView />}
          {effectiveView === 'crud' && <DataCrudView />}
          {effectiveView === 'archive' && <SupervisorPanel key="archive" initialTab="archive" />}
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
