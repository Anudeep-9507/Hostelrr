import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import ErrorReportButton from './ErrorReportButton';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string;
}

/**
 * React error boundary scoped to page content inside AppLayout.
 * Sidebar and header stay intact on crash.
 * Provides reload + navigate-to-dashboard recovery.
 */
export default class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, componentStack: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error, componentStack: '' };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
    this.setState({ componentStack: errorInfo.componentStack || '' });
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[65dvh] flex-1 items-center justify-center px-4 py-8 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8 sm:pb-8">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 text-center shadow-sm sm:border-0 sm:p-0 sm:shadow-none">
            <div className="w-16 h-16 bg-red-50 rounded-2xl flex items-center justify-center mx-auto mb-5 border border-red-100">
              <AlertTriangle className="w-8 h-8 text-red-500" />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Something went wrong</h2>
            <p className="text-sm text-gray-500 mb-6">
              This page encountered an unexpected error. Your data is safe.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                onClick={this.handleReload}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1e40af]"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Page
              </button>
              {this.state.error && <ErrorReportButton error={this.state.error} componentStack={this.state.componentStack} />}
            </div>
            {this.state.error && (
              <details className="mt-6 text-left bg-gray-50 rounded-xl p-4 border border-gray-100">
                <summary className="text-xs font-semibold text-gray-500 cursor-pointer">
                  Error details
                </summary>
                <pre className="mt-2 text-xs text-gray-600 overflow-auto whitespace-pre-wrap break-words">
                  {this.state.error.message}
                </pre>
              </details>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
