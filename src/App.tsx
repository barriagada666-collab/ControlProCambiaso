
import React, { useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { NotificationsProvider } from './context/NotificationsContext';
import { AppLayout } from './components/layout/AppLayout';
import { LoginPage } from './features/auth/LoginPage';
import { SupervisorPanel } from './features/workers/SupervisorPanel';
import { AttendanceCalendar } from './features/attendance/AttendanceCalendar';
import { Dashboard } from './features/dashboard/Dashboard';

const AppContent = () => {
  const { user } = useApp();
  // Initial view is Dashboard now
  const [currentView, setCurrentView] = useState('dashboard');

  if (!user) return <LoginPage />;

  return (
    <AppLayout currentView={currentView} setView={setCurrentView}>
       {currentView === 'dashboard' && <Dashboard />}
       {currentView === 'workers' && <SupervisorPanel key="workers" />}
       {currentView === 'attendance' && <AttendanceCalendar />}
       {currentView === 'imports' && <SupervisorPanel key="imports" initialTab="import" />}
       {currentView === 'archive' && <SupervisorPanel key="archive" initialTab="archive" />}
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
