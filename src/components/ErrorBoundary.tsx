import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'Une erreur inattendue est survenue.',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('CAP SAVOIR ErrorBoundary:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; operationType?: string; path?: string };
        if (parsed.error) {
          friendly = `Accès refusé ou erreur de synchronisation (${parsed.operationType || 'opération'} sur ${parsed.path || 'données'}) : ${parsed.error}`;
        }
      } catch {
        // Garde le message brut
      }

      return (
        <div className="min-h-screen bg-[#F6F8FA] flex items-center justify-center p-4">
          <div className="w-full max-w-md cs-panel p-6">
            <div className="flex items-center gap-3 text-rose-700 mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-lg font-bold text-slate-900">Interruption de sécurité ou d’accès</h1>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed mb-5">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="cs-btn w-full min-h-[44px] bg-[#0F5E59] text-white text-sm hover:bg-[#0B4642]"
            >
              <RotateCcw className="w-4 h-4" />
              Recharger l’application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
