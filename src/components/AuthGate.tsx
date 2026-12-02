import React, { useState } from 'react';
import {
  ShieldAlert,
  Lock,
  LogIn,
  Smartphone,
  AlertTriangle,
  LogOut,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { PWAInstallButton } from './PWAInstallButton';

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
    <div className="min-h-screen bg-[#F4F6FA] flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-md cs-panel overflow-hidden">
          <div className="bg-[#0B254E] px-6 pt-7 pb-6 text-white flex flex-col items-center text-center">
            <div className="bg-white rounded-2xl p-2 shadow-sm mb-3.5">
              <img
                src="/assets/aistudio/1001140628_858f34db.jpg"
                alt="CAP SAVOIR"
                className="h-16 w-auto object-contain rounded-lg"
                referrerPolicy="no-referrer"
              />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-white">
              CAP SAVOIR MANAGER
            </h1>
            <p className="text-xs text-slate-200 mt-1">
              Gestion scolaire, présences et trésorerie · Abidjan
            </p>
          </div>

          <div className="p-6 sm:p-7 space-y-5">
            {deviceRevoked && (
              <div className="rounded-xl border border-red-200 bg-red-50/90 p-4 text-sm text-red-900">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Appareil révoqué par le propriétaire</p>
                    <p className="mt-1 text-xs leading-relaxed text-red-800">
                      L’accès de ce navigateur a été révoqué et le coffre hors ligne local a été effacé.
                      Utilisez un autre identifiant d’appareil ou reconnectez-vous après autorisation du propriétaire.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {(accessDeniedReason || authError) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-950">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Accès bloqué</p>
                    <p className="mt-1 text-xs leading-relaxed">
                      {accessDeniedReason || authError}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleLogin}
              disabled={busy}
              className="cs-btn w-full min-h-[48px] bg-[#F26B0A] px-5 py-3 text-sm text-white hover:bg-[#e06106] shadow-xs"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              {busy ? 'Connexion en cours...' : 'Se connecter avec Google'}
            </button>

            <div className="cs-inset p-3.5 text-xs text-slate-600 space-y-2">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-[#0B254E] shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Accès strictement réservé au compte propriétaire autorisé (
                  <strong className="text-slate-900">mb853724@gmail.com</strong>) ou aux collaborateurs ajoutés.
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Africa/Abidjan (GMT) · FCFA</span>
              <PWAInstallButton variant="compact" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PinLockScreen: React.FC = () => {
  const { user, unlockWithPin, signOutUser } = useCapSavoir();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length < 4) {
      setError('Saisissez votre code PIN à 4 chiffres minimum.');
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
    <div className="min-h-screen bg-[#0B254E] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl p-6 sm:p-7 shadow-xl border border-slate-200/80">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-12 h-12 rounded-2xl bg-[#0B254E]/8 flex items-center justify-center text-[#0B254E] mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#0B254E]">Session verrouillée</h2>
          <p className="text-xs text-slate-500 mt-1 truncate max-w-full">
            {user?.email || 'CAP SAVOIR MANAGER'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="pin-unlock-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Code PIN local de confort
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="pin-unlock-input"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="••••"
                autoFocus
                className="cs-input w-full min-h-[48px] pl-10 pr-4 text-center text-lg tracking-[0.4em] font-mono"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={checking}
            className="cs-btn w-full min-h-[48px] bg-[#F26B0A] text-white text-sm hover:bg-[#e06106]"
          >
            {checking ? 'Déchiffrement...' : 'Déverrouiller'}
          </button>
        </form>

        <button
          type="button"
          onClick={signOutUser}
          className="cs-btn mt-4 w-full min-h-[40px] text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <LogOut className="w-3.5 h-3.5" />
          Fermer la session Google
        </button>
      </div>
    </div>
  );
};
