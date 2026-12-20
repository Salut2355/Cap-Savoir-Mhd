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
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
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

    // Élève actif de référence dans group_G1 (occupe la place 1)
    await setDoc(doc(adminDb, 'students', 'stu_1'), {
      tenantId: TENANT_ID,
      matricule: 'CS-2026-001',
      firstName: 'Amina',
      lastName: 'Koné',
      fullNameNormalized: 'amina kone',
      level: 'CP1',
      status: 'actif',
      groupId: 'group_G1',
      seatId: 'group_G1__seat_1',
      seatNumber: 1,
      enrollmentDate: '2026-10-01',
      courseStartDate: '2026-10-01',
      guardianName: 'M. Koné',
      guardianPhone: '0701020304',
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });

    await setDoc(doc(adminDb, 'groupSeats', 'group_G1__seat_1'), {
      tenantId: TENANT_ID,
      groupId: 'group_G1',
      seatNumber: 1,
      occupied: true,
      studentId: 'stu_1',
      isOverrideSeat: false,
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

test('Firestore Rules — Contrôle capacité groupes et interdiction manipulation isolée activeStudentCount par staff', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  // ÉTAPE 1.2 : Staff refusé s'il modifie activeStudentCount isolément sans place groupSeats liée
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 20,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // 20 -> 21 refusé pour staff même avec lastSeatMutationId
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 21,
      lastSeatMutationId: 'group_G1__seat_21',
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

  // 19 -> 21 autorisé pour owner (réconciliation / dérogation direction)
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'groups', 'group_G1'), {
      activeStudentCount: 21,
      deviceId: OWNER_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Décrémentation isolée 21 -> 20 refusée pour staff (sans libération de place groupSeats)
  await assertFails(
    updateDoc(doc(staffDb, 'groups', 'group_G1'), {
      activeStudentCount: 20,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Owner réconcilie proprement à 19
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'groups', 'group_G1'), {
      activeStudentCount: 19,
      deviceId: OWNER_DEVICE,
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

  const makeStuPayload = (
    matricule: string,
    groupId: string,
    status: string,
    device: string,
    seatNumber: number = 0
  ) => ({
    tenantId: TENANT_ID,
    matricule,
    firstName: 'Koffi',
    lastName: 'Mensah',
    fullNameNormalized: 'koffi mensah',
    level: 'CP1',
    status,
    groupId,
    seatId: seatNumber > 0 ? `${groupId}__seat_${seatNumber}` : '',
    seatNumber,
    enrollmentDate: '2026-12-04',
    courseStartDate: '2026-12-04',
    guardianName: 'M. Mensah',
    guardianPhone: '0707070707',
    deviceId: device,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1. Staff sans incrément atomique ni groupSeats sur group_sync_19 -> refusé
  await assertFails(
    setDoc(
      doc(staffDb, 'students', 'stu_sync_no_inc'),
      makeStuPayload('CS-2026-101', 'group_sync_19', 'actif', STAFF_DEVICE, 20)
    )
  );

  // 2. Staff sur groupe archivé -> refusé
  await assertFails(
    setDoc(
      doc(staffDb, 'students', 'stu_sync_arch'),
      makeStuPayload('CS-2026-102', 'group_sync_arch', 'actif', STAFF_DEVICE, 1)
    )
  );

  // 3. Staff avec transaction atomique 19 -> 20 + groupSeats bijection -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      const seatId = 'group_sync_19__seat_20';
      const grpSnap = await tx.get(grpRef);
      const cur = grpSnap.data()?.activeStudentCount as number;
      tx.set(doc(staffDb, 'groupSeats', seatId), {
        tenantId: TENANT_ID,
        groupId: 'group_sync_19',
        seatNumber: 20,
        occupied: true,
        studentId: 'stu_sync_20',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(grpRef, {
        activeStudentCount: cur + 1,
        lastSeatMutationId: seatId,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_sync_20'),
        makeStuPayload('CS-2026-103', 'group_sync_19', 'actif', STAFF_DEVICE, 20)
      );
    })
  );

  // 4. Staff tentant un 21e élève (20 -> 21) -> refusé
  await assertFails(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      const seatId = 'group_sync_19__seat_21';
      tx.set(doc(staffDb, 'groupSeats', seatId), {
        tenantId: TENANT_ID,
        groupId: 'group_sync_19',
        seatNumber: 21,
        occupied: true,
        studentId: 'stu_sync_21_staff',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(grpRef, {
        activeStudentCount: 21,
        lastSeatMutationId: seatId,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_sync_21_staff'),
        makeStuPayload('CS-2026-104', 'group_sync_19', 'actif', STAFF_DEVICE, 21)
      );
    })
  );

  // 5. Départ/archivage par staff sans libérer la place ni décrémenter le compteur -> refusé
  await assertFails(
    updateDoc(doc(staffDb, 'students', 'stu_sync_20'), {
      status: 'archive',
      seatId: '',
      seatNumber: 0,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // 6. Départ/archivage par staff avec libération atomique groupSeats + décrémentation (20 -> 19) -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_sync_19');
      const seatId = 'group_sync_19__seat_20';
      tx.update(doc(staffDb, 'groupSeats', seatId), {
        occupied: false,
        studentId: '',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(grpRef, {
        activeStudentCount: 19,
        lastSeatMutationId: seatId,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'students', 'stu_sync_20'), {
        status: 'archive',
        seatId: '',
        seatNumber: 0,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
    })
  );

  // 7. Première inscription par staff sur groupe historique dépourvu d'activeStudentCount (niveau 6e compatible GLEG) -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_legacy');
      const seatId = 'group_legacy__seat_1';
      tx.set(doc(staffDb, 'groupSeats', seatId), {
        tenantId: TENANT_ID,
        groupId: 'group_legacy',
        seatNumber: 1,
        occupied: true,
        studentId: 'stu_legacy_init_1',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(grpRef, {
        activeStudentCount: 1,
        lastSeatMutationId: seatId,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'students', 'stu_legacy_init_1'), {
        ...makeStuPayload('CS-2026-105', 'group_legacy', 'actif', STAFF_DEVICE, 1),
        level: '6e',
      });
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

  // Transaction atomique complète de conversion avec place groupSeats -> autorisée
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      const grpRef = doc(staffDb, 'groups', 'group_conv');
      const prosRef = doc(staffDb, 'prospects', 'pros_conv_1');
      const grpSnap = await tx.get(grpRef);
      await tx.get(prosRef);
      const curCount = grpSnap.data()?.activeStudentCount as number;
      const studentId = 'stu_p_pros_conv_1';
      const seatId = 'group_conv__seat_3';

      tx.set(doc(staffDb, 'groupSeats', seatId), {
        tenantId: TENANT_ID,
        groupId: 'group_conv',
        seatNumber: 3,
        occupied: true,
        studentId,
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(grpRef, {
        activeStudentCount: curCount + 1,
        lastSeatMutationId: seatId,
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
        seatId,
        seatNumber: 3,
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

test('Firestore Rules — ÉTAPE 1.2 : Bijection groupSeats, blocage batch multi-élèves et niveau staff', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();
    await setDoc(doc(adminDb, 'groups', 'group_b4'), {
      tenantId: TENANT_ID,
      code: 'GB4',
      name: 'Groupe B4',
      levels: ['CP1', 'CP2'],
      capacity: 20,
      activeStudentCount: 19,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-12-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
  });

  const makeStudentDoc = (id: string, level: string, seatNumber: number, device: string) => ({
    tenantId: TENANT_ID,
    matricule: `CS-B4-${id}`,
    firstName: 'Elève',
    lastName: id,
    fullNameNormalized: `eleve ${id.toLowerCase()}`,
    level,
    status: 'actif',
    groupId: 'group_b4',
    seatId: `group_b4__seat_${seatNumber}`,
    seatNumber,
    enrollmentDate: '2026-12-04',
    courseStartDate: '2026-12-04',
    guardianName: 'Parent B4',
    guardianPhone: '0701010101',
    deviceId: device,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1. writeBatch tentant de créer 2 élèves avec un seul incrément -> refusé
  const badBatch = writeBatch(staffDb);
  badBatch.set(doc(staffDb, 'groupSeats', 'group_b4__seat_20'), {
    tenantId: TENANT_ID,
    groupId: 'group_b4',
    seatNumber: 20,
    occupied: true,
    studentId: 'stu_b4_a',
    isOverrideSeat: false,
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  badBatch.set(doc(staffDb, 'students', 'stu_b4_a'), makeStudentDoc('A', 'CP1', 20, STAFF_DEVICE));
  badBatch.set(doc(staffDb, 'groupSeats', 'group_b4__seat_21'), {
    tenantId: TENANT_ID,
    groupId: 'group_b4',
    seatNumber: 21,
    occupied: true,
    studentId: 'stu_b4_b',
    isOverrideSeat: false,
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  badBatch.set(doc(staffDb, 'students', 'stu_b4_b'), makeStudentDoc('B', 'CP1', 21, STAFF_DEVICE));
  badBatch.update(doc(staffDb, 'groups', 'group_b4'), {
    activeStudentCount: 20,
    lastSeatMutationId: 'group_b4__seat_20',
    deviceId: STAFF_DEVICE,
    updatedAt: serverTimestamp(),
  });
  await assertFails(badBatch.commit());

  // 2. Staff tentant d'inscrire un élève 6e dans un groupe CP1/CP2 -> refusé
  await assertFails(
    runTransaction(staffDb, async (tx) => {
      tx.set(doc(staffDb, 'groupSeats', 'group_b4__seat_20'), {
        tenantId: TENANT_ID,
        groupId: 'group_b4',
        seatNumber: 20,
        occupied: true,
        studentId: 'stu_b4_wrong_lvl',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'groups', 'group_b4'), {
        activeStudentCount: 20,
        lastSeatMutationId: 'group_b4__seat_20',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(
        doc(staffDb, 'students', 'stu_b4_wrong_lvl'),
        makeStudentDoc('WL', '6e', 20, STAFF_DEVICE)
      );
    })
  );

  // 3. Inscription valide du 20e élève par staff sur seat_20 -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      tx.set(doc(staffDb, 'groupSeats', 'group_b4__seat_20'), {
        tenantId: TENANT_ID,
        groupId: 'group_b4',
        seatNumber: 20,
        occupied: true,
        studentId: 'stu_b4_20',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'groups', 'group_b4'), {
        activeStudentCount: 20,
        lastSeatMutationId: 'group_b4__seat_20',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'students', 'stu_b4_20'), makeStudentDoc('20', 'CP1', 20, STAFF_DEVICE));
    })
  );

  // 4. Vol de place occupée (seat_20 déjà pris par stu_b4_20) -> refusé
  await assertFails(
    runTransaction(staffDb, async (tx) => {
      tx.update(doc(staffDb, 'groupSeats', 'group_b4__seat_20'), {
        occupied: true,
        studentId: 'stu_b4_thief',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'students', 'stu_b4_thief'), makeStudentDoc('Thief', 'CP1', 20, STAFF_DEVICE));
    })
  );

  // 5. Dérogation owner (21e place + niveau hors groupe 6e) -> autorisé pour owner, refusé pour staff
  await assertFails(
    setDoc(doc(staffDb, 'groupSeats', 'group_b4__seat_21'), {
      tenantId: TENANT_ID,
      groupId: 'group_b4',
      seatNumber: 21,
      occupied: true,
      studentId: 'stu_b4_21_staff_override',
      isOverrideSeat: true,
      capacityOverrideReason: 'Tentative staff',
      overrideAuthorizedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertSucceeds(
    runTransaction(ownerDb, async (tx) => {
      tx.set(doc(ownerDb, 'groupSeats', 'group_b4__seat_21'), {
        tenantId: TENANT_ID,
        groupId: 'group_b4',
        seatNumber: 21,
        occupied: true,
        studentId: 'stu_b4_21_owner',
        isOverrideSeat: true,
        capacityOverrideReason: 'Dérogation direction fratrie',
        overrideAuthorizedBy: OWNER_EMAIL,
        deviceId: OWNER_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(ownerDb, 'groups', 'group_b4'), {
        activeStudentCount: 21,
        lastSeatMutationId: 'group_b4__seat_21',
        deviceId: OWNER_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(ownerDb, 'students', 'stu_b4_21_owner'), makeStudentDoc('21O', '6e', 21, OWNER_DEVICE));
    })
  );

  // 6. Édition mineure (notes) par staff sur élève en sureffectif/dérogation sans toucher au compteur -> autorisé
  await assertSucceeds(
    updateDoc(doc(staffDb, 'students', 'stu_b4_21_owner'), {
      notes: 'Note secrétariat mise à jour',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — ÉTAPE 1.2 : Séances annulées/reportées et incohérence groupe sur attendances', async () => {
  const staffDb = staffCtx().firestore();
  const ownerDb = ownerCtx().firestore();
  const todayUtc = new Date().toISOString().slice(0, 10);

  await setDoc(doc(staffDb, 'sessions', 'sess_b4_cancelled'), {
    tenantId: TENANT_ID,
    groupId: 'group_G1',
    groupCode: 'G1',
    date: todayUtc,
    startTime: '16:00',
    endTime: '18:00',
    status: 'annulee',
    reason: 'Fermeture test',
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(staffDb, 'sessions', 'sess_b4_postponed'), {
    tenantId: TENANT_ID,
    groupId: 'group_G1',
    groupCode: 'G1',
    date: todayUtc,
    startTime: '16:00',
    endTime: '18:00',
    status: 'reportee',
    reason: 'Reporté test',
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(staffDb, 'sessions', 'sess_b4_active'), {
    tenantId: TENANT_ID,
    groupId: 'group_G1',
    groupCode: 'G1',
    date: todayUtc,
    startTime: '16:00',
    endTime: '18:00',
    status: 'prevue',
    deviceId: STAFF_DEVICE,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Staff ne peut pas rouvrir une séance annulée
  await assertFails(
    updateDoc(doc(staffDb, 'sessions', 'sess_b4_cancelled'), {
      status: 'prevue',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Même owner ne peut pas pointer sur une séance reportée ou annulée
  await assertFails(
    setDoc(doc(ownerDb, 'attendances', 'att_owner_postponed'), {
      tenantId: TENANT_ID,
      sessionId: 'sess_b4_postponed',
      groupId: 'group_G1',
      studentId: 'stu_1',
      date: todayUtc,
      status: 'present',
      version: 1,
      operationId: 'op_att_postponed',
      deviceId: OWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Incohérence groupId entre attendance et session -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'attendances', 'att_wrong_group'), {
      tenantId: TENANT_ID,
      sessionId: 'sess_b4_active',
      groupId: 'group_legacy',
      studentId: 'stu_1',
      date: todayUtc,
      status: 'present',
      version: 1,
      operationId: 'op_att_wrong_grp',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Élève inexistant sur attendance -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'attendances', 'att_missing_stu'), {
      tenantId: TENANT_ID,
      sessionId: 'sess_b4_active',
      groupId: 'group_G1',
      studentId: 'stu_does_not_exist',
      date: todayUtc,
      status: 'present',
      version: 1,
      operationId: 'op_att_missing_stu',
      deviceId: STAFF_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Owner peut rouvrir une séance annulée si nécessaire
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'sessions', 'sess_b4_cancelled'), {
      status: 'prevue',
      deviceId: OWNER_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Transfert inter-groupes par staff avec bijection groupSeats et double compteur', async () => {
  const staffDb = staffCtx().firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();
    await setDoc(doc(adminDb, 'groups', 'group_tr_a'), {
      tenantId: TENANT_ID,
      code: 'GTRA',
      name: 'Groupe Transfert A',
      levels: ['CP1'],
      capacity: 20,
      activeStudentCount: 5,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-12-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'groups', 'group_tr_b'), {
      tenantId: TENANT_ID,
      code: 'GTRB',
      name: 'Groupe Transfert B',
      levels: ['CP1'],
      capacity: 20,
      activeStudentCount: 19,
      activeDays: [2, 4],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-12-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'groupSeats', 'group_tr_a__seat_1'), {
      tenantId: TENANT_ID,
      groupId: 'group_tr_a',
      seatNumber: 1,
      occupied: true,
      studentId: 'stu_tr_1',
      isOverrideSeat: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'students', 'stu_tr_1'), {
      tenantId: TENANT_ID,
      matricule: 'CS-TR-001',
      firstName: 'Fatou',
      lastName: 'Diallo',
      fullNameNormalized: 'fatou diallo',
      level: 'CP1',
      status: 'actif',
      groupId: 'group_tr_a',
      seatId: 'group_tr_a__seat_1',
      seatNumber: 1,
      enrollmentDate: '2026-12-01',
      courseStartDate: '2026-12-01',
      guardianName: 'M. Diallo',
      guardianPhone: '0705050505',
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
  });

  // 1. Transfert sans libérer l'ancienne place ni décrémenter le groupe d'origine -> refusé
  await assertFails(
    runTransaction(staffDb, async (tx) => {
      tx.set(doc(staffDb, 'groupSeats', 'group_tr_b__seat_20'), {
        tenantId: TENANT_ID,
        groupId: 'group_tr_b',
        seatNumber: 20,
        occupied: true,
        studentId: 'stu_tr_1',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'groups', 'group_tr_b'), {
        activeStudentCount: 20,
        lastSeatMutationId: 'group_tr_b__seat_20',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'students', 'stu_tr_1'), {
        groupId: 'group_tr_b',
        seatId: 'group_tr_b__seat_20',
        seatNumber: 20,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
    })
  );

  // 2. Transfert atomique complet (libération seat A + dec A + occupation seat B + inc B + élève) -> autorisé
  await assertSucceeds(
    runTransaction(staffDb, async (tx) => {
      tx.update(doc(staffDb, 'groupSeats', 'group_tr_a__seat_1'), {
        occupied: false,
        studentId: '',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'groups', 'group_tr_a'), {
        activeStudentCount: 4,
        lastSeatMutationId: 'group_tr_a__seat_1',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(staffDb, 'groupSeats', 'group_tr_b__seat_20'), {
        tenantId: TENANT_ID,
        groupId: 'group_tr_b',
        seatNumber: 20,
        occupied: true,
        studentId: 'stu_tr_1',
        isOverrideSeat: false,
        deviceId: STAFF_DEVICE,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'groups', 'group_tr_b'), {
        activeStudentCount: 20,
        lastSeatMutationId: 'group_tr_b__seat_20',
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
      tx.update(doc(staffDb, 'students', 'stu_tr_1'), {
        groupId: 'group_tr_b',
        seatId: 'group_tr_b__seat_20',
        seatNumber: 20,
        deviceId: STAFF_DEVICE,
        updatedAt: serverTimestamp(),
      });
    })
  );
});

test('Firestore Rules — Privilèges co-propriétaire vs staff et protection propriétaire principal', async () => {
  const COOWNER_UID = 'uid_coowner';
  const COOWNER_EMAIL = 'codir@capsavoir.ci';
  const COOWNER_DEVICE = 'dev_coowner_1';
  const coOwnerDb = testEnv
    .authenticatedContext(COOWNER_UID, {
      email: COOWNER_EMAIL,
      email_verified: true,
      auth_time: 1_800_000_000,
    })
    .firestore();
  const staffDb = staffCtx().firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();
    await setDoc(doc(adminDb, 'authorizedUsers', COOWNER_EMAIL), {
      tenantId: TENANT_ID,
      email: COOWNER_EMAIL,
      displayName: 'Co-Directeur',
      role: 'owner',
      status: 'active',
      addedBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'devices', COOWNER_DEVICE), {
      tenantId: TENANT_ID,
      deviceId: COOWNER_DEVICE,
      label: 'PC Co-Directeur',
      ownerUid: COOWNER_UID,
      ownerEmail: COOWNER_EMAIL,
      status: 'active',
      sessionEpoch: 1,
      lastSeenAt: '2026-12-04T09:00:00Z',
      createdAt: ts,
      updatedAt: ts,
    });
  });

  // Co-propriétaire autorisé à créer/modifier les tarifs
  await assertSucceeds(
    setDoc(doc(coOwnerDb, 'tuitionRates', 'rate_cp1_test'), {
      tenantId: TENANT_ID,
      level: 'CP1',
      monthlyAmount: 25000,
      effectiveFromDate: '2026-12-01',
      updatedBy: COOWNER_EMAIL,
      deviceId: COOWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Staff refusé sur modification de tarif
  await assertFails(
    updateDoc(doc(staffDb, 'tuitionRates', 'rate_cp1_test'), {
      monthlyAmount: 10000,
      updatedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Co-propriétaire ne peut pas révoquer le propriétaire principal ni modifier settings/security
  await assertFails(
    updateDoc(doc(coOwnerDb, 'authorizedUsers', OWNER_EMAIL), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(coOwnerDb, 'settings', 'security'), {
      tenantId: TENANT_ID,
      ownerEmail: OWNER_EMAIL,
      minAuthTimeSeconds: 1_950_000_000,
      updatedBy: COOWNER_EMAIL,
      deviceId: COOWNER_DEVICE,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Sureffectif historique : staff bloqué sur changement niveau non autorisé et autorisé sur notes', async () => {
  const staffDb = staffCtx().firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const ts = Timestamp.now();
    await setDoc(doc(adminDb, 'groups', 'group_overcap'), {
      tenantId: TENANT_ID,
      code: 'GOVC',
      name: 'Groupe Sureffectif',
      levels: ['CP1'],
      capacity: 20,
      activeStudentCount: 21,
      activeDays: [1, 3],
      startTime: '16:00',
      endTime: '18:00',
      effectiveFromDate: '2026-10-01',
      isArchived: false,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'groupSeats', 'group_overcap__seat_21'), {
      tenantId: TENANT_ID,
      groupId: 'group_overcap',
      seatNumber: 21,
      occupied: true,
      studentId: 'stu_overcap_21',
      isOverrideSeat: true,
      capacityOverrideReason: 'Historique',
      overrideAuthorizedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
    await setDoc(doc(adminDb, 'students', 'stu_overcap_21'), {
      tenantId: TENANT_ID,
      matricule: 'CS-OVC-021',
      firstName: 'Nadia',
      lastName: 'Bamba',
      fullNameNormalized: 'nadia bamba',
      level: '6e',
      status: 'actif',
      groupId: 'group_overcap',
      seatId: 'group_overcap__seat_21',
      seatNumber: 21,
      enrollmentDate: '2026-10-01',
      courseStartDate: '2026-10-01',
      guardianName: 'Mme Bamba',
      guardianPhone: '0708080808',
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    });
  });

  // Édition mineure de notes autorisée
  await assertSucceeds(
    updateDoc(doc(staffDb, 'students', 'stu_overcap_21'), {
      notes: 'Contact parent vérifié',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Changement de niveau par staff vers un niveau non autorisé par le groupe (5e hors ['CP1']) -> refusé
  await assertFails(
    updateDoc(doc(staffDb, 'students', 'stu_overcap_21'), {
      level: '5e',
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Paiements : incrément atomique printCount (+1) et refus falsification montant', async () => {
  const staffDb = staffCtx().firestore();

  await assertSucceeds(
    setDoc(doc(staffDb, 'payments', 'pay_rule_test_1'), {
      tenantId: TENANT_ID,
      receiptNumber: 'REC-2026-0999',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 25000,
      creditApplied: 0,
      totalSettled: 25000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-12-04',
      paymentDateTimeAbidjan: '2026-12-04 10:00:00',
      printCount: 1,
      status: 'valide',
      operationId: 'op_pay_rule_1',
      deviceId: STAFF_DEVICE,
      createdBy: STAFF_EMAIL,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Incrément duplicata exact (+1) autorisé
  await assertSucceeds(
    updateDoc(doc(staffDb, 'payments', 'pay_rule_test_1'), {
      printCount: 2,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Saut de compteur (2 -> 4) refusé
  await assertFails(
    updateDoc(doc(staffDb, 'payments', 'pay_rule_test_1'), {
      printCount: 4,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Modification du montant encaissé refusée
  await assertFails(
    updateDoc(doc(staffDb, 'payments', 'pay_rule_test_1'), {
      amountCashReceived: 10000,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );

  // Remboursement supérieur au montant encaissé refusé
  await assertFails(
    updateDoc(doc(staffDb, 'payments', 'pay_rule_test_1'), {
      refundedAmount: 30000,
      deviceId: STAFF_DEVICE,
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — List queries tenantId sur groupSeats, parentReminders, groups, students et devices', async () => {
  const ownerDb = ownerCtx().firestore();
  const staffDb = staffCtx().firestore();

  await assertSucceeds(
    getDocs(query(collection(ownerDb, 'groupSeats'), where('tenantId', '==', TENANT_ID)))
  );
  await assertSucceeds(
    getDocs(query(collection(staffDb, 'groupSeats'), where('tenantId', '==', TENANT_ID)))
  );
  await assertFails(getDocs(collection(ownerDb, 'groupSeats')));

  await assertSucceeds(
    getDocs(query(collection(ownerDb, 'parentReminders'), where('tenantId', '==', TENANT_ID)))
  );
  await assertSucceeds(
    getDocs(query(collection(staffDb, 'groups'), where('tenantId', '==', TENANT_ID)))
  );
  await assertSucceeds(
    getDocs(query(collection(staffDb, 'students'), where('tenantId', '==', TENANT_ID)))
  );

  await assertSucceeds(
    getDocs(query(collection(ownerDb, 'devices'), where('tenantId', '==', TENANT_ID)))
  );
  await assertFails(
    getDocs(query(collection(staffDb, 'devices'), where('tenantId', '==', TENANT_ID)))
  );
});

test('Firestore Rules — Lot B : identité acteur (promesses/remises), prefix disc_ et trésorerie périodique', async () => {
  const ownerDb = ownerCtx().firestore();
  const staffDb = staffCtx().firestore();
  const ts = serverTimestamp();

  // Promesse avec createdBy/updatedBy usurpés -> refusée
  await assertFails(
    setDoc(doc(staffDb, 'paymentPromises', 'prom_spoof_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      promisedAmount: 10000,
      promisedDate: '2026-10-15',
      status: 'a_venir',
      createdBy: OWNER_EMAIL,
      updatedBy: OWNER_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Promesse sans updatedBy -> refusée
  await assertFails(
    setDoc(doc(staffDb, 'paymentPromises', 'prom_missing_updated_by'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      promisedAmount: 10000,
      promisedDate: '2026-10-15',
      status: 'a_venir',
      createdBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Promesse valide avec createdBy == updatedBy == authEmailLower -> acceptée
  await assertSucceeds(
    setDoc(doc(staffDb, 'paymentPromises', 'prom_ok_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      promisedAmount: 10000,
      promisedDate: '2026-10-15',
      status: 'a_venir',
      createdBy: STAFF_EMAIL,
      updatedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Remise individuelle avec mauvais ID (pas disc_${studentId}) -> refusée même pour owner
  await assertFails(
    setDoc(doc(ownerDb, 'studentDiscounts', 'bad_id_stu_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      discountType: 'pourcentage',
      value: 15,
      isActive: true,
      effectiveFromDate: '2026-10-01',
      reason: 'Fratrie',
      updatedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Remise valide disc_stu_1 par owner -> acceptée ; par staff -> refusée
  await assertFails(
    setDoc(doc(staffDb, 'studentDiscounts', 'disc_stu_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      discountType: 'pourcentage',
      value: 15,
      isActive: true,
      effectiveFromDate: '2026-10-01',
      reason: 'Fratrie',
      updatedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );
  await assertSucceeds(
    setDoc(doc(ownerDb, 'studentDiscounts', 'disc_stu_1'), {
      tenantId: TENANT_ID,
      studentId: 'stu_1',
      discountType: 'pourcentage',
      value: 15,
      isActive: true,
      effectiveFromDate: '2026-10-01',
      reason: 'Fratrie',
      updatedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Clôture périodique avec identifiant aléatoire -> refusée (identifiant déterministe tres_${periodKey} requis)
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_tres_bad'), {
      tenantId: TENANT_ID,
      reference: 'TRES-20260920-99',
      closingDate: '2026-09-20',
      closingScope: 'tresorerie_globale',
      periodKey: '2026-09-01__2026-09-20',
      periodStartDate: '2026-09-01',
      periodEndDate: '2026-09-20',
      totalInflows: 50000,
      totalOutflows: 10000,
      openingCashBalance: 0,
      cashInflows: 50000,
      cashOutflows: 10000,
      theoreticalCashBalance: 40000,
      countedCashBalance: 40000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 0,
      mtnTotal: 0,
      moovTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
    })
  );

  // Clôture périodique valide avec ID déterministe tres_2026-09-01__2026-09-20 -> acceptée et immuable
  const tresId = 'tres_2026-09-01__2026-09-20';
  await assertSucceeds(
    setDoc(doc(staffDb, 'cashClosings', tresId), {
      tenantId: TENANT_ID,
      reference: 'TRES-20260920-01',
      closingDate: '2026-09-20',
      closingScope: 'tresorerie_globale',
      periodKey: '2026-09-01__2026-09-20',
      periodStartDate: '2026-09-01',
      periodEndDate: '2026-09-20',
      totalInflows: 50000,
      totalOutflows: 10000,
      openingCashBalance: 0,
      cashInflows: 50000,
      cashOutflows: 10000,
      theoreticalCashBalance: 40000,
      countedCashBalance: 40000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 0,
      mtnTotal: 0,
      moovTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: STAFF_EMAIL,
      deviceId: STAFF_DEVICE,
      createdAt: ts,
    })
  );

  // Double clôture de la même période -> refusée
  await assertFails(
    setDoc(doc(ownerDb, 'cashClosings', tresId), {
      tenantId: TENANT_ID,
      reference: 'TRES-20260920-02',
      closingDate: '2026-09-20',
      closingScope: 'tresorerie_globale',
      periodKey: '2026-09-01__2026-09-20',
      periodStartDate: '2026-09-01',
      periodEndDate: '2026-09-20',
      totalInflows: 50000,
      totalOutflows: 10000,
      openingCashBalance: 0,
      cashInflows: 50000,
      cashOutflows: 10000,
      theoreticalCashBalance: 40000,
      countedCashBalance: 40000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 0,
      mtnTotal: 0,
      moovTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: ts,
    })
  );

  // Modification d'une clôture -> refusée
  await assertFails(
    updateDoc(doc(ownerDb, 'cashClosings', tresId), {
      countedCashBalance: 35000,
    })
  );
});

test('Firestore Rules — Immutabilité absolue : propriétaire ne peut supprimer paiements, clôtures ni audits', async () => {
  const ownerDb = ownerCtx().firestore();
  const ts = serverTimestamp();

  // Semer un paiement, une clôture et un log d'audit
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(adminDb, 'payments', 'pay_imm_1'), {
      tenantId: TENANT_ID,
      receiptNumber: 'REC-IMM-0001',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 20000,
      creditApplied: 0,
      totalSettled: 20000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-11-05',
      paymentDateTimeAbidjan: '2026-11-05 10:00:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_imm_pay_1',
      deviceId: OWNER_DEVICE,
      createdBy: OWNER_EMAIL,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(adminDb, 'cashClosings', 'clot_imm_1'), {
      tenantId: TENANT_ID,
      reference: 'CLOT-20261105-01',
      closingDate: '2026-11-05',
      openingCashBalance: 10000,
      cashInflows: 20000,
      cashOutflows: 5000,
      theoreticalCashBalance: 25000,
      countedCashBalance: 25000,
      variance: 0,
      waveTotal: 0,
      orangeTotal: 0,
      mtnTotal: 0,
      transferTotal: 0,
      checkTotal: 0,
      closedBy: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: now,
    });
    await setDoc(doc(adminDb, 'auditLogs', 'aud_imm_1'), {
      tenantId: TENANT_ID,
      actionType: 'CREATE_PAYMENT',
      actorEmail: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      targetCollection: 'payments',
      targetId: 'pay_imm_1',
      summary: 'Log immuable',
      createdAt: now,
    });
    await setDoc(doc(adminDb, 'refunds', 'ref_imm_1'), {
      tenantId: TENANT_ID,
      refundReceiptNumber: 'RMB-2026-0001',
      studentId: 'stu_1',
      paymentId: 'pay_imm_1',
      amount: 5000,
      method: 'especes',
      reason: 'Trop-perçu',
      refundDate: '2026-11-05',
      operationId: 'op_imm_ref_1',
      deviceId: OWNER_DEVICE,
      createdBy: OWNER_EMAIL,
      createdAt: now,
    });
    await setDoc(doc(adminDb, 'financialAdjustments', 'adj_imm_1'), {
      tenantId: TENANT_ID,
      reference: 'CORR-2026-0001',
      targetCollection: 'expenses',
      targetId: 'exp_1',
      adjustmentType: 'annulation_depense',
      amountDelta: 1000,
      reason: 'Erreur saisie',
      authorEmail: OWNER_EMAIL,
      deviceId: OWNER_DEVICE,
      createdAt: now,
    });
    await setDoc(doc(adminDb, 'operations', 'op_imm_1'), {
      tenantId: TENANT_ID,
      operationId: 'op_imm_1',
      operationType: 'payment_create',
      targetCollection: 'payments',
      targetId: 'pay_imm_1',
      deviceId: OWNER_DEVICE,
      actorUid: OWNER_UID,
      clientTimestamp: '2026-11-05 10:00:00 GMT',
      createdAt: now,
    });
  });

  // Aucune suppression autorisée, même pour le propriétaire principal
  await assertFails(deleteDoc(doc(ownerDb, 'payments', 'pay_imm_1')));
  await assertFails(deleteDoc(doc(ownerDb, 'cashClosings', 'clot_imm_1')));
  await assertFails(deleteDoc(doc(ownerDb, 'auditLogs', 'aud_imm_1')));
  await assertFails(deleteDoc(doc(ownerDb, 'refunds', 'ref_imm_1')));
  await assertFails(deleteDoc(doc(ownerDb, 'financialAdjustments', 'adj_imm_1')));
  await assertFails(deleteDoc(doc(ownerDb, 'operations', 'op_imm_1')));

  // Rejeu d'opération idempotente existante -> refusé
  await assertFails(
    setDoc(doc(ownerDb, 'operations', 'op_imm_1'), {
      tenantId: TENANT_ID,
      operationId: 'op_imm_1',
      operationType: 'payment_create',
      targetCollection: 'payments',
      targetId: 'pay_imm_duplicate',
      deviceId: OWNER_DEVICE,
      actorUid: OWNER_UID,
      clientTimestamp: '2026-11-05 10:05:00 GMT',
      createdAt: ts,
    })
  );
});

test('Firestore Rules — Accès refusés (non autorisé, utilisateur révoqué, appareil révoqué, élévation rôle)', async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const outsiderDb = testEnv
    .authenticatedContext('uid_outsider', {
      email: 'intrus@gmail.com',
      email_verified: true,
      auth_time: 1_800_000_000,
    })
    .firestore();
  const revokedUserEmail = 'revoque@capsavoir.ci';
  const revokedUserDb = testEnv
    .authenticatedContext('uid_revoked_user', {
      email: revokedUserEmail,
      email_verified: true,
      auth_time: 1_800_000_000,
    })
    .firestore();
  const staffDb = staffCtx().firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(adminDb, 'authorizedUsers', revokedUserEmail), {
      tenantId: TENANT_ID,
      email: revokedUserEmail,
      displayName: 'Ancien Secrétaire',
      role: 'staff',
      status: 'revoked',
      addedBy: OWNER_EMAIL,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(adminDb, 'devices', 'dev_revoked_test'), {
      tenantId: TENANT_ID,
      deviceId: 'dev_revoked_test',
      label: 'Poste volé',
      ownerUid: STAFF_UID,
      ownerEmail: STAFF_EMAIL,
      status: 'revoked',
      sessionEpoch: 2,
      lastSeenAt: '2026-11-05T10:00:00Z',
      revokedAt: '2026-11-05T10:05:00Z',
      createdAt: now,
      updatedAt: now,
    });
  });

  // Lecture refusée aux utilisateurs non authentifiés ou hors liste blanche
  await assertFails(getDoc(doc(unauthDb, 'payments', 'pay_imm_1')));
  await assertFails(getDoc(doc(outsiderDb, 'students', 'stu_1')));
  await assertFails(
    getDocs(query(collection(outsiderDb, 'payments'), where('tenantId', '==', TENANT_ID)))
  );

  // Écriture refusée à un utilisateur révoqué
  await assertFails(
    setDoc(doc(revokedUserDb, 'expenses', 'exp_revoked_user'), {
      tenantId: TENANT_ID,
      reference: 'DEP-2026-9991',
      category: 'Test',
      description: 'Refus attendu',
      amount: 1000,
      method: 'especes',
      expenseDate: '2026-11-05',
      status: 'validee',
      operationId: 'op_rev_u',
      deviceId: STAFF_DEVICE,
      createdBy: revokedUserEmail,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Écriture refusée depuis un appareil révoqué
  await assertFails(
    setDoc(doc(staffDb, 'expenses', 'exp_revoked_dev'), {
      tenantId: TENANT_ID,
      reference: 'DEP-2026-9992',
      category: 'Test',
      description: 'Refus attendu',
      amount: 1000,
      method: 'especes',
      expenseDate: '2026-11-05',
      status: 'validee',
      operationId: 'op_rev_d',
      deviceId: 'dev_revoked_test',
      createdBy: STAFF_EMAIL,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Un staff ne peut pas s'attribuer le rôle owner
  await assertFails(
    updateDoc(doc(staffDb, 'authorizedUsers', STAFF_EMAIL), {
      role: 'owner',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    setDoc(doc(staffDb, 'authorizedUsers', 'nouveau_owner@capsavoir.ci'), {
      tenantId: TENANT_ID,
      email: 'nouveau_owner@capsavoir.ci',
      displayName: 'Usurpateur',
      role: 'owner',
      status: 'active',
      addedBy: STAFF_EMAIL,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
});

test('Firestore Rules — Clôtures financières infalsifiables et verrouillage post-clôture (du 20 au 20)', async () => {
  const ownerDb = ownerCtx().firestore();
  const staffDb = staffCtx().firestore();
  const ts = serverTimestamp();

  const validClosingBase = {
    tenantId: TENANT_ID,
    reference: 'CLOT-20261110-01',
    closingDate: '2026-11-10',
    openingCashBalance: 10000,
    cashInflows: 25000,
    cashOutflows: 5000,
    theoreticalCashBalance: 30000,
    countedCashBalance: 30000,
    variance: 0,
    waveTotal: 0,
    orangeTotal: 0,
    mtnTotal: 0,
    transferTotal: 0,
    checkTotal: 0,
    closedBy: STAFF_EMAIL,
    deviceId: STAFF_DEVICE,
    createdAt: ts,
  };

  // closedBy usurpé -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_spoof_by'), {
      ...validClosingBase,
      closedBy: OWNER_EMAIL,
    })
  );

  // theoreticalCashBalance falsifié -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_bad_theo'), {
      ...validClosingBase,
      theoreticalCashBalance: 99000,
    })
  );

  // variance falsifiée -> refusée
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_bad_var'), {
      ...validClosingBase,
      countedCashBalance: 29000,
      variance: 0,
      varianceJustification: 'Écart masqué',
    })
  );

  // Écart avec justification composée uniquement d'espaces -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_blank_justif'), {
      ...validClosingBase,
      countedCashBalance: 29000,
      variance: -1000,
      varianceJustification: '   ',
    })
  );

  // Format de date non-ISO -> refusé
  await assertFails(
    setDoc(doc(staffDb, 'cashClosings', 'clot_bad_date'), {
      ...validClosingBase,
      closingDate: '10/11/2026',
    })
  );

  // Clôture caisse espèces valide -> acceptée
  await assertSucceeds(setDoc(doc(staffDb, 'cashClosings', 'clot_valid_ok'), validClosingBase));

  // Opération datée dans une période tresorerie_globale clôturée (2026-09-01__2026-09-20) -> refusée
  await assertFails(
    setDoc(doc(ownerDb, 'expenses', 'exp_in_closed_period'), {
      tenantId: TENANT_ID,
      reference: 'DEP-2026-0915',
      category: 'Test',
      description: 'Dépense antidatée',
      amount: 5000,
      method: 'especes',
      expenseDate: '2026-09-15',
      status: 'validee',
      operationId: 'op_exp_closed',
      deviceId: OWNER_DEVICE,
      createdBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    })
  );
  await assertFails(
    setDoc(doc(ownerDb, 'payments', 'pay_in_closed_period'), {
      tenantId: TENANT_ID,
      receiptNumber: 'REC-2026-0915',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 10000,
      creditApplied: 0,
      totalSettled: 10000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-15',
      paymentDateTimeAbidjan: '2026-09-15 10:00:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_pay_closed',
      deviceId: OWNER_DEVICE,
      createdBy: OWNER_EMAIL,
      createdAt: ts,
      updatedAt: ts,
    })
  );

  // Semer un paiement dans la période clôturée pour vérifier : staff refusé en annulation, owner autorisé, duplicata autorisé
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    const now = Timestamp.now();
    await setDoc(doc(adminDb, 'payments', 'pay_sept_hist'), {
      tenantId: TENANT_ID,
      receiptNumber: 'REC-2026-0905',
      studentId: 'stu_1',
      paymentType: 'initial',
      primaryInvoiceId: 'inv_1',
      amountCashReceived: 15000,
      creditApplied: 0,
      totalSettled: 15000,
      overpaymentCreditGenerated: 0,
      refundedAmount: 0,
      method: 'especes',
      paymentDate: '2026-09-05',
      paymentDateTimeAbidjan: '2026-09-05 10:00:00 GMT',
      printCount: 1,
      status: 'valide',
      operationId: 'op_pay_sept_hist',
      deviceId: OWNER_DEVICE,
      createdBy: OWNER_EMAIL,
      createdAt: now,
      updatedAt: now,
    });
  });

  // Réimpression DUPLICATA autorisée même sur période clôturée
  await assertSucceeds(
    updateDoc(doc(staffDb, 'payments', 'pay_sept_hist'), {
      printCount: 2,
      deviceId: STAFF_DEVICE,
      updatedAt: ts,
    })
  );

  // Annulation par staff sur période clôturée -> refusée
  await assertFails(
    updateDoc(doc(staffDb, 'payments', 'pay_sept_hist'), {
      status: 'annule',
      correctionRefId: 'adj_staff_attempt',
      deviceId: STAFF_DEVICE,
      updatedAt: ts,
    })
  );

  // Annulation exceptionnelle par propriétaire sur période clôturée -> autorisée
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'payments', 'pay_sept_hist'), {
      status: 'annule',
      correctionRefId: 'adj_owner_exc',
      deviceId: OWNER_DEVICE,
      updatedAt: ts,
    })
  );

  // Remboursement interdit sur un paiement déjà annulé
  await assertFails(
    updateDoc(doc(ownerDb, 'payments', 'pay_sept_hist'), {
      refundedAmount: 5000,
      deviceId: OWNER_DEVICE,
      updatedAt: ts,
    })
  );
});



