import React, { useState } from 'react';
import { CheckCircle2, ArrowRight, Clock, ShieldCheck } from 'lucide-react';
import { useCapSavoir } from '../context/CapSavoirContext';
import { INITIAL_GROUPS_SEED, formatGroupScheduleText } from '../engine/groupEngine';

export const FirstRunWizard: React.FC = () => {
  const { user, completeInitialSetup } = useCapSavoir();
  const [centerName, setCenterName] = useState('CAP SAVOIR');
  const [tagline, setTagline] = useState('COURS À DOMICILE SUR MESURE');
  const [address, setAddress] = useState('Abidjan, Côte d’Ivoire');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(user?.email || 'mb853724@gmail.com');
  const [lateDays, setLateDays] = useState(5);
  const [suspensionDays, setSuspensionDays] = useState(15);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (suspensionDays < lateDays) {
      setError('Le délai de suspension doit être supérieur ou égal au délai de retard.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await completeInitialSetup({
        centerName,
        tagline,
        address,
        phone,
        email,
        lateDays,
        suspensionDays,
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Erreur lors de l’initialisation.';
      try {
        const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
        if (parsed.error) {
          setError(
            `Erreur Firestore (${parsed.operationType || 'opération'} sur ${parsed.path || 'données'}) : ${parsed.error}`
          );
        } else {
          setError(raw);
        }
      } catch {
        setError(raw);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6FA] py-8 px-4 flex items-center justify-center">
      <div className="w-full max-w-2xl cs-panel p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-6 border-b border-slate-100">
          <img
            src="/assets/aistudio/1001140628_858f34db.jpg"
            alt="CAP SAVOIR"
            className="h-14 w-auto object-contain rounded-lg self-start border border-slate-200 bg-white p-0.5"
            referrerPolicy="no-referrer"
          />
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Mise en service initiale de CAP SAVOIR MANAGER
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Base propre détectée. Validez les paramètres de démarrage du centre (modifiables à tout moment dans Paramètres).
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nom officiel du centre
              </label>
              <input
                type="text"
                required
                value={centerName}
                onChange={(e) => setCenterName(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Mention / Devise
              </label>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Téléphone du centre
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+225 07 XX XX XX XX"
                className="cs-input w-full min-h-[44px] px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Adresse / Commune
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                E-mail de contact (reçus)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="cs-input w-full min-h-[44px] px-3.5 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Retard (jours)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={lateDays}
                  onChange={(e) => setLateDays(Number(e.target.value))}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Suspension (jours)
                </label>
                <input
                  type="number"
                  min={lateDays}
                  max={120}
                  value={suspensionDays}
                  onChange={(e) => setSuspensionDays(Number(e.target.value))}
                  className="cs-input w-full min-h-[44px] px-3 text-sm tabular-nums"
                />
              </div>
            </div>
          </div>

          <div className="cs-inset p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F5E59]">
              <Clock className="w-4 h-4 text-[#0F5E59]" />
              Configuration automatique créée à l’initialisation
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700">
              <div className="space-y-1">
                <p className="font-semibold text-slate-900">Groupes et horaires initiaux :</p>
                {INITIAL_GROUPS_SEED.map((g) => (
                  <p key={g.code}>
                    <strong>{g.code}</strong> : {formatGroupScheduleText(g.activeDays, g.startTime, g.endTime)}
                  </p>
                ))}
              </div>
              <div className="space-y-1">
                <p className="font-semibold text-slate-900">Tarifs mensuels de départ :</p>
                <p>Primaire (CP1 à CM2) : <strong className="tabular-nums">5 000 FCFA</strong></p>
                <p>Collège (6e, 5e, 4e) : <strong className="tabular-nums">10 000 FCFA</strong></p>
                <p className="text-slate-500 pt-1">
                  Bascule à 00h00 Africa/Abidjan à J+{lateDays} (En retard) et J+{suspensionDays} (Suspendu).
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Aucune donnée fictive créée : base prête pour la production.</span>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="cs-btn min-h-[46px] bg-[#0F5E59] px-6 py-3 text-sm text-white hover:bg-[#0B4642]"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Initialisation...' : 'Valider et ouvrir le centre'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
