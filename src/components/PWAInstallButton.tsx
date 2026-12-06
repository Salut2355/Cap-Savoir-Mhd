import React, { useEffect, useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { ModalShell } from './ui/ModalShell';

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
      <div className="text-[13px] text-[#27856F] font-semibold">
        Application installée sur cet appareil (mode autonome actif).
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
            : 'cs-btn-secondary min-h-[36px] px-3 py-1.5 text-xs'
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
              ? 'cs-btn-secondary min-h-[44px] px-4 py-2.5 text-sm'
              : 'cs-btn-secondary min-h-[36px] px-3 py-1.5 text-xs'
          }
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          Installer sur iOS
        </button>

        <ModalShell
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Installer sur iPhone / iPad"
          size="sm"
          footer={
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="cs-btn-primary w-full min-h-[44px] text-sm"
            >
              Compris
            </button>
          }
        >
          <ol className="text-sm text-[#29445F] space-y-2.5 list-decimal pl-5 leading-relaxed">
            <li>Touchez le bouton <strong>Partager</strong> dans la barre Safari.</li>
            <li>Faites défiler vers le bas puis touchez <strong>Sur l’écran d’accueil</strong>.</li>
            <li>Confirmez en touchant <strong>Ajouter</strong>.</li>
          </ol>
        </ModalShell>
      </>
    );
  }

  return variant === 'card' ? (
    <p className="text-xs text-[#29445F] leading-relaxed">
      Utilisez le menu de votre navigateur (« Installer l’application » ou « Ajouter à l’écran d’accueil ») pour installer CAP SAVOIR MANAGER hors ligne.
    </p>
  ) : null;
};
