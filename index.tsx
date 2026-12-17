import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './src/App';
import { ErrorBoundary } from './src/components/common/ErrorBoundary';
import { logEvent } from './src/utils/logger';
import './src/index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('error', event => {
    logEvent('error', 'window', 'uncaughtError', event.message || 'Error inesperado', {
      filename: event.filename,
      lineno: event.lineno,
    });
  });
  window.addEventListener('unhandledrejection', event => {
    logEvent('error', 'window', 'unhandledRejection', 'Promesa rechazada sin controlar', {
      err: event.reason,
    });
  });
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
