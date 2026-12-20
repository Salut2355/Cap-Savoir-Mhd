# CAP SAVOIR MANAGER

Application web progressive (PWA) de gestion scolaire, administrative, commerciale et financière pour le centre éducatif **CAP SAVOIR** (Abidjan, fuseau horaire `Africa/Abidjan`, devise `FCFA / XOF`).

## Architecture générale

- **Frontend** : React 19, TypeScript, Tailwind CSS v4, Vite 8 (`src/`).
  - Moteurs métier purs préservés dans `src/engine/` (`abidjanDate.ts`, `billingEngine.ts`, `financeEngine.ts`, `groupEngine.ts`).
  - Contexte transactionnel et synchronisation hors ligne chiffrée (IndexedDB + AES-GCM + PBKDF2-SHA256) dans `src/context/CapSavoirContext.tsx`.
  - Interface unifiée autour de la palette officielle à 8 couleurs (`#172B46`, `#29445F`, `#F5F4F0`, `#FFFFFF`, `#F28A45`, `#27856F`, `#DCE8F0`, `#E9E5F2`), utilisable sur ordinateur (`>= 1024px`) et mobile (`375px`, cibles tactiles `>= 44px`).
- **Backend & Parité edge** :
  - `server.ts` (Express + `vite.middlewares` en développement sur le port `3000`).
  - `functions/api/[[route]].ts` (Cloudflare Pages Functions + KV + validation partagée via `src/lib/devicePolicy.ts`).
- **Base de données & Sécurité** :
  - Firebase Authentication (Google) et Cloud Firestore (`firestore.rules`, `firebase-blueprint.json`).
  - Réservation atomique des places par groupe via la collection dédiée `groupSeats`.
  - Grand livre financier immuable (`invoices`, `payments`, `refunds`, `expenses`, `otherRevenues`, `cashClosings`, `auditLogs`).

## PWA et compatibilité mobile

L'application est livrée sous forme de **PWA installable** (manifeste généré via `vite-plugin-pwa`, service worker Workbox `dist/sw.js`, installation directe depuis Chrome Android, Edge/Chrome Desktop et Safari iOS). Aucun binaire APK Android natif (Capacitor/Kotlin) n'est compilé dans ce dépôt.

## Variables d'environnement

Définir ces variables dans l'environnement d'exécution (voir `.env.example`, sans jamais stocker de secret dans le dépôt) :

- `GEMINI_API_KEY` : clé API Gemini côté serveur (optionnelle selon les fonctionnalités serveur).
- `APP_URL` : URL publique d'hébergement de l'application.
- `DEVICE_SESSION_SECRET` : secret hexadécimal d'au moins 32 octets (64 caractères hexadécimaux recommandés) pour la signature HMAC-SHA256 des jetons d'appareil.

## Commandes de vérification et de build

```bash
# 1. Vérification TypeScript stricte
npx tsc --noEmit

# 2. Validation statique ESLint des règles Firestore
npx eslint firestore.rules

# 3. Suite de tests unitaires métier et sécurité P0-01 (ne valide PAS les règles Firestore)
npm run test:unit

# 4. Suite de tests réels sous émulateur Firestore (nécessite Java >= 21 et firebase.json)
npm run test:rules

# 5. Suite complète (tests unitaires + règles Firestore)
npm run test:all

# 6. Build de production et génération du bundle PWA
npm run build
```

## Procédure obligatoire avant mise en production

1. **Déployer les règles Firestore validées** (non déployées automatiquement) depuis un poste autorisé :
   ```bash
   firebase deploy --only firestore:rules
   ```
2. **Exécuter la synchronisation `groupSeats`** depuis l'interface (*Paramètres > Intégrité des places de groupes (groupSeats)*) avec le compte propriétaire principal (`mb853724@gmail.com`) :
   - Cliquer d'abord sur **Vérifier cohérence** puis sur **Migrer / Synchroniser groupSeats** afin d'aligner les fiches historiques sur le registre atomique `groupSeats`.
3. **Vérifier la configuration serveur** : s'assurer que `DEVICE_SESSION_SECRET` est configuré en production (Express ou Cloudflare Pages) et télécharger une sauvegarde JSON SHA-256 de référence avant ouverture aux utilisateurs.
