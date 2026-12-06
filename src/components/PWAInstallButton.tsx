import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'card' }> = ({
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return variant === 'card' ? (
      <div className="text-sm text-[#27856F] font-semibold">
        Application déjà installée sur cet appareil (mode autonome actif).
      </div>
    ) : null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'card'
            ? 'cs-btn-primary min-h-[44px] px-4 py-2.5 text-sm'
            : 'cs-btn min-h-[36px] border border-[#29445F]/25 bg-white px-3 py-1.5 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        Installer l’app
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'card'
              ? 'cs-btn min-h-[44px] border border-[#29445F]/30 bg-white px-4 py-2.5 text-sm text-[#172B46] hover:bg-[#DCE8F0]/40'
              : 'cs-btn min-h-[36px] border border-[#29445F]/25 bg-white px-3 py-1.5 text-xs text-[#172B46] hover:bg-[#DCE8F0]/40'
          }
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          Installer sur iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B46]/55 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl border border-[#172B46]/15">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-[#172B46]">Installer sur iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#29445F] hover:text-[#172B46]"
                  aria-label="Fermer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-sm text-[#29445F] space-y-2 list-decimal pl-4">
                <li>Touchez le bouton <strong>Partager</strong> dans la barre Safari.</li>
                <li>Faites défiler vers le bas puis touchez <strong>Sur l’écran d’accueil</strong>.</li>
                <li>Confirmez en touchant <strong>Ajouter</strong>.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="cs-btn-primary mt-5 w-full min-h-[44px] text-sm"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return variant === 'card' ? (
    <p className="text-xs text-[#29445F]">
      Utilisez le menu de votre navigateur (« Installer l’application » ou « Ajouter à l’écran d’accueil ») pour installer CAP SAVOIR MANAGER en mode PWA hors ligne.
    </p>
  ) : null;
};
