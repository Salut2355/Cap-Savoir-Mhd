# Security Summary

**Reviewed Files**: 34
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Privileged Enrollment Escalation & Lockout | `server.ts`, `functions/api/[[route]].ts` | 316 (`server.ts`), 567 (`functions/api/[[route]].ts`) | Any authenticated collaborator could submit `minAuthTimeSeconds` or `revokedDeviceIds` during device enrollment to trigger a center-wide session cutoff or revoke the owner's devices. | High | Fixed | Extracted a shared policy validator (`src/lib/devicePolicy.ts`) that rejects privileged policy fields from non-owner accounts with `403`, enforces upper time bounds (`<= now + 120s`), and validates revocation list size and format (`400`). |
| Device Identifier Hijacking & Identity Binding | `server.ts`, `functions/api/[[route]].ts` | 251, 316 (`server.ts`), 490, 567 (`functions/api/[[route]].ts`) | An active account could re-enroll an existing `deviceId` owned by another user or use a device session token mismatched against the authenticated user email/UID. | High | Fixed | Enforced UID and email ownership checks against existing device records (`403 DEVICE_OWNERSHIP_CONFLICT`) and verified both `uid` and normalized `email` consistency on every protected device session check. |
| Cross-User Device Metadata Modification | `firestore.rules` | 245 | Any active staff member could send a narrow heartbeat update (`lastSeenAt`, `label`) targeting another user's `devices/{deviceId}` document. | Medium | Fixed | Restricted non-owner `devices/{deviceId}` updates to documents where `existing().ownerUid == request.auth.uid`, and deployed the updated rules. |
| Stale Edge Account & Policy State Across Restarts | `server.ts`, `functions/api/[[route]].ts` | 107, 141 (`server.ts`), 343, 377 (`functions/api/[[route]].ts`) | Express and Cloudflare Workers relied solely on in-memory or KV whitelists for collaborators/co-owners and security cutoffs, causing 403 denials or stale cutoff thresholds after cold starts. | Medium | Fixed | Added short-TTL live Firestore REST verification for `authorizedUsers/{email}` (including `owner` role parity) and `settings/security.minAuthTimeSeconds` using authenticated Bearer tokens and strict project/database endpoints. |
| Silent Asynchronous Action Failures & Missing Response Headers | `src/context/CapSavoirContext.tsx`, `src/views/*.tsx`, `public/_headers` | 650, 1195 (`CapSavoirContext.tsx`) | Non-owner clients triggered unneeded `sync-whitelist` requests, malformed JSON bodies could return Express HTML traces, and several UI mutations lacked visible `try/catch` error banners. | Low | Fixed | Gated owner-only sync payloads and calls on `userRole === 'owner'`, added safe JSON parse error handling (`400`), added `X-Content-Type-Options: nosniff` / `Referrer-Policy` / `Cache-Control: no-store` headers, and surfaced UI errors in all views. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Firebase Token & Role Enforcement | `server.ts`, `functions/api/[[route]].ts` | Every protected API route verifies the Firebase RS256 ID token, `email_verified === true`, live account authorization in Firestore, and `auth_time >= minAuthTimeSeconds`. |
| Signed Device Sessions | `server.ts`, `functions/api/[[route]].ts` | Device session tokens are HMAC-SHA256 signed with `DEVICE_SESSION_SECRET` (`crypto.timingSafeEqual` / Web Crypto `subtle.verify`), bound to UID/email/epoch, and checked against KV or in-memory revocation state. |
| Firestore Access & Schema Validation | `firestore.rules` | Every tenant collection enforces `isAuthorizedAccount()`, `meetsMinAuthTime()`, active non-revoked `deviceId`, `hasOnly` field whitelisting, and immutable financial ledger blocks (`payments`, `refunds`, `expenses`, `operations`). |
| Local Vault & Backup Integrity | `src/lib/localCrypto.ts`, `src/lib/backupEnvelope.ts` | Offline IndexedDB records use per-device AES-GCM encryption via PBKDF2-SHA256 (`100,000` iterations) and backups use SHA-256 tamper verification while stripping server secret fields. |
| Dependency Hygiene (`bun audit`) | `package.json`, `bun.lock` | Checked all dependencies with `bun audit`; 4 transitive advisories (`@grpc/grpc-js` inside Firebase SDKs and build-time `glob`/`minimatch` inside ESLint/PWA plugins) are not reachable from untrusted runtime input, and `firebase` / `firebase-admin` are on latest patched releases. |

## PoC Verification

### Privileged Enrollment Escalation & Center-Wide Lockout
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role Check & Unbounded Security Policy Sync |
| Impact | High |
| Affected File | `server.ts:316`, `functions/api/[[route]].ts:567` |
| Test Scenario | `POST /api/auth/device/enroll` from a signed-in `staff` user containing `{"deviceId":"dev_staff_01","minAuthTimeSeconds":1800000000,"revokedDeviceIds":["dev_owner_01"]}` |

#### How It Was Fixed
Added `validateDeviceEnrollRequest` in `src/lib/devicePolicy.ts` and enforced it on both the Express server and Cloudflare Pages Functions before updating `minAuthTimeSeconds` or device revocation state.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives at `/api/auth/device/enroll` in `server.ts:302` or `functions/api/[[route]].ts:550` with a valid `staff` Bearer token | Token verified; `userRole` resolved as `'staff'` (`isOwner = false`) |
| 2 | Handler invokes `validateDeviceEnrollRequest` in `src/lib/devicePolicy.ts:57` | Detects `hasPrivilegedMinAuth` / `hasPrivilegedRevokeList` with `!input.isOwner` at line 101 |
| 3 | Validator returns `{ ok: false, status: 403, code: 'PRIVILEGED_POLICY_FORBIDDEN' }` without mutating server/KV state | **Handled Safely (`403 Forbidden`)** |

---

### Device Identifier Hijacking & Cross-User Device Metadata Modification
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Device Ownership Binding |
| Impact | High |
| Affected File | `server.ts:251`, `functions/api/[[route]].ts:490`, `firestore.rules:245` |
| Test Scenario | Staff account sends `POST /api/auth/device/enroll` with the owner's active `deviceId` (`dev_owner_01`) or sends a Firestore update on `devices/dev_owner_01` updating `label` |

#### How It Was Fixed
Bound each enrolled `deviceId` to the creating `uid` and normalized `email` inside `validateDeviceEnrollRequest` and session verification, and added `existing().ownerUid == request.auth.uid` to non-owner device updates in `firestore.rules`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Staff user calls `/api/auth/device/enroll` with `deviceId: "dev_owner_01"` | Handler loads `existingDevice` belonging to `uid_owner_99` |
| 2 | `validateDeviceEnrollRequest` checks `existingDevice.uid !== input.actorUid` at `src/lib/devicePolicy.ts:76` | Returns `{ ok: false, status: 403, code: 'DEVICE_OWNERSHIP_CONFLICT' }` |
| 3 | Staff user attempts direct Firestore heartbeat update on `devices/dev_owner_01` | `firestore.rules:245` fails `existing().ownerUid == request.auth.uid` -> **Handled Safely (`PERMISSION_DENIED`)** |

---

### Malformed JSON & Unauthenticated Protected API Access
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Input Parsing Guard & Unauthenticated Route Access |
| Impact | Medium |
| Affected File | `server.ts:509`, `functions/api/[[route]].ts:415` |
| Test Scenario | `POST /api/auth/device/enroll` with malformed JSON payload (`"{bad-json"`) and `POST /api/operations/authorize` without Authorization header |

#### How It Was Fixed
Added explicit JSON syntax error handling returning structured `400` JSON responses in both Express (`server.ts:509`) and Cloudflare Pages (`parseJsonBody` at `functions/api/[[route]].ts:415`), alongside strict `Authorization: Bearer` checks.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malformed JSON arrives at Express middleware (`server.ts:289`) or Cloudflare `parseJsonBody` (`functions/api/[[route]].ts:431`) | Parser catches `SyntaxError` and responds with `400 { error: 'Corps de requête JSON invalide.' }` |
| 2 | Unauthenticated `POST /api/operations/authorize` reaches `requireFirebaseAuth` (`server.ts:180`) / `authenticateRequest` (`functions/api/[[route]].ts:452`) | Missing `Bearer` prefix triggers immediate `401` JSON response with `Cache-Control: no-store` |
| 3 | Final check | **Handled Safely (`400` / `401` JSON)** |
