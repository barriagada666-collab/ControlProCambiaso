import React from 'react';
import { Button, Card, Icon } from './UiComponents';
import { logEvent } from '../../utils/logger';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Cambiar este valor limpia el error (p. ej. al cambiar de vista). */
  resetKey?: string | number;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Captura errores de renderizado para que un fallo puntual no deje la app en blanco.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    logEvent('error', 'ErrorBoundary', 'render', error.message, {
      stack: error.stack?.slice(0, 1200),
      componentStack: info.componentStack,
    });
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.props.resetKey !== prevProps.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  override render(): React.ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex items-center justify-center p-6">
        <Card className="max-w-lg w-full p-8 text-center">
          <div className="w-16 h-16 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-4">
            <Icon name="alert" className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-black text-slate-800 dark:text-white mb-2">Algo salió mal</h2>
          <p className="text-sm text-slate-500 dark:text-gray-400 mb-4">
            Ocurrió un error inesperado en esta sección. Tus datos guardados no se pierden.
          </p>
          <pre className="text-left text-xs bg-slate-50 dark:bg-gray-900 text-red-600 rounded-xl p-3 overflow-auto max-h-32 mb-6">
            {this.state.error.message}
          </pre>
          <div className="flex gap-3 justify-center">
            <Button
              variant="secondary"
              onClick={() => this.setState({ error: null })}
            >
              Reintentar
            </Button>
            <Button onClick={this.handleReload}>Recargar app</Button>
          </div>
        </Card>
      </div>
    );
  }
}
