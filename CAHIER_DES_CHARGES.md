# CAHIER DES CHARGES FONCTIONNEL ET TECHNIQUE
## Application Web Progressive : **CAP SAVOIR MANAGER**

**Établissement :** Centre éducatif **CAP SAVOIR** (Abidjan, Côte d’Ivoire)  
**Fuseau horaire de référence :** `Africa/Abidjan` (UTC+0 permanent)  
**Devise unique :** Franc CFA BCEAO (`FCFA` / `XOF`, montants entiers)  
**Langue de l’interface :** Français (100 %)  

---

## 1. Contexte, Objectifs et Périmètre du Projet

### 1.1 Objectif général
**CAP SAVOIR MANAGER** est une application web progressive (PWA) hors ligne prioritaire destinée à la gestion complète du centre de soutien scolaire **CAP SAVOIR** à Abidjan. Elle centralise sur une interface unique (desktop et mobile) :
- Le suivi administratif et pédagogique des élèves et de leurs groupes ;
- Le pointage quotidien des présences par séance ;
- La facturation cyclique individuelle (écolages mensuels), les encaissements, les reçus, les remboursements et le rapprochement de caisse ;
- La prospection commerciale (CRM et conversion en élève) ;
- Les rapports financiers et pédagogiques, l’export comptable (CSV / JSON) et les sauvegardes vérifiables sans surcoût d’infrastructure (0 FCFA).

### 1.2 Contraintes d’usage terrain (Abidjan)
1. **Continuité hors ligne :** l’application reste utilisable sans connexion Internet grâce au coffre-fort local chiffré (IndexedDB + AES-GCM) et à une file d’attente transactionnelle synchronisée automatiquement dès le retour du réseau.
2. **Référentiel horaire unique :** toutes les dates de facturation, retards (`J+5`), suspensions (`J+15`), séances et reçus sont calculés strictement selon `Africa/Abidjan`, indépendamment du fuseau de l’appareil utilisé.
3. **Intégrité financière stricte :** aucune suppression silencieuse d’écriture comptable validée ; toute correction passe par un remboursement traçable ou une écriture corrective motivée.

---

## 2. Acteurs, Rôles et Politique d’Accès (RBAC)

| Rôle | Identification | Droits et responsabilités |
| :--- | :--- | :--- |
| **Propriétaire principal** | Compte Google désigné (`mb853724@gmail.com`) | Accès total : paramétrage du centre, gestion des tarifs, gestion des comptes autorisés, révocation d’appareils, coupure d’urgence globale des sessions, écritures correctives, restauration complète, suppression de données de test / réinitialisation globale. |
| **Propriétaire délégué** | Compte inscrit dans `authorizedUsers` avec `role = owner` et `status = active` | Administration courante, gestion des tarifs, gestion du personnel et des appareils, lecture du journal d’audit. |
| **Personnel / Secrétariat** | Compte inscrit dans `authorizedUsers` avec `role = staff` et `status = active` | Gestion des élèves, groupes, séances, pointage des présences, encaissements, dépenses/recettes, prospects, consultation des rapports. |
| **Compte non autorisé / révoqué** | Tout autre compte Google ou compte `revoked` | Blocage immédiat côté UI, API serveur et règles Firestore. |

### Sécurité des sessions et des appareils
- **Authentification Google (Firebase Auth)** avec adresse e-mail vérifiée obligatoire.
- **Enrôlement obligatoire d’appareil (`devices`)** : chaque poste/tablette obtient un identifiant unique `deviceId` lié à son utilisateur et validé par jeton HMAC côté serveur (`/api/auth/device/enroll`) ainsi que par les règles Firestore (`isActiveDevice`).
- **Révocation instantanée :** la révocation d’un appareil ou la coupure globale (`minAuthTimeSeconds`) force la déconnexion immédiate et efface le coffre local chiffré de l’appareil révoqué.
- **Verrouillage local par code PIN :** déverrouillage rapide hors ligne et protection des données locales par chiffrement **AES-256-GCM** (clé dérivée par PBKDF2).

---

## 3. Spécifications Fonctionnelles Détaillées

### 3.1 Tableau de bord (`Accueil`)
- Indicateurs clés en temps réel :
  - Nombre d’élèves suivis (`actifs`, `inscrits`, `suspendus`) et total dossiers ;
  - Encaissé net réel du mois en cours vs montant facturé sur la période ;
  - Total des créances impayées et nombre d’élèves en retard (`>= J+5`) ;
  - État de la dernière sauvegarde.
- Suivi de la capacité d’occupation par groupe (`effectif / capacité`, barre de progression) et répartition par niveau scolaire (`CP1` à `4e`).
- Alertes opérationnelles :
  - **Signal J-N configurable (défaut J-5, à signaler aux parents)** : affichage permanent en bannière, badge de navigation et bloc dédié sur le tableau de bord avec copie rapide d’avis amiable, bouton 1-clic **Relance faite** (journalisation immédiate) et raccourci d’encaissement ;
  - Retards et suspensions ;
  - Relances prospects du jour ou en retard ;
  - **Prochains signaux J-N dans les 7 prochains jours** (prévision de trésorerie) ;
  - Synchronisation manuelle de l’échéancier individuel.

### 3.2 Gestion des Élèves (`Élèves`)
- **Inscription complète :**
  - Matricule séquentiel unique anti-collision (`CS-AAAA-NNN`).
  - Détection anti-doublon sur `(prénom + nom normalisés, téléphone tuteur)`.
  - Champ optionnel **Code famille / fratrie (`familyCode`)** pour regrouper des frères et sœurs même lorsque les numéros des parents diffèrent (à défaut, regroupement automatique sur le téléphone tuteur normalisé `+225` / `00225`).
  - Distinction stricte entre **date d’inscription (`enrollmentDate`)** et **date de début réel des cours (`courseStartDate`)** servant de jour d’ancrage mensuel.
  - Affectation immédiate à un groupe avec création de l’historique `groupAssignments`.
- **Cycle de vie de l’élève :**
  - Statuts : `preinscrit`, `inscrit`, `actif`, `suspendu`, `en_pause`, `parti`, `archive`.
  - **Mise en pause / Reprise (`en_pause` ↔ `actif`)** : suspend la génération de nouvelles échéances futures pendant l’arrêt temporaire tout en conservant les dettes antérieures.
  - **Départ effectif (`parti`) :** arrête définitivement la facturation à `effectiveDepartureDate` **sans aucun calcul au prorata**, conserve intégralement l’historique des dettes, paiements et présences, et clôture l’affectation de groupe.
  - **Archivage / Réactivation** sans perte de données.
  - **Suppression en cascade d’un dossier de test** (réservée au propriétaire principal).
- **Dossier élève détaillé (3 onglets) :**
  1. *Dossier & Groupes :* coordonnées, tuteur, bloc **Fratrie détectée** (liens rapides vers les frères/sœurs et solde cumulé du foyer), historique des transferts de groupe, actions de cycle de vie.
  2. *Échéances & Reçus :* solde restant dû, bouton **Encaisser cet élève**, bouton **Copier rappel tuteur**, bouton **Rappel groupé fratrie**, **prévisualisation du prochain signal J-N** (date de création prévue et fin de cycle), **Journal des relances parents** (saisie canal + motif + historique daté immuable), liste des échéances créées et historique des règlements.
  3. *Présences :* historique complet des pointages de l’élève.

### 3.3 Groupes Pédagogiques & Séances (`Groupes`)
- **Groupes initiaux et personnalisés :** `G1`, `G2`, `G3` préconfigurables avec niveaux acceptés, capacité d’accueil, salle, **intervenant / enseignant optionnel (`teacherName`, prévu pour une éventuelle intégration future ; le centre fonctionne actuellement en gestion solo sans module de paie)**, jours actifs, heures de début/fin et date de prise d’effet (`effectiveFromDate`).
- **Historique immuable des horaires (`groupScheduleHistory`) :** toute modification d’horaire s’applique uniquement à partir de `effectiveFromDate` sans altérer les séances ni les statistiques passées.
- **Planification et exceptions :**
  - Génération automatique des séances sur 14 jours selon les horaires en vigueur ;
  - Fermeture exceptionnelle du centre sur une date ou une plage multi-jours (création si nécessaire et annulation en lot des séances de la période) ;
  - Gestion individuelle des séances (`prevue`, `realisee`, `annulee`, `reportee`, `deplacee`). Les séances annulées sont exclues du calcul du taux d’assiduité.

### 3.4 Pointage des Présences (`Présences`)
- Sélection rapide par date (`Africa/Abidjan`) et par groupe, avec création à la demande de la séance du jour si prévue à l’horaire.
- Bouton de pointage groupé **« Tous présents »** et saisie individuelle tactile : `Présent`, `Retard`, `Abs. just.`, `Abs. injust.`.
- **Règle métier :** une absence ne modifie jamais automatiquement le montant d’écolage dû.
- Détection des conflits de modification multi-appareils via champ de version incrémental (`version`) et journalisation des corrections (`attendanceCorrections`).

### 3.5 Finances, Échéancier & Caisse (`Finances`)
- **Encaissements & Reçus :**
  - Mode **Individuel** ou **Encaissement groupé fratrie** : sélection d’un foyer multi-enfants, ventilation des montants par enfant validée en amont (`validateFamilyGroupedEntries`) et générant des reçus séquentiels distincts (`REC-AAAA-NNNN`).
  - Récapitulatif dynamique en temps réel (total alloué vs trop-perçu transformé en crédit), avertissement si des échéances restent non cochées alors qu’un montant est saisi, et garde d’avertissement si la date espèces est antérieure ou égale à la dernière clôture de caisse.
  - Choix manuel des échéances à régler, possibilité d’appliquer un **crédit élève disponible** et saisie du montant réellement encaissé.
  - Distinction entre règlement **initial** et versement **complémentaire** (rattaché à l’échéance d’origine).
  - Gestion du trop-perçu transformé automatiquement en `studentCredits` utilisable sur les prochains cycles.
  - Canaux supportés : `Espèces`, `Wave`, `Orange Money`, `MTN Mobile Money`, `Virement bancaire`, `Chèque` (avec référence externe).
  - Génération de reçu numéroté (`REC-AAAA-NNNN`, avec suffixe appareil en mode hors ligne), envoi 1-clic vers **WhatsApp parent**, impression directe et réimpression marquée **DUPLICATA** (compteur `printCount` incrémenté en base).
  - Recherche instantanée dans le journal des encaissements par numéro de reçu, élève ou matricule, et filtre par mode de paiement.
- **Échéances, Signal J-N, Fratries, Retards & Suspensions :**
  - Filtres dédiés : `Tous`, `À signaler J-N`, `En retard`, `Suspendus`.
  - Bloc **Fratries / familles avec solde dû** permettant d’ouvrir **WhatsApp fratrie**, de copier un rappel groupé et d’encaisser la fratrie en un clic.
  - Liste des élèves débiteurs triés par solde dû, statuts clairs (**Signal J-N · À signaler aux parents**, **En retard**, **Suspension déclenchée** et dernier contact parent), bouton 1-clic **WhatsApp**, copie du message (`Signaler parent / Rappel`), formulaire inline **Journaliser** (`parentReminders`, désormais pleinement compatible avec la file hors ligne chiffrée), copie en lot **Copier la liste à signaler**, plus raccourci **Encaisser**.
- **Dépenses & Autres recettes :**
  - Saisie traçable des sorties de caisse et recettes annexes (livres, frais divers, etc.) avec numérotation séquentielle (`DEP-*`, `REC-ANN-*`) et avertissement en cas de date espèces sur une période déjà clôturée.
- **Remboursements & Écritures correctives :**
  - Remboursement plafonné au montant encaissé disponible (`getMaxRefundableAmount`) avec reçu dédié `RMB-*`.
  - Annulation motivée via écriture corrective (`financialAdjustments`) bloquant toute double annulation ou annulation d’un crédit déjà consommé.
- **Rapprochement & Clôture de caisse :**
  - Calcul séparé des espèces théoriques (`Solde ouverture + Entrées espèces - Dépenses espèces - Remboursements espèces`) et des totaux par canal électronique (`Wave`, `Orange Money`, `MTN MoMo`, `Virement`, `Chèque`).
  - Saisie du comptage physique et justification obligatoire en cas d’écart avant validation définitive (`cashClosings`).

### 3.6 Prospection Commerciale (`Prospects`)
- Suivi par étapes : `Nouveau`, `Contacté`, `Essai / Évaluation`, `Converti en élève`, `Sans suite`.
- Détection des doublons à la création, appel téléphonique / message WhatsApp direct en 1 clic (`+225`), journal des relances (`prospectFollowUps`) avec alerte automatique sur la date de prochaine relance.
- Conversion directe en dossier élève actif avec préremplissage des coordonnées et liaison `sourceProspectId`.

### 3.7 Rapports & Exports (`Rapports`)
- Filtrage libre par plage de dates (`dateStart` → `dateEnd`) distinguant strictement :
  - Total facturé sur la période ;
  - Encaissements initiaux vs complémentaires ;
  - Remboursements déduits ;
  - Net encaissé scolarité, **taux de recouvrement écolage (%)**, autres recettes, dépenses et résultat d’exploitation ;
  - Créances impayées totales et ventilation par mode de paiement.
- Indicateurs pédagogiques, suivi & commerciaux : séances réalisées / annulées, taux d’assiduité, **volume horaire réalisé par groupe** (suivi opérationnel sans calcul de rémunération), **nombre de relances parents journalisées**, taux de conversion des prospects.
- Exports CSV UTF-8 sécurisés contre l’injection de formules tableur (neutralisation des préfixes `=`, `+`, `-`, `@` sur les chaînes) prêts pour tableur : Élèves, Paiements, Échéances (avec dates de cycle et d’échéance), Dépenses & Recettes.

### 3.8 Paramètres, Sécurité & Sauvegardes (`Paramètres`)
- Édition des informations du centre, du **délai de pré-facturation (`preBillingLeadDays`, borné de 1 à 15 jours, défaut 5 jours avec préréglages J-3 / J-5 / J-7)** et des seuils de retard (`lateDays`, défaut `5`) et suspension (`suspensionDays`, défaut `15`).
- Activation optionnelle des **notifications locales PWA** (alerte appareil sur les signaux `J-N`, uniquement après consentement explicite de l’utilisateur).
- Gestion des tarifs mensuels par niveau (`CP1`–`CM2` à `5 000 FCFA`, `6e`–`4e` à `10 000 FCFA` par défaut) avec **date de prise d’effet (`effectiveFromDate`)** et historique `rateHistory` sans modification rétroactive.
- Gestion des utilisateurs autorisés (`authorizedUsers`), révocation d’appareils (`devices`), bouton d’urgence **Couper toutes les sessions**.
- Configuration / suppression du code PIN local.
- **Sauvegarde & Restauration (0 FCFA) :**
  - Export JSON complet signé par **empreinte SHA-256** (`cap_savoir_backup_*.json`).
  - Prévisualisation comparative avant restauration avec vérification stricte de l’intégrité SHA-256 (rejet de tout fichier altéré).
  - Sauvegarde Google Drive strictement optionnelle (OAuth client).
- **Réinitialisation globale (Propriétaire principal uniquement) :** suppression complète des données du locataire (`NETTOYER`).

---

## 4. Règles Métier Impératives (Moteur de Calcul)

1. **Cycles mensuels individuels avec pré-création configurable (`J-N`, défaut `J-5`) :**
   - Chaque élève est ancré sur le jour de sa `courseStartDate` (`anchorDay`, ex. `7`, `14`, `29`, `30`, `31`).
   - Les mois plus courts (février bissextile/non bissextile, mois de 30 jours) bornent temporairement le jour (`28`/`29`/`30`) tout en restaurant l’`anchorDay` d’origine les mois suivants (`addMonthsWithAnchor`).
   - Un cycle `N` couvre la période `[cycleStartDate, cycleEndDate]` (ex. **du 7 septembre au 7 octobre**).
   - **L’échéance est créée automatiquement `N` jours avant la fin du cycle (`generatedDate = cycleEndDate - preBillingLeadDays`, soit le 2 octobre pour le réglage par défaut J-5)**, déclenchant immédiatement un **Signal J-N** permettant d’avertir les parents avant la date d’exigibilité.
   - Aucune échéance n’est générée le jour du début des cours ni avant `cycleEndDate - preBillingLeadDays <= dateDuJourAbidjan`.
   - Exemple vérifié (défaut `J-5`) : début le `07/09` → 1re échéance créée le `02/10` (cycle `07/09 → 07/10`), 2e échéance créée le `02/11` (cycle `07/10 → 07/11`), 3e échéance créée le `02/12` (cycle `07/11 → 07/12`, signal actif du `02/12` au `06/12`).
2. **Retards et Suspensions :**
   - Bascule automatique à `00h00 Africa/Abidjan` :
     - `En retard` si `dateDuJour >= generatedDate + lateDays` (`J+5` après création par défaut, soit exactement le jour de `cycleEndDate`, ex. le `07/12`) ;
     - `Suspension déclenchée` si `dateDuJour >= generatedDate + suspensionDays` (`J+15` après création par défaut).
   - **Un paiement partiel ne remet jamais les compteurs à zéro.**
   - **Règle multi-dettes :** si un élève a plusieurs échéances justifiant la suspension, la suspension reste active tant que **toutes** les échéances déclenchantes ne sont pas intégralement soldées.
3. **Tarifs évolutifs :**
   - Résolution via `resolveRateForDate(level, cycleStartDate, tuitionRates, rateHistory)` ; les cycles passés conservent définitivement le tarif applicable à leur date d’origine.
4. **Réconciliation automatique :**
   - Pour le propriétaire principal, toute échéance non payée (`amountPaid = 0`) et sans allocation de paiement dont la date de déclenchement `cycleEndDate - preBillingLeadDays > dateDuJour` (prématurée), dont `generatedDate !== cycleEndDate - preBillingLeadDays` ou désalignée est automatiquement nettoyée et régénérée à la date exacte, sans jamais altérer les échéances déjà réglées.

---

## 5. Architecture Technique & Modèle de Données

### 5.1 Pile logicielle
- **Frontend :** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, `vite-plugin-pwa` (Workbox).
- **Backend / Edge API :**
  - Développement & Node.js : Express (`server.ts`, port `3000`) + vérification JWT Firebase Admin (`verifyIdToken`) + jetons HMAC de session d’appareil.
  - Production Cloudflare Pages : `functions/api/[[route]].ts` + stockage persistant **Cloudflare KV** (`DEVICE_REGISTRY_KV`) + en-têtes de sécurité (`public/_headers`).
- **Base de données & Authentification :** Firebase Authentication (Google) + Cloud Firestore (`tenantId = "cap_savoir"`).
- **Moteur métier pur & testable :** `src/engine/` (`abidjanDate.ts`, `billingEngine.ts`, `financeEngine.ts`, `groupEngine.ts`), couvert par une suite automatisée `tsx --test tests/engine.test.ts`.

### 5.2 Collections Firestore (25 collections & singletons)
- **Configuration & Sécurité :** `settings/center`, `settings/security`, `authorizedUsers`, `devices`, `tuitionRates`, `rateHistory`.
- **Pédagogie :** `students`, `groups`, `groupScheduleHistory`, `groupAssignments`, `sessions`, `attendances`, `attendanceCorrections`.
- **Finances :** `invoices`, `payments`, `paymentAllocations`, `studentCredits`, `refunds`, `expenses`, `otherRevenues`, `financialAdjustments`, `cashClosings`.
- **Suivi Parents, Commercial & Gouvernance :** `parentReminders` (immuable), `prospects`, `prospectFollowUps`, `auditLogs`, `backupRecords`.

### 5.3 Sécurité Firestore (`firestore.rules`) & Index (`firestore.indexes.json`)
- Refus global par défaut (`allow read, write: if false`).
- Vérification systématique : compte Google vérifié et actif (`isAuthorizedAccount`), seuil temporel anti-contournement (`meetsMinAuthTime`), appareil actif appartenant à l’utilisateur (`isActiveDevice`), validation typée de tous les champs et bornes numériques (`firebase-blueprint.json`), immuabilité des journaux d’audit et des paiements hors champs autorisés.
- Toutes les requêtes client utilisent des filtres simples sur `tenantId == 'cap_savoir'` afin de rester opérationnelles sans dépendance fragile aux index composites.

---

## 6. Hors-Ligne, Synchronisation et Déploiement

- **Stockage local chiffré (`src/lib/offlineStore.ts` & `localCrypto.ts`) :**
  - Persistance locale de la file d’attente des opérations (`offline_ops`) et du cache applicatif.
  - Replay automatique ordonné au retour de la connexion (`online`), avec modale de résolution en cas de conflit serveur (`SyncConflictModal`).
- **Déploiement :**
  - Build statique optimisé (`npm run build` → `dist/`) compatible Cloudflare Pages (`wrangler.toml`) et serveur Node (`npm start` → `server.ts`).
  - Déploiement indépendant des règles Firestore (`firestore.rules`) via Firebase.
