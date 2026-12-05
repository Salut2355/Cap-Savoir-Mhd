import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';

const TENANT_ID = 'cap_savoir';
const OWNER_UID = 'uid_owner';
const OWNER_EMAIL = 'mb853724@gmail.com';
const OWNER_DEVICE = 'dev_owner_1';

const STAFF_UID = 'uid_staff';
const STAFF_EMAIL = 'secretaire@capsavoir.ci';
const STAFF_DEVICE = 'dev_staff_1';

let testEnv: RulesTestEnvironment;

function ownerCtx() {
  return testEnv.authenticatedContext(OWNER_UID, {
    email: OWNER_EMAIL,
    email_verified: true,
    auth_time: 1_800_000_000,
  });
}

function staffCtx() {
  return testEnv.authenticatedContext(STAFF_UID, {
    email: STAFF_EMAIL,
    email_verified: true,
    auth_time: 1_800_000_000,
  });
}

before(async () => {
  const rules = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-capsavoir',
    firestore: {
      rules,
    },
  });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();

    await setDoc(doc(adminDb, 'authorizedUsers', OWNER_EMAIL), {
      tenantId: TENANT_ID,
      email: OWNER_EMAIL,
      displayName: 'Direction Cap Savoir',
      role: 'owner',
      status: 'active',
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    });

    await setDoc(doc(adminDb, 'authorizedUsers', STAFF_EMAIL), {
      tenantId: TENANT_ID,
      email: STAFF_EMAIL,
      displayName: 'Secrétariat',
      role: 'staff',
      status: 'active',
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    });

    await setDoc(doc(adminDb, 'devices', OWNER_DEVICE), {
      tenantId: TENANT_ID,
      deviceId: OWNER_DEVICE,
      label: 'Poste Direction',
      ownerUid: OWNER_UID,
      ownerEmail: OWNER_EMAIL,
      status: 'active',
      sessionEpoch: 1,
      lastSeenAt: '2026-12-04T09:00:00Z',
      createdAt: ts,
      updatedAt: ts,
    });

    await setDoc(doc(adminDb, 'devices', STAFF_DEVICE), {
      tenantId: TENANT_ID,
      deviceId: STAFF_DEVICE,
      label: 'Poste Secrétariat',
      ownerUid: STAFF_UID,
      ownerEmail: STAFF_EMAIL,
      status: 'active',
      sessionEpoch: 1,
      lastSeenAt: '2026-12-04T09:00:00Z',
      createdAt: ts,
      updatedAt: ts,
    });

    // Groupe de test initialisé à 19/20
    await setDoc(doc(adminDb, 'groups', 'group_G1'), {
      tenantId: TENANT_ID,
      code: 'G1',
      name: 'Groupe G1',
      levels: ['CP1', 'CP2', 'CE1'],
      capacity: 20,
      activeStudentCount: 19,
      activeDays: [3, 6, 0],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-10-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });

    // Document historique sans champ activeStudentCount
    await setDoc(doc(adminDb, 'groups', 'group_legacy'), {
      tenantId: TENANT_ID,
      code: 'GLEG',
      name: 'Groupe Historique',
      levels: ['6e', '5e'],
      capacity: 20,
      activeDays: [1, 3, 5],
      startTime: '19:00',
      endTime: '21:00',
      effectiveFromDate: '2026-09-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });

    // Affectation historique sans champs de dérogation
    await setDoc(doc(adminDb, 'groupAssignments', 'assign_legacy_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_legacy_1',
      groupId: 'group_legacy',
      groupCode: 'GLEG',
      startDate: '2026-09-05',
      reason: 'Affectation initiale',
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });

    // Prospect actif à tester sur transition abandon
    await setDoc(doc(adminDb, 'prospects', 'pros_active_1'), {
      tenantId: TENANT_ID,
      firstName: 'Aya',
      lastName: 'Kouamé',
      phone: '0701020304',
      targetLevel: 'CP1',
      acquisitionChannel: 'Bouche-à-oreille',
      stage: 'contacte',
      deviceId: STAFF_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });

    // Prospect historique déjà en sans_suite sans lossReason
    await setDoc(doc(adminDb, 'prospects', 'pros_legacy_ss'), {
      tenantId: TENANT_ID,
      firstName: 'Yao',
      lastName: 'Brou',
      phone: '0501020304',
      targetLevel: 'CE2',
      acquisitionChannel: 'Affiche',
      stage: 'sans_suite',
      notes: 'Archive 2025',
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

test('Firestore Rules — Dérogation owner autorisée avec motif valide et auteur exact', async () => {
  const db = ownerCtx().firestore();
  await assertSucceeds(
    setDoc(doc(db, 'groupAssignments', 'assign_owner_ok'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      reason: 'Inscription avec dérogation',
      levelOverride: true,
      capacityOverride: true,
      studentLevelAtAssignment: '6e',
      overrideReason: 'Placement exceptionnel approuvé par la direction',
      overrideAuthorizedBy: OWNER_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Staff refusé sur dérogation même en usurpant overrideAuthorizedBy', async () => {
  const db = staffCtx().firestore();

  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_staff_spoof_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_2',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      reason: 'Tentative staff',
      capacityOverride: true,
      overrideReason: 'Besoin urgent',
      overrideAuthorizedBy: STAFF_EMAIL,
      changedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_staff_spoof_2'), {
      tenantId: TENANT_ID,
      studentId: 'stu_3',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      reason: 'Tentative usurpation owner',
      levelOverride: true,
      studentLevelAtAssignment: '6e',
      overrideReason: 'Motif usurpé',
      overrideAuthorizedBy: OWNER_EMAIL,
      changedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Motif absent ou invalide refusé pour une dérogation owner', async () => {
  const db = ownerCtx().firestore();

  // Motif absent
  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_owner_no_reason'), {
      tenantId: TENANT_ID,
      studentId: 'stu_4',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      capacityOverride: true,
      overrideAuthorizedBy: OWNER_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Motif uniquement espaces
  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_owner_blank_reason'), {
      tenantId: TENANT_ID,
      studentId: 'stu_5',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      capacityOverride: true,
      overrideReason: '    ',
      overrideAuthorizedBy: OWNER_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Motif trop court (< 3 caractères)
  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_owner_short_reason'), {
      tenantId: TENANT_ID,
      studentId: 'stu_6',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      capacityOverride: true,
      overrideReason: 'ok',
      overrideAuthorizedBy: OWNER_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Falsification de l’auteur de dérogation refusée (même pour owner)', async () => {
  const db = ownerCtx().firestore();

  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_owner_forged_author'), {
      tenantId: TENANT_ID,
      studentId: 'stu_7',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      capacityOverride: true,
      overrideReason: 'Accord direction',
      overrideAuthorizedBy: STAFF_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Injection de overrideAuthorizedBy sans flag de dérogation également refusée
  await assertFails(
    setDoc(doc(db, 'groupAssignments', 'assign_forged_without_flag'), {
      tenantId: TENANT_ID,
      studentId: 'stu_8',
      groupId: 'group_G1',
      groupCode: 'G1',
      startDate: '2026-12-04',
      overrideAuthorizedBy: STAFF_EMAIL,
      changedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Contrôle capacité groupes (20e autorisé staff, 21e et capacité > 20 réservés owner)', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  // 19 -> 20 autorisé pour staff
  await assertSucceeds(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 20,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // 20 -> 21 refusé pour staff
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 21,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Relèvement de capacity à 25 refusé pour staff
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      capacity: 25,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // 20 -> 21 autorisé pour owner (dérogation)
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'groups', 'group_G1'), {
      activeStudentCount: 21,
      deviceId: OWNER_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Décrémentation 21 -> 20 autorisée pour staff lors d'un départ élève
  await assertSucceeds(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 20,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Création groupe capacity=25 refusée pour staff, autorisée pour owner
  await assertFails(
    setDoc(doc(staffDb, 'groups', 'group_staff_big'), {
      tenantId: TENANT_ID,
      code: 'GBIG',
      name: 'Grand Groupe',
      levels: ['CP1'],
      capacity: 25,
      activeStudentCount: 0,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-12-04',
      isArchived: false,
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(ownerDb, 'groups', 'group_owner_big'), {
      tenantId: TENANT_ID,
      code: 'GBIGO',
      name: 'Grand Groupe Direction',
      levels: ['CP1'],
      capacity: 25,
      activeStudentCount: 0,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-12-04',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Compatibilité des documents historiques et contraintes prospects', async () => {
  const staffDb = staffCtx().firestore();

  // Lecture & clôture d'une affectation historique sans champs override
  await assertSucceeds(getDoc(doc(staffDb, 'groupAssignments', 'assign_legacy_1')));
  await assertSucceeds(
    updateDoc(doc(staffDb, 'groupAssignments', 'assign_legacy_1'), {
      endDate: '2026-12-04',
      reason: 'Fin de trimestre',
      changedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Immutabilité des champs de dérogation lors d'un update sur groupAssignments
  await assertFails(
    updateDoc(doc(staffDb, 'groupAssignments', 'assign_legacy_1'), {
      capacityOverride: true,
      overrideReason: 'Injection rétroactive',
      overrideAuthorizedBy: OWNER_EMAIL,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Lecture d'un groupe historique sans activeStudentCount
  await assertSucceeds(getDoc(doc(staffDb, 'groups', 'group_legacy')));

  // Lecture & mise à jour des notes d'un prospect historique sans_suite sans lossReason
  await assertSucceeds(getDoc(doc(staffDb, 'prospects', 'pros_legacy_ss')));
  await assertSucceeds(
    updateDoc(doc(staffDb, 'prospects', 'pros_legacy_ss'), {
      notes: 'Note archivée mise à jour',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Passage d'un prospect actif à sans_suite / abandonne sans motif refusé
  await assertFails(
    updateDoc(doc(staffDb, 'prospects', 'pros_active_1'), {
      stage: 'sans_suite',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(staffDb, 'prospects', 'pros_active_1'), {
      stage: 'abandonne',
      lossReason: '  ',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Passage à abandonne avec motif valide autorisé
  await assertSucceeds(
    updateDoc(doc(staffDb, 'prospects', 'pros_active_1'), {
      stage: 'abandonne',
      lossReason: 'Horaires incompatibles avec l’école',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Acceptation de externalRef sur dépenses et autres recettes', async () => {
  const staffDb = staffCtx().firestore();
  await assertSucceeds(
    setDoc(doc(staffDb, 'expenses', 'exp_test_ref'), {
      tenantId: TENANT_ID,
      reference: 'DEP-2026-001',
      category: 'Fournitures',
      description: 'Marqueurs tableau',
      amount: 5000,
      method: 'especes',
      externalRef: 'FACT-882',
      expenseDate: '2026-12-04',
      status: 'validee',
      operationId: 'op_exp_1',
      deviceId: STAFF_DEVICE,
      createdBy: STAFF_EMAIL,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  await assertSucceeds(
    setDoc(doc(staffDb, 'otherRevenues', 'rev_test_ref'), {
      tenantId: TENANT_ID,
      reference: 'REC-2026-001',
      category: 'Manuels',
      description: 'Cahier exercices',
      amount: 7500,
      method: 'wave',
      externalRef: 'WV-2026-99',
      revenueDate: '2026-12-04',
      status: 'validee',
      operationId: 'op_rev_1',
      deviceId: STAFF_DEVICE,
      createdBy: STAFF_EMAIL,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Synchronisation atomique du compteur groupe à la création/modification élève', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  // Groupe dédié initialisé à 19/20 et groupe archivé
  await setDoc(doc(ownerDb, 'groups', 'group_sync_19'), {
    tenantId: TENANT_ID,
    code: 'GSYNC',
    name: 'Groupe Sync',
    levels: ['CP1', 'CP2'],
    capacity: 20,
    activeStudentCount: 19,
    activeDays: [1, 3],
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-12-01',
    isArchived: false,
    deviceId: OWNER_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(ownerDb, 'groups', 'group_sync_arch'), {
    tenantId: TENANT_ID,
    code: 'GARCH',
    name: 'Groupe Archivé',
    levels: ['CP1'],
    capacity: 20,
    activeStudentCount: 0,
    activeDays: [1],
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-12-01',
    isArchived: true,
    deviceId: OWNER_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const makeStuPayload = (matricule: string, groupId: string, status: string, device: string) => ({
    tenantId: TENANT_ID,
    matricule,
    firstName: 'Koffi',
    lastName: 'Mensah',
    fullNameNormalized: 'koffi mensah',
    level: 'CP1',
    status,
    groupId,
    enrollmentDate: '2026-12-04',
    courseStartDate: '2026-12-04',
    guardianName: 'M. Mensah',
    guardianPhone: '0707070707',
    deviceId: device,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1. Staff sans incrément atomique sur group_sync_19 -> refusé
  await assertFails(
    setDoc(
      doc(staffDb, 'students', 'stu_sync_no_inc'),
      makeStuPayload('CS-2026-101', 'group_sync_19', 'actif', STAFF_DEVICE)
    )
  );

  // 2. Staff sur groupe archivé -> refusé
  await assertFails(
    setDoc(
      doc(staffDb, 'students', 'stu_sync_arch'),
      makeStuPayload('CS-2026-102', 'group_sync_arch', 'actif', STAFF_DEVICE)
    )
  );

  // 3. Staff avec transaction atomique 19 -> 20 -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      const grpSnap = await tx.get(grpRef);
      const cur = grpSnap.data()?.activeStudentCount as number;
      tx.update(grpRef, {
        activeStudentCount: cur + 1,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_sync_20'),
        makeStuPayload('CS-2026-103', 'group_sync_19', 'actif', STAFF_DEVICE)
      );
    })
  );

  // 4. Staff tentant un 21e élève (20 -> 21) -> refusé
  await assertFails(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      tx.update(grpRef, {
        activeStudentCount: 21,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_sync_21_staff'),
        makeStuPayload('CS-2026-104', 'group_sync_19', 'actif', STAFF_DEVICE)
      );
    })
  );

  // 5. Départ/archivage par staff sans décrémenter le compteur -> refusé
  await assertFails(
    updateDoc(doc(staffDb, 'students', 'stu_sync_20'), {
      status: 'archive',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // 6. Départ/archivage par staff avec décrémentation atomique (20 -> 19) -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      tx.update(grpRef, {
        activeStudentCount: 19,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'students', 'stu_sync_20'), {
        status: 'archive',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
    })
  );

  // 7. Première inscription par staff sur groupe historique dépourvu d'activeStudentCount -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_legacy');
      tx.update(grpRef, {
        activeStudentCount: 1,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_legacy_init_1'),
        makeStuPayload('CS-2026-105', 'group_legacy', 'actif', STAFF_DEVICE)
      );
    })
  );
});

test('Firestore Rules — Protection capacité minimale et interdiction de falsification du compteur groupe', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  await setDoc(doc(ownerDb, 'groups', 'group_floor'), {
    tenantId: TENANT_ID,
    code: 'GFLR',
    name: 'Groupe Plancher',
    levels: ['CP1'],
    capacity: 20,
    activeStudentCount: 15,
    activeDays: [1, 3],
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-12-01',
    isArchived: false,
    deviceId: OWNER_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Réduction de capacity sous activeStudentCount (15) refusée même pour owner
  await assertFails(
    updateDoc(doc(ownerDb, 'groups', 'group_floor'), {
      capacity: 14,
      deviceId: OWNER_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Réduction exactement égale à activeStudentCount (15) autorisée
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'groups', 'group_floor'), {
      capacity: 15,
      deviceId: OWNER_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Staff ne peut pas réinitialiser arbitrairement activeStudentCount (15 -> 0)
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_floor'), {
      activeStudentCount: 0,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Staff ne peut pas modifier un autre champ (name) tout en touchant activeStudentCount
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_floor'), {
      name: 'Nom Détourné',
      activeStudentCount: 14,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Pointage bloqué sur séance future ou annulée, planification future autorisée', async () => {
  const staffDb = staffCtx().firestore();
  const todayUtc = new Date().toISOString().slice(0, 10);
  const tomorrowUtc = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  // Planification d'une séance future en statut 'prevue' -> autorisé
  await assertSucceeds(
    setDoc(doc(staffDb, 'sessions', 'sess_future_prevue'), {
      tenantId: TENANT_ID,
      groupId: 'group_G1',
      groupCode: 'G1',
      date: tomorrowUtc,
      startTime: '16:00',
      endTime: '18:00',
      status: 'prevue',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Création d'une séance future marquée 'realisee' -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'sessions', 'sess_future_realisee'), {
      tenantId: TENANT_ID,
      groupId: 'group_G1',
      groupCode: 'G1',
      date: tomorrowUtc,
      startTime: '16:00',
      endTime: '18:00',
      status: 'realisee',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Pointage sur séance future -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'attendances', 'att_future_blocked'), {
      tenantId: TENANT_ID,
      sessionId: 'sess_future_prevue',
      groupId: 'group_G1',
      studentId: 'stu_1',
      date: tomorrowUtc,
      status: 'present',
      version: 1,
      operationId: 'op_att_future',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Séance du jour annulée -> pointage staff refusé
  await assertSucceeds(
    setDoc(doc(staffDb, 'sessions', 'sess_today_cancelled'), {
      tenantId: TENANT_ID,
      groupId: 'group_G1',
      groupCode: 'G1',
      date: todayUtc,
      startTime: '16:00',
      endTime: '18:00',
      status: 'annulee',
      reason: 'Fermeture exceptionnelle',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    setDoc(doc(staffDb, 'attendances', 'att_cancelled_blocked'), {
      tenantId: TENANT_ID,
      sessionId: 'sess_today_cancelled',
      groupId: 'group_G1',
      studentId: 'stu_1',
      date: todayUtc,
      status: 'present',
      version: 1,
      operationId: 'op_att_cancelled',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Séance du jour active + pointage transactionnel atomique -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      tx.set(doc(staffDb, 'sessions', 'sess_today_ok'), {
        tenantId: TENANT_ID,
        groupId: 'group_G1',
        groupCode: 'G1',
        date: todayUtc,
        startTime: '16:00',
        endTime: '18:00',
        status: 'realisee',
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'attendances', 'att_today_ok'), {
        tenantId: TENANT_ID,
        sessionId: 'sess_today_ok',
        groupId: 'group_G1',
        studentId: 'stu_1',
        date: todayUtc,
        status: 'present',
        version: 1,
        operationId: 'op_att_ok',
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    })
  );
});

test('Firestore Rules — Conversion prospect atomique (groupe + élève + affectation + prospect + audit)', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  await setDoc(doc(ownerDb, 'groups', 'group_conv'), {
    tenantId: TENANT_ID,
    code: 'GCONV',
    name: 'Groupe Conversion',
    levels: ['CP1'],
    capacity: 20,
    activeStudentCount: 2,
    activeDays: [1, 3],
    startTime: '16:00',
    endTime: '18:00',
    effectiveFromDate: '2026-12-01',
    isArchived: false,
    deviceId: OWNER_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(staffDb, 'prospects', 'pros_conv_1'), {
    tenantId: TENANT_ID,
    firstName: 'Salimata',
    lastName: 'Touré',
    phone: '0709080706',
    targetLevel: 'CP1',
    acquisitionChannel: 'WhatsApp',
    stage: 'essai',
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Marquage converti vers un élève inexistant -> refusé
  await assertFails(
    updateDoc(doc(staffDb, 'prospects', 'pros_conv_1'), {
      stage: 'converti',
      convertedStudentId: 'stu_does_not_exist',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Transaction atomique complète de conversion -> autorisée
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_conv');
      const prosRef = doc(staffDb, 'prospects', 'pros_conv_1');
      const grpSnap = await tx.get(grpRef);
      await tx.get(prosRef);
      const curCount = grpSnap.data()?.activeStudentCount as number;
      const studentId = 'stu_p_pros_conv_1';

      tx.update(grpRef, {
        activeStudentCount: curCount + 1,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'students', studentId), {
        tenantId: TENANT_ID,
        matricule: 'CS-2026-201',
        firstName: 'Salimata',
        lastName: 'Touré',
        fullNameNormalized: 'salimata toure',
        level: 'CP1',
        status: 'actif',
        groupId: 'group_conv',
        enrollmentDate: '2026-12-04',
        courseStartDate: '2026-12-04',
        guardianName: 'Mme Touré',
        guardianPhone: '0709080706',
        sourceProspectId: 'pros_conv_1',
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'groupAssignments', 'ga_conv_1'), {
        tenantId: TENANT_ID,
        studentId,
        groupId: 'group_conv',
        groupCode: 'GCONV',
        startDate: '2026-12-04',
        reason: 'Conversion prospect',
        changedBy: STAFF_EMAIL,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(prosRef, {
        stage: 'converti',
        convertedStudentId: studentId,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'auditLogs', 'log_conv_1'), {
        tenantId: TENANT_ID,
        actionType: 'CONVERT_PROSPECT',
        actorEmail: STAFF_EMAIL,
        deviceId: STAFF_DEVICE,
        targetCollection: 'students',
        targetId: studentId,
        summary: 'Conversion prospect Salimata Touré',
        createdAt: serverTimestamp(),
      });
    })
  );
});

test('Firestore Rules — Révocation appareil et coupure globale atomiques avec auditLogs', async () => {
  const ownerDb = ownerCtx().firestore();

  // Révocation atomique d'un appareil secondaire avec journalisation dans le même batch
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();
    await setDoc(doc(adminDb, 'devices', 'dev_temp_revoke'), {
      tenantId: TENANT_ID,
      deviceId: 'dev_temp_revoke',
      label: 'Tablette Test',
      ownerUid: OWNER_UID,
      ownerEmail: OWNER_EMAIL,
      status: 'active',
      sessionEpoch: 1,
      lastSeenAt: '2026-12-04T09:00:00Z',
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const revokeBatch = writeBatch(ownerDb);
  revokeBatch.update(doc(ownerDb, 'devices', 'dev_temp_revoke'), {
    status: 'revoked',
    revokedAt: '2026-12-04T10:00:00Z',
    updatedAt: serverTimestamp(),
  });
  revokeBatch.set(doc(ownerDb, 'auditLogs', 'log_revoke_atomic'), {
    tenantId: TENANT_ID,
    actionType: 'REVOKE_DEVICE',
    actorEmail: OWNER_EMAIL,
    deviceId: OWNER_DEVICE,
    targetCollection: 'devices',
    targetId: 'dev_temp_revoke',
    summary: 'Révocation atomique appareil',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(revokeBatch.commit());

  // Coupure globale atomique settings/security + auditLogs dans un seul batch
  const cutoffBatch = writeBatch(ownerDb);
  cutoffBatch.set(doc(ownerDb, 'settings', 'security'), {
    tenantId: TENANT_ID,
    ownerEmail: OWNER_EMAIL,
    minAuthTimeSeconds: 1_900_000_000,
    updatedBy: OWNER_EMAIL,
    deviceId: OWNER_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  cutoffBatch.set(doc(ownerDb, 'auditLogs', 'log_cutoff_atomic'), {
    tenantId: TENANT_ID,
    actionType: 'GLOBAL_SESSION_CUTOFF',
    actorEmail: OWNER_EMAIL,
    deviceId: OWNER_DEVICE,
    targetCollection: 'settings',
    targetId: 'security',
    summary: 'Coupure globale des sessions',
    createdAt: serverTimestamp(),
  });
  await assertSucceeds(cutoffBatch.commit());

  // Après la coupure, une écriture avec l'ancien auth_time (1_800_000_000) échoue
  await assertFails(
    setDoc(doc(ownerDb, 'auditLogs', 'log_after_cutoff_blocked'), {
      tenantId: TENANT_ID,
      actionType: 'TEST_AFTER_CUTOFF',
      actorEmail: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      targetCollection: 'settings',
      targetId: 'security',
      summary: 'Doit être bloqué par meetsMinAuthTime',
      createdAt: serverTimestamp(),
    })
  );

  // Nettoyage settings/security pour ne pas impacter d'autres assertions éventuelles
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'settings', 'security'), {
      tenantId: TENANT_ID,
      ownerEmail: OWNER_EMAIL,
      minAuthTimeSeconds: 0,
      updatedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });
  });
});
