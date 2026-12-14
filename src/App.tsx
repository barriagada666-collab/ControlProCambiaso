import React, { Suspense, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { AppLayout } from './components/layout/AppLayout';
import { LoginPage } from './features/auth/LoginPage';
import { ErrorBoundary } from './components/common/ErrorBoundary';

// Vistas pesadas cargadas bajo demanda (xlsx, jspdf, calendario, etc.)
const SupervisorPanel = React.lazy(() =>
  import('./features/workers/SupervisorPanel').then(m => ({ default: m.SupervisorPanel }))
);
const AttendanceCalendar = React.lazy(() =>
  import('./features/attendance/AttendanceCalendar').then(m => ({ default: m.AttendanceCalendar }))
);
const Dashboard = React.lazy(() =>
  import('./features/dashboard/Dashboard').then(m => ({ default: m.Dashboard }))
);

const ViewLoader = () => (
  <div className="flex items-center justify-center h-64">
    <div className="w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
  </div>
);

const AppContent = () => {
  const { user } = useApp();
  const [currentView, setCurrentView] = useState('dashboard');

  if (!user) return <LoginPage />;

  return (
    <AppLayout currentView={currentView} setView={setCurrentView}>
      <ErrorBoundary resetKey={currentView}>
        <Suspense fallback={<ViewLoader />}>
          {currentView === 'dashboard' && <Dashboard />}
          {currentView === 'workers' && <SupervisorPanel key="workers" />}
          {currentView === 'attendance' && <AttendanceCalendar />}
          {currentView === 'imports' && <SupervisorPanel key="imports" initialTab="import" />}
          {currentView === 'archive' && <SupervisorPanel key="archive" initialTab="archive" />}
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
