# Security Summary

**Reviewed Files**: 42
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Privileged Enrollment Escalation & Lockout | `server.ts`, `functions/api/[[route]].ts` | 316 (`server.ts`), 567 (`functions/api/[[route]].ts`) | Any authenticated collaborator could submit `minAuthTimeSeconds` or `revokedDeviceIds` during device enrollment to trigger a center-wide session cutoff or revoke the owner's devices. | High | Fixed | Extracted a shared policy validator (`src/lib/devicePolicy.ts`) that rejects privileged policy fields from non-owner accounts with `403`, enforces upper time bounds (`<= now + 120s`), and validates revocation list size and format (`400`). |
| Device Identifier Hijacking & Identity Binding | `server.ts`, `functions/api/[[route]].ts` | 251, 316 (`server.ts`), 490, 567 (`functions/api/[[route]].ts`) | An active account could re-enroll an existing `deviceId` owned by another user or use a device session token mismatched against the authenticated user email/UID. | High | Fixed | Enforced UID and email ownership checks against existing device records (`403 DEVICE_OWNERSHIP_CONFLICT`) and verified both `uid` and normalized `email` consistency on every protected device session check. |
| Cross-User Device Metadata Modification | `firestore.rules` | 301 | Any active staff member could send a narrow heartbeat update (`lastSeenAt`, `label`) targeting another user's `devices/{deviceId}` document. | Medium | Fixed | Restricted non-owner `devices/{deviceId}` updates to documents where `existing().ownerUid == request.auth.uid`. |
| Stale Edge Account & Policy State Across Restarts | `server.ts`, `functions/api/[[route]].ts` | 107, 141 (`server.ts`), 343, 377 (`functions/api/[[route]].ts`) | Express and Cloudflare Workers relied solely on in-memory or KV whitelists for collaborators/co-owners and security cutoffs, causing 403 denials or stale cutoff thresholds after cold starts. | Medium | Fixed | Added short-TTL live Firestore REST verification for `authorizedUsers/{email}` (including `owner` role parity) and `settings/security.minAuthTimeSeconds` using authenticated Bearer tokens and strict project/database endpoints. |
| Silent Asynchronous Action Failures & Missing Response Headers | `src/context/CapSavoirContext.tsx`, `src/views/*.tsx`, `public/_headers` | — | Non-owner clients triggered unneeded `sync-whitelist` requests, malformed JSON bodies could return Express HTML traces, and several UI mutations lacked visible `try/catch` error banners. | Low | Fixed | Gated owner-only sync payloads and calls on `userRole === 'owner'`, added safe JSON parse error handling (`400`), added `X-Content-Type-Options: nosniff` / `Referrer-Policy` / `Cache-Control: no-store` headers, and surfaced UI errors in all views. |
| Owner Deletion Allowed on Immutable Financial & Audit Ledgers | `firestore.rules`, `src/context/CapSavoirContext.tsx` | 348–1603 (`firestore.rules`), 8027, 8225 (`CapSavoirContext.tsx`) | The principal owner rule still permitted deleting immutable financial, history, and audit collections, and client cleanup helpers (`purgeAllOwnerWrittenData`, `deleteTestStudentCascade`) attempted to delete them. | High | Fixed | Set `allow delete: if false;` on all 15 immutable collections (`operations`, `rateHistory`, `groupScheduleHistory`, `attendanceCorrections`, `payments`, `paymentAllocations`, `refunds`, `expenses`, `otherRevenues`, `financialAdjustments`, `cashClosings`, `prospectFollowUps`, `auditLogs`, `paymentPromiseHistory`, `studentDiscountHistory`). Excluded them from `purgeAllOwnerWrittenData` and blocked `deleteTestStudentCascade` when any invoice, financial, or history record exists. |
| Cash Closing Arithmetic, Identity & Double-Closing Gaps | `firestore.rules`, `src/engine/financeEngine.ts`, `src/context/CapSavoirContext.tsx` | 1249–1315 (`firestore.rules`), 1009 (`financeEngine.ts`), 5845 (`CapSavoirContext.tsx`) | `cashClosings` did not validate `closedBy == authEmailLower()`, ISO date format, finite numbers, `theoreticalCashBalance == opening + inflows - outflows`, `variance == counted - theoretical`, non-blank variance justification, or deterministic period IDs for `tresorerie_globale`. | High | Fixed | Added `isValidCashClosingBase`, `isValidCashClosingScopeAndId`, and `closedBy == authEmailLower()` in `firestore.rules` with `allow update: if false; allow delete: if false;`. Enforced deterministic `tres_${periodKey}` IDs (keeping `clot_*` for `caisse_especes`) and atomic `runTransaction` duplicate guards in `createCashClosing`. |
| Unchecked Retroactive Mutations After Treasury Period Closing | `firestore.rules`, `src/context/CapSavoirContext.tsx`, `src/engine/consistencyEngine.ts`, `src/views/FinancesView.tsx` | 79–85, 1053–1246 (`firestore.rules`), 4166–5493 (`CapSavoirContext.tsx`) | Creating, backdating, or cancelling payments, refunds, expenses, or other revenues inside an already-closed 20→20 `tresorerie_globale` period was not blocked, letting live totals silently diverge from frozen closings. | High | Fixed | Added `isTreasuryPeriodClosed(dateStr)` guards in `firestore.rules` and transactional client checks (including offline queue replay throwing `CONFLICT:...`). Blocked non-owner cancellations/adjustments in closed periods, required owner explicit confirmation + `>= 10` char justification + `[POST-CLÔTURE ref]` prefix + `POST_CLOSING_ADJUSTMENT` log, kept duplicata printing allowed, and added read-only `closing_div:` divergence detection in `consistencyEngine`. |
| Missing Actor Binding & Refund State Guard | `firestore.rules` | 1053–1246 (`firestore.rules`) | `payments` update allowed incrementing `refundedAmount` without checking `existing().status == 'valide'`, and financial creation rules did not enforce `createdBy` / `authorEmail == authEmailLower()`. | Medium | Fixed | Added `existing().status == 'valide'` on payment refund updates, `refundedAmount == 0` on payment creation, and `createdBy == authEmailLower()` / `authorEmail == authEmailLower()` with trimmed reason length and `rectification_cloture` owner restriction. |
| Outdated Firestore Rules Test Suite & Script Coupling | `tests/firestore.rules.test.ts`, `firebase.json`, `package.json`, `README.md` | — | `paymentPromises` tests lacked required `updatedBy`, the treasury closing test used a random `clot_tres_1` ID, `firebase.json` was missing, and `README.md` referenced a different emulator project ID (`demo-cap-savoir` vs `demo-capsavoir`). | Low | Fixed | Fixed `updatedBy` fields, aligned deterministic `tres_2026-09-01__2026-09-20` ID, added tests for immutability, revoked users/devices, role escalation, cash closing falsification, and post-closing guards, added root `firebase.json`, and separated `test:unit`, `test:rules`, and `test:all` scripts. |
| Intra-Day Timeline Misordering | `src/engine/timelineEngine.ts` | 45, 176, 240 | Space-separated `"YYYY-MM-DD HH:MM:SS GMT"` timestamps sorted before ISO `"YYYY-MM-DDTHH:MM:SS"` entries on the same day because `' '` < `'T'`. | Low | Fixed | Added `normalizeTimelineSortKey` to strip trailing ` GMT` and normalize the date/time separator to `'T'`, covered by unit test #51. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Token & Role Enforcement | `server.ts`, `functions/api/[[route]].ts` | Every protected API route verifies the Firebase RS256 ID token, `email_verified === true`, live account authorization in Firestore, and `auth_time >= minAuthTimeSeconds`. |
| Signed Device Sessions | `server.ts`, `functions/api/[[route]].ts` | Device session tokens are HMAC-SHA256 signed with `DEVICE_SESSION_SECRET`, bound to UID/email/epoch, and checked against KV or in-memory revocation state. |
| Immutable Financial Ledger & Post-Closing Integrity | `firestore.rules`, `src/context/CapSavoirContext.tsx` | 15 financial/audit/history collections enforce `allow delete: if false;` (`settings/security` also blocks deletes). Static rules lint (`npx eslint firestore.rules`) passes cleanly; rules are **not yet deployed** pending emulator verification (`npm run test:rules` requires Java >= 21, unavailable in this environment). |
| Local Vault & Backup Integrity | `src/lib/localCrypto.ts`, `src/lib/backupEnvelope.ts` | Offline IndexedDB records use per-device AES-GCM encryption via PBKDF2-SHA256 (`100,000` iterations) and backups use SHA-256 tamper verification while stripping server secret fields. |
| Dependency Audit (`bun audit`) | `package.json`, `bun.lock` | 8 transitive advisories reported (3 high, 4 moderate, 1 low): `@grpc/grpc-js` (1 high, 1 low) and `websocket-driver` (2 high) via `firebase` / `firebase-admin`; `glob` (2 moderate) and `minimatch` (2 moderate) via `vite-plugin-pwa`, `eslint`, and `@firebase/eslint-plugin-security-rules`. |

## PoC Verification

### Owner Deletion Attempt on Immutable Ledgers
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Immutability Guard |
| Impact | High |
| Affected File | `firestore.rules:348-1603`, `src/context/CapSavoirContext.tsx:8027,8225` |
| Test Scenario | Principal owner calls `deleteDoc` on `payments/{id}`, `cashClosings/{id}`, `auditLogs/{id}`, `refunds/{id}`, `financialAdjustments/{id}`, or `operations/{id}`, or triggers `purgeAllOwnerWrittenData` / `deleteTestStudentCascade`. |

#### How It Was Fixed
Replaced owner-delete permissions with `allow delete: if false;` across all 15 immutable collections in `firestore.rules` and excluded those collections from both client cleanup functions.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Direct `deleteDoc` reaches `firestore.rules` for any of the 15 immutable collections | Evaluates `allow delete: if false;` |
| 2 | `purgeAllOwnerWrittenData` runs (`src/context/CapSavoirContext.tsx:8027`) | Skips immutable collections and protects linked students/invoices/seats/groups, returning `{ deletedCount, preservedImmutableCount }` |
| 3 | `deleteTestStudentCascade` runs (`src/context/CapSavoirContext.tsx:8225`) | Refuses deletion if any invoice, payment, or immutable history record references the student |

---

### Falsified Cash Closing & Duplicate Treasury Closing
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Server-Side Arithmetic & Uniqueness Validation |
| Impact | High |
| Affected File | `firestore.rules:1249-1315`, `src/context/CapSavoirContext.tsx:5845` |
| Test Scenario | Client submits a `cashClosings` document with wrong `theoreticalCashBalance`, wrong `variance`, whitespace-only `varianceJustification`, spoofed `closedBy`, non-ISO `closingDate`, or a second `tresorerie_globale` closing for `2026-09-01__2026-09-20`. |

#### How It Was Fixed
Enforced `isValidCashClosingBase`, `isValidCashClosingScopeAndId`, and `closedBy == authEmailLower()` in `firestore.rules`, plus deterministic `tres_${periodKey}` IDs and `runTransaction` duplicate detection in `createCashClosing`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client creates a `tresorerie_globale` closing with an arbitrary ID or mismatched arithmetic | `isValidCashClosingScopeAndId` / `isValidCashClosingBase` rejects the write in `firestore.rules` |
| 2 | Client submits a second closing for the same 20→20 period | Deterministic ID `tres_2026-09-01__2026-09-20` already exists; both `runTransaction` check and `allow update: if false;` reject the overwrite |
| 3 | Verification note | Covered in `tests/firestore.rules.test.ts` (requires Java >= 21 to run emulator locally) |

---

### Retroactive Entry Inside a Closed Treasury Period
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Post-Closing Period Guard |
| Impact | High |
| Affected File | `firestore.rules:79-85,1053-1246`, `src/context/CapSavoirContext.tsx:4166-5493` |
| Test Scenario | User records or replays a payment, expense, revenue, or refund dated inside an already-closed `2026-09-01__2026-09-20` period, or a staff member attempts to cancel a payment from that closed period. |

#### How It Was Fixed
Added `isTreasuryPeriodClosed(dateStr)` lookups against `cashClosings/tres_${periodKey}` in `firestore.rules` and mirrored transactional checks in `CapSavoirContext.tsx` (throwing `CONFLICT:...` during offline replay).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Transaction computes period key `2026-09-01__2026-09-20` and calls `tx.get(cashClosings/tres_2026-09-01__2026-09-20)` | Detects existing closed document and aborts client write before mutation |
| 2 | Direct Firestore write bypasses the client | `firestore.rules` evaluates `!isTreasuryPeriodClosed(incoming().paymentDate)` (or `expenseDate`/`revenueDate`/`refundDate`) and rejects |
| 3 | Staff attempts payment cancellation in closed period | `(!isTreasuryPeriodClosed(existing().paymentDate) || isOwnerRole())` denies non-owner cancellation while keeping duplicata `printCount` updates allowed |

---

### Privileged Enrollment Escalation & Device Ownership Binding
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role Check & Broken Device Ownership Binding |
| Impact | High |
| Affected File | `server.ts:316`, `functions/api/[[route]].ts:567`, `firestore.rules:301` |
| Test Scenario | `staff` sends `POST /api/auth/device/enroll` with `minAuthTimeSeconds`, `revokedDeviceIds`, or the owner's `deviceId`. |

#### How It Was Fixed
Enforced `validateDeviceEnrollRequest` in `src/lib/devicePolicy.ts` on both Express and Cloudflare Pages Functions, plus `existing().ownerUid == request.auth.uid` on non-owner `devices` updates in `firestore.rules`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives with valid `staff` Bearer token | Token verified; `isOwner = false` |
| 2 | `validateDeviceEnrollRequest` detects privileged fields or conflicting `existingDevice.uid` | Returns `403` (`PRIVILEGED_POLICY_FORBIDDEN` or `DEVICE_OWNERSHIP_CONFLICT`) without mutating state |
| 3 | Direct Firestore heartbeat targeting another user's device | `firestore.rules` denies update via `existing().ownerUid == request.auth.uid` |
