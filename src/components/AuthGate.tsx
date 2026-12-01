import React, { useState } from 'react';
import { ShieldAlert, Lock, LogIn, Smartphone, AlertTriangle, LogOut, KeyRound } from 'lucide-react';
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
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8">
        <div className="flex flex-col items-center text-center mb-6">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-24 w-auto object-contain mb-3 rounded-lg"
          />
          <h1 className="text-xl font-bold text-[#0B254E] tracking-tight">
            CAP SAVOIR MANAGER
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Gestion scolaire, présences et trésorerie — Abidjan
          </p>
        </div>

        {deviceRevoked && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <div className="flex items-start gap-2.5">
              <Smartphone className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Appareil révoqué par le propriétaire</p>
                <p className="mt-1 text-xs leading-relaxed text-red-800">
                  L’accès de ce navigateur a été révoqué et le coffre hors ligne local a été effacé.
                  Si cet appareil a été retrouvé ou réautorisé, utilisez un autre identifiant d’appareil ou reconnectez-vous après autorisation du propriétaire.
                </p>
              </div>
            </div>
          </div>
        )}

        {(accessDeniedReason || authError) && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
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
          className="w-full min-h-[48px] flex items-center justify-center gap-2.5 rounded-xl bg-[#0B254E] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0B254E]/92 disabled:opacity-60 transition cursor-pointer"
        >
          <LogIn className="w-4 h-4 shrink-0" />
          {busy ? 'Connexion en cours...' : 'Se connecter avec Google'}
        </button>

        <div className="mt-5 pt-4 border-t border-slate-100 space-y-2.5 text-xs text-slate-500">
          <p className="leading-relaxed">
            Accès strictement réservé au compte propriétaire autorisé (<strong className="text-slate-700">mb853724@gmail.com</strong>) ou aux utilisateurs explicitement ajoutés par le propriétaire.
          </p>
          <div className="flex items-center justify-between pt-1">
            <span>Fuseau : Africa/Abidjan (GMT)</span>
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
      <div className="w-full max-w-sm bg-white rounded-2xl p-6 shadow-xl border border-slate-200">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-[#0B254E] mb-3">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Session verrouillée</h2>
          <p className="text-xs text-slate-500 mt-1">
            {user?.email || 'CAP SAVOIR MANAGER'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="pin-unlock-input" className="block text-xs font-medium text-slate-700 mb-1.5">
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
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl border border-slate-300 text-center text-lg tracking-[0.4em] font-mono focus:outline-none focus:ring-2 focus:ring-[#0B254E]"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={checking}
            className="w-full min-h-[46px] rounded-xl bg-[#F26B0A] text-white text-sm font-semibold hover:bg-[#F26B0A]/90 transition cursor-pointer"
          >
            {checking ? 'Déchiffrement...' : 'Déverrouiller'}
          </button>
        </form>

        <button
          type="button"
          onClick={signOutUser}
          className="mt-4 w-full min-h-[40px] flex items-center justify-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Fermer la session Google
        </button>
      </div>
    </div>
  );
};
