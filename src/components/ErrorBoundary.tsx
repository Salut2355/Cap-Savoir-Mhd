import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, LogOut } from 'lucide-react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';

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

  private handleSignOutAndReload = async () => {
    try {
      await signOut(auth);
    } catch {
      // ignore
    }
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      let isPermissionError = /missing or insufficient permissions|permission-denied/i.test(
        this.state.message
      );

      try {
        const parsed = JSON.parse(this.state.message) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed.error) {
          isPermissionError =
            isPermissionError ||
            /missing or insufficient permissions|permission-denied/i.test(parsed.error);
          friendly = `Opération ${parsed.operationType || 'Firestore'} sur « ${parsed.path || 'données'} » : ${parsed.error}`;
        }
      } catch {
        // Keep raw message
      }

      return (
        <div className="min-h-screen bg-[#F5F4F0] flex items-center justify-center p-4">
          <div className="w-full max-w-md cs-panel p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#F28A45]/20 text-[#172B46] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-[#172B46]">
                  {isPermissionError
                    ? 'Accès Firestore refusé'
                    : 'Interruption de l’application'}
                </h1>
                <p className="text-xs text-[#29445F] mt-0.5">
                  {isPermissionError
                    ? 'Droits insuffisants ou règles de sécurité Firestore non encore déployées.'
                    : 'Une erreur bloquante a empêché l’affichage de cette vue.'}
                </p>
              </div>
            </div>

            <div className="cs-inset p-3 text-xs text-[#29445F] leading-relaxed break-words">
              {friendly}
            </div>

            {isPermissionError && (
              <div className="cs-info-box p-3 text-xs leading-relaxed">
                Vérifiez que votre compte est bien autorisé dans le centre et que le fichier{' '}
                <span className="font-mono font-semibold">firestore.rules</span> à jour est déployé sur le projet Firebase.
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="cs-btn-primary flex-1 min-h-[44px] px-4 text-sm"
              >
                <RotateCcw className="w-4 h-4" />
                Réessayer
              </button>
              <button
                type="button"
                onClick={this.handleSignOutAndReload}
                className="cs-btn min-h-[44px] px-4 border border-[#29445F]/25 bg-white text-sm text-[#172B46] hover:bg-[#F5F4F0]"
              >
                <LogOut className="w-4 h-4" />
                Déconnexion
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
