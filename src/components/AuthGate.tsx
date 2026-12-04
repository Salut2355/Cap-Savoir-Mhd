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
  Check,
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
    <div className="min-h-screen bg-[#F6F8FA] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl bg-white border border-slate-200/90 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12">
        {/* Left Institutional Column */}
        <div className="md:col-span-5 bg-[#F1F5F4] border-b md:border-b-0 md:border-r border-slate-200/80 p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/1001140628_858f34db.jpg"
                alt="CAP SAVOIR"
                className="h-12 w-12 object-contain rounded-xl border border-slate-200 bg-white p-1"
                referrerPolicy="no-referrer"
              />
              <div>
                <p className="text-base font-bold text-slate-900">CAP SAVOIR</p>
                <p className="text-xs text-slate-500">Gestion du centre · Abidjan</p>
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 leading-tight">
                Pilotage administratif, pédagogique et financier
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Un espace unifié pour suivre les inscriptions, les séances, les présences et la trésorerie en FCFA, même sans connexion internet.
              </p>
            </div>
          </div>

          <ul className="space-y-2.5 text-xs text-slate-700 pt-2 border-t border-slate-200/70">
            <li className="flex items-center gap-2">
              <Check className="w-4 h-4 text-[#0F5E59] shrink-0" />
              <span>Cycles mensuels automatiques & alertes J-5</span>
            </li>
            <li className="flex items-center gap-2">
              <Check className="w-4 h-4 text-[#0F5E59] shrink-0" />
              <span>Caisse multicanal, reçus & sauvegardes SHA-256</span>
            </li>
            <li className="flex items-center gap-2">
              <Check className="w-4 h-4 text-[#0F5E59] shrink-0" />
              <span>Synchronisation sécurisée multi-appareils</span>
            </li>
          </ul>
        </div>

        {/* Right Sign-In Column */}
        <div className="md:col-span-7 p-6 sm:p-9 flex flex-col justify-between gap-6">
          <div className="space-y-5">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Connexion à l’espace de gestion</h2>
              <p className="text-xs text-slate-500 mt-1">
                Identifiez-vous avec votre compte Google autorisé pour accéder aux données du centre.
              </p>
            </div>

            {deviceRevoked && (
              <div className="rounded-lg border border-rose-200 bg-rose-50/90 p-4 text-sm text-rose-900">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Appareil révoqué par le propriétaire</p>
                    <p className="mt-1 text-xs leading-relaxed text-rose-800">
                      L’accès de ce navigateur a été révoqué et le coffre hors ligne local a été effacé.
                      Utilisez un autre identifiant d’appareil ou reconnectez-vous après autorisation du propriétaire.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {(accessDeniedReason || authError) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/90 p-4 text-sm text-amber-950">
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
              className="cs-btn w-full min-h-[48px] bg-[#0F5E59] px-5 py-3 text-sm text-white hover:bg-[#0B4642]"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              {busy ? 'Connexion en cours...' : 'Se connecter avec Google'}
            </button>

            <div className="cs-inset p-3.5 text-xs text-slate-600 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#0F5E59] shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Accès réservé au compte propriétaire (<strong className="text-slate-900">mb853724@gmail.com</strong>) et aux collaborateurs explicitement autorisés.
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>Africa/Abidjan (GMT) · FCFA</span>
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
    <div className="min-h-screen bg-[#F6F8FA] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/90">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-12 h-12 rounded-xl bg-[#0F5E59]/10 flex items-center justify-center text-[#0F5E59] mb-3">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Session verrouillée</h2>
          <p className="text-xs text-slate-500 mt-1 truncate max-w-full">
            {user?.email || 'CAP SAVOIR MANAGER'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="pin-unlock-input" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Code PIN local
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
            <div className="flex items-center gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={checking}
            className="cs-btn w-full min-h-[48px] bg-[#0F5E59] text-white text-sm hover:bg-[#0B4642]"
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
