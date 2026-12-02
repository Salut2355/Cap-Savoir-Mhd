/**
 * Utilitaires sécurisés de mise en forme téléphonique (Côte d'Ivoire +225 / international)
 * et génération de liens WhatsApp / SMS / Appel sans window.open ni schéma dangereux.
 */

export function formatCiPhoneForWhatsApp(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D+/g, '');
  if (!digits) return null;

  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  if (hasPlus || trimmed.startsWith('00')) {
    // Numéro international explicite (ex. +2250701020304 -> 2250701020304)
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
  }

  // Déjà préfixé 225 sans "+" (ex. 2250701020304 -> 13 chiffres ou 22507010203 -> 11 chiffres)
  if (digits.startsWith('225') && (digits.length === 13 || digits.length === 11)) {
    return digits;
  }

  // Numéro local ivoirien à 10 chiffres (ex. 0701020304, 05..., 01..., 27...) ou ancien 8 chiffres
  if (digits.length === 10 || digits.length === 8) {
    return `225${digits}`;
  }

  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function buildWhatsAppUrl(rawPhone?: string | null, message?: string): string | null {
  const e164Digits = formatCiPhoneForWhatsApp(rawPhone);
  if (!e164Digits) return null;
  const base = `https://wa.me/${e164Digits}`;
  if (!message || !message.trim()) return base;
  return `${base}?text=${encodeURIComponent(message)}`;
}

export function buildTelUrl(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const cleaned = rawPhone.trim().replace(/[^\d+]/g, '');
  const digits = cleaned.replace(/\D+/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return `tel:${cleaned.startsWith('+') ? `+${digits}` : digits}`;
}

export function buildSmsUrl(rawPhone?: string | null, message?: string): string | null {
  if (!rawPhone) return null;
  const cleaned = rawPhone.trim().replace(/[^\d+]/g, '');
  const digits = cleaned.replace(/\D+/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  const target = cleaned.startsWith('+') ? `+${digits}` : digits;
  if (!message || !message.trim()) return `sms:${target}`;
  return `sms:${target}?body=${encodeURIComponent(message)}`;
}
