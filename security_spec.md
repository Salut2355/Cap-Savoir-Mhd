# Spécification de sécurité Firestore — CAP SAVOIR MANAGER (Phase 0 TDD)

## 1. Invariants de sécurité et intégrité
1. **Zéro accès anonyme ou non autorisé** : Aucun utilisateur non authentifié par Google (`email_verified == true`) ni aucun compte hors liste blanche (`mb853724@gmail.com` ou `authorizedUsers/{email}.status == 'active'`) ne peut lire ou écrire aucune donnée.
2. **Barrière anti-contournement par seuil `minAuthTimeSeconds`** : Lorsque `settings/security` existe, toute lecture unitaire (`get`) et toute écriture exigent `request.auth.token.auth_time >= get(.../settings/security).data.minAuthTimeSeconds`. Une coupure d'urgence après vol invalide immédiatement côté serveur les anciens jetons Google, même en appel direct hors Express.
3. **Contrôle d'appareil sur les écritures** : Toute création ou modification métier exige un `deviceId` valide enregistré dans `devices/{deviceId}` avec `status == 'active'` (sauf l'auto-enregistrement initial de `devices/{deviceId}` par l'utilisateur autorisé). Un appareil marqué `revoked` ne peut plus écrire en base.
4. **Immuabilité financière et journalisation** : `payments`, `paymentAllocations`, `refunds`, `cashClosings`, `financialAdjustments`, `operations`, `rateHistory`, `groupScheduleHistory`, `attendanceCorrections`, `prospectFollowUps` et `auditLogs` ne peuvent jamais être supprimés (`allow delete: if false`). Les paiements validés ne peuvent voir que `printCount` incrémenté (réimpression `DUPLICATA`) ou être annulés via une écriture corrective tracée (`status: 'annule'`, `correctionRefId`).
5. **Intégrité temporelle stricte** : Tous les champs `createdAt` sur `create` et `updatedAt` sur `update` exigent `request.time`.

## 2. Les 12 charges adverses (« Dirty Dozen ») devant échouer avec `PERMISSION_DENIED`
1. **Compte Google non autorisé** (`autre@gmail.com`, `email_verified: true`) tentant `get` ou `list` sur `/students`.
2. **Usurpation d'email non vérifié** (`mb853724@gmail.com`, `email_verified: false`) tentant de lire `/payments` ou `/settings/center`.
3. **Auto-élévation de privilège** : utilisateur `staff` tentant d'écrire `/authorizedUsers/attacker@gmail.com` ou de modifier son `role` vers `'owner'`.
4. **Bypass par ancien jeton après révocation globale** : utilisateur avec `auth_time < minAuthTimeSeconds` tentant une lecture directe ou écriture directe sur `/invoices`.
5. **Écriture directe depuis un appareil révoqué** : écriture sur `/payments` portant un `deviceId` dont `devices/{deviceId}.status == 'revoked'`.
6. **Rejeu d'opération idempotente** : `create` sur `/operations/{existingOpId}` alors que le document existe déjà (doit échouer pour bloquer tout double paiement).
7. **Suppression directe d'un paiement validé** : `delete` sur `/payments/{paymentId}` ou `/cashClosings/{closingId}`.
8. **Altération silencieuse de montant sur paiement** : `update` sur `/payments/{paymentId}` modifiant `amountCashReceived` ou `method`.
9. **Modification silencieuse d'une clôture de caisse** : `update` sur `/cashClosings/{closingId}` changeant `countedCashBalance` ou `variance`.
10. **Champ fantôme (« Shadow Update »)** : `create` ou `update` sur `/students/{id}` contenant un champ non déclaré `isAdminOverride: true`.
11. **Empoisonnement d'identifiant ou chaîne géante** : `create` sur `/students/../../../etc` ou chaîne `notes` de 10 000 caractères dépassant `maxLength`.
12. **Horodatage falsifié côté client** : `create` sur `/payments/{id}` avec `createdAt` antidaté au lieu de `request.time`.
