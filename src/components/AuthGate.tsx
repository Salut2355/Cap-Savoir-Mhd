import React, { useState } from 'react';
import {
  Lock,
  LogIn,
  AlertTriangle,
  LogOut,
  KeyRound,
  ShieldCheck,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { PWAInstallButton } from './PWAInstallButton';
import { BannerAlert } from './ui/BannerAlert';

export const AuthGate: React.FC = () => {
  const {
    authError,
    accessDeniedReason,
    deviceRevoked,
    signInWithGoogle,
  } = useCapSavoir();
  const [busy, setBusy] = useState(false);

  const handleLogin = async () => {
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      // handled in context
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F9] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-[420px] cs-panel overflow-hidden">
        {/* Curved navy & orange brand wave header (from reference mockups) */}
        <div className="relative bg-gradient-to-br from-[#202A55] via-[#063199] to-[#202A55] pt-7 pb-10 px-6 text-center overflow-hidden">
          <div className="inline-flex items-center justify-center rounded-2xl bg-white p-2 shadow-md border border-white/60">
            <img
              src="/assets/aistudio/1001140628_858f34db.jpg"
              alt="CAP SAVOIR Manager"
              className="h-14 w-14 object-contain"
              referrerPolicy="no-referrer"
            />
          </div>
          <svg
            aria-hidden="true"
            viewBox="0 0 420 38"
            className="absolute inset-x-0 bottom-0 w-full h-[30px]"
            preserveAspectRatio="none"
          >
            <path d="M0,18 Q210,44 420,10 L420,38 L0,38 Z" fill="#F47214" />
            <path d="M0,24 Q210,48 420,18 L420,38 L0,38 Z" fill="#FFFFFF" />
          </svg>
        </div>

        <div className="px-7 pb-8 pt-2 sm:px-9 space-y-6">
          <div className="text-center space-y-1">
            <h1 className="text-[24px] font-bold text-[#202A55] tracking-tight leading-tight">
              CAP SAVOIR <span className="text-[#B84A00]">Manager</span>
            </h1>
            <p className="text-xs italic font-medium text-[#525B76]">
              On apprend, on comprend, on progresse !
            </p>
          </div>

          {deviceRevoked && (
            <BannerAlert tone="danger">
              <p className="font-semibold">Appareil bloqué</p>
              <p className="mt-0.5 text-xs text-[#B42318]">
                Cet appareil a été révoqué par le propriétaire. Contactez l’administrateur ou changez d’appareil.
              </p>
            </BannerAlert>
          )}

          {(accessDeniedReason || authError) && (
            <BannerAlert tone="warning">
              <p className="font-semibold">Connexion impossible</p>
              <p className="mt-0.5 text-xs text-[#202A55]">
                {accessDeniedReason || authError}
              </p>
            </BannerAlert>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleLogin}
              disabled={busy}
              className="cs-btn-cta w-full min-h-[48px] px-5 py-3 text-sm"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              {busy ? 'Connexion...' : 'Se connecter avec Google'}
            </button>
          </div>

          <div className="flex items-start gap-2.5 text-xs text-[#525B76] pt-4 border-t border-[#DFE0E1]">
            <ShieldCheck className="w-4 h-4 text-[#0C7516] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Accès réservé à l’équipe autorisée de CAP SAVOIR (propriétaire et collaborateurs validés).
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs text-[#525B76]">
            <span>Abidjan · FCFA</span>
            <PWAInstallButton variant="compact" />
          </div>
        </div>
      </div>
    </div>
  );
};

export const PinLockScreen: React.FC = () => {
  const { user, unlockWithPin, signOutUser } = useCapSavoir();
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length < 4) {
      setError('Entrez votre code PIN (4 chiffres minimum).');
      return;
    }
    setChecking(true);
    setError(null);
    const ok = await unlockWithPin(pin);
    setChecking(false);
    if (!ok) {
      setError('Code PIN incorrect.');
      setPin('');
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F6F9] flex items-center justify-center p-4">
      <div className="w-full max-w-sm cs-panel p-7 space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#F0F4FD] flex items-center justify-center text-[#063199] mb-3">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-[18px] font-bold text-[#202A55]">Application verrouillée</h2>
          <p className="text-xs text-[#525B76] mt-1 truncate max-w-full">
            {user?.email || 'CAP SAVOIR'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="pin-unlock-input" className="block text-xs font-semibold text-[#202A55] mb-1.5">
              Code PIN
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-[#525B76] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="pin-unlock-input"
                type={showPin ? 'text' : 'password'}
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="••••"
                autoFocus
                className="cs-input w-full min-h-[48px] pl-10 pr-12 text-center text-lg tracking-[0.4em] font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                aria-label={showPin ? 'Masquer le code PIN' : 'Afficher le code PIN'}
                className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#525B76] hover:text-[#202A55] hover:bg-[#F5F6F9] cursor-pointer"
              >
                {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-[#B42318] bg-[#FEF2F2] border border-[#E74C3C]/40 rounded-xl px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#E74C3C]" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={checking}
            className="cs-btn-primary w-full min-h-[48px] text-sm"
          >
            {checking ? 'Vérification...' : 'Déverrouiller'}
          </button>
        </form>

        <button
          type="button"
          onClick={signOutUser}
          className="cs-btn w-full min-h-[44px] text-xs font-semibold text-[#525B76] hover:text-[#202A55] hover:bg-[#F5F6F9]"
        >
          <LogOut className="w-3.5 h-3.5" />
          Changer de compte
        </button>
      </div>
    </div>
  );
};
