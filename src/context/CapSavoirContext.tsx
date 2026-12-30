import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  clearLocalQueueAndPin,
  disableLocalPin,
  enqueueOfflineOperation,
  getOrCreateLocalDeviceId,
  getPinConfig,
  listOfflineOperations,
  purgeLocalVaultOnRevocation,
  removeOfflineOperation,
  setLocalPin,
  verifyAndUnlockPin,
  type PinConfigRecord,
} from '../lib/offlineStore';
import {
  authorizeGoogleDriveForBackups,
  clearCachedDriveToken,
  createSignedBackupEnvelope,
  downloadDriveBackup,
  getCachedDriveToken,
  listDriveBackups,
  triggerFileDownload,
  uploadBackupToGoogleDrive,
  validateAndNormalizeRestoreEnvelope,
  verifyBackupEnvelopeIntegrity,
  type BackupEnvelope,
  type DriveBackupFileMeta,
} from '../lib/driveBackup';
import {
  getCurrentAbidjanDate,
  getCurrentAbidjanDateTime,
} from '../engine/abidjanDate';
import {
  computeMissingCyclesForStudent,
  evaluateStudentDebtStanding,
  findObsoleteUnpaidInvoicesForStudent,
  INITIAL_TUITION_RATES,
  isInvoiceApproachingDue,
  normalizePreBillingLeadDays,
  PRE_BILLING_LEAD_DAYS,
  resolveRateForDate,
  validateStudentDiscountInput,
} from '../engine/billingEngine';
import { maybeNotifyApproachingBilling } from '../lib/localNotifications';
import {
  buildTreasuryClosingDocId,
  buildValidatedPaymentPlan,
  computeNextSequentialCode,
  computePaymentCancellationPlan,
  computeRefundCreditSyncPlan,
  executeAtomicRefundPlan,
  findClosedTreasuryPeriodForDate,
  getMaxRefundableAmount,
  resolveTreasuryPeriodForDate,
  validateFamilyGroupedEntries,
  validatePaymentPromiseInput,
  type AllocationSelection,
} from '../engine/financeEngine';
import {
  computeNextExpectedAttendanceVersion,
  countActiveStudentsInGroup,
  findPotentialDuplicateStudent,
  getEffectiveGroupCapacity,
  INITIAL_GROUPS_SEED,
  isAbandonedProspectStage,
  isFutureAttendanceDate,
  planCapacityReductionCompaction,
  planGroupSeatsMigration,
  reconcileGroupCounts,
  reserveGroupSeatOptimistic,
  resolveScheduleForDate,
  resolveSessionForGroupDate,
  selectFreeSeatNumber,
  selectUnmarkedStudentsForSession,
  studentOccupiesGroupSeat,
  validateGroupPlacement,
  validateProspectStageTransition,
  verifyGroupSeatsConsistency,
} from '../engine/groupEngine';
import type {
  AcademicLevel,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceStatus,
  AuditLog,
  AuthorizedUser,
  BackupRecord,
  CashClosing,
  CenterSettings,
  ClosingScope,
  CourseSession,
  DeviceRecord,
  DiscountType,
  Expense,
  FinancialAdjustment,
  Group,
  GroupAssignment,
  GroupScheduleHistory,
  GroupSeat,
  Invoice,
  OfflineOperation,
  OtherRevenue,
  ParentReminder,
  Payment,
  PaymentAllocation,
  PaymentMethod,
  PaymentPromise,
  PaymentPromiseHistory,
  PaymentPromiseStatus,
  Prospect,
  ProspectFollowUp,
  ProspectStage,
  RateHistory,
  Refund,
  ReminderChannel,
  ReminderKind,
  SecurityPolicy,
  SessionStatus,
  Student,
  StudentCredit,
  StudentDiscount,
  StudentDiscountHistory,
  StudentStatus,
  TuitionRate,
  AbsenceNotification,
} from '../types/domain';
import { ACADEMIC_LEVELS } from '../types/domain';
import {
  buildAbsenceNotificationDraft,
  buildReminderSummaryFromNotification,
  canTransitionAbsenceNotificationStatus,
  findNotificationsToCancelAfterCorrection,
  makeAbsenceNotificationId,
  normalizeAbsenceNotificationConfig,
} from '../engine/absenceNotificationEngine';
import { formatCiPhoneForWhatsApp } from '../lib/whatsapp';

const TENANT_ID = 'cap_savoir';
const OWNER_EMAIL = 'mb853724@gmail.com';

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function makeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function normalizeName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizePhone(phone?: string): string {
  return (phone || '').replace(/\D+/g, '');
}

function defaultDeviceLabel(): string {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'Android CAP SAVOIR';
  if (/iphone|ipad/i.test(ua)) return 'iPhone / iPad CAP SAVOIR';
  if (/mac/i.test(ua)) return 'Mac CAP SAVOIR';
  if (/windows/i.test(ua)) return 'PC Windows CAP SAVOIR';
  return 'Navigateur CAP SAVOIR';
}

export interface RestoreComparisonSummary {
  envelope: BackupEnvelope;
  preRestoreBackupId?: string;
  insertedCount: number;
  updatedCount: number;
  skippedImmutableCount: number;
  totalStudentsAfter: number;
  totalPaymentsCashAfter: number;
}

export interface CapSavoirContextValue {
  // Auth & Security state
  user: User | null;
  userRole: 'owner' | 'staff';
  authLoading: boolean;
  authError: string | null;
  accessDeniedReason: string | null;
  deviceId: string | null;
  deviceSessionToken: string | null;
  deviceRevoked: boolean;
  deviceEnrollmentError: string | null;
  isOnline: boolean;
  firestoreReady: boolean;

  // PIN comfort lock
  pinConfig: PinConfigRecord | null;
  isPinLocked: boolean;
  unlockWithPin: (pin: string) => Promise<boolean>;
  configurePin: (pin: string, autoLockMinutes?: number) => Promise<void>;
  removePin: () => Promise<void>;
  lockAppNow: () => void;

  // Actions Auth & Security
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  enrollCurrentDevice: (customLabel?: string) => Promise<void>;
  revokeDevice: (targetDeviceId: string) => Promise<void>;
  cutAllSessionsGlobally: () => Promise<void>;
  addAuthorizedUser: (email: string, displayName: string, role: 'owner' | 'staff') => Promise<void>;
  toggleAuthorizedUserStatus: (email: string, nextStatus: 'active' | 'revoked') => Promise<void>;

  // Core data
  centerSettings: CenterSettings | null;
  securityPolicy: SecurityPolicy | null;
  authorizedUsers: AuthorizedUser[];
  devices: DeviceRecord[];
  tuitionRates: TuitionRate[];
  rateHistory: RateHistory[];
  students: Student[];
  groups: Group[];
  groupSeats: GroupSeat[];
  groupScheduleHistory: GroupScheduleHistory[];
  groupAssignments: GroupAssignment[];
  sessions: CourseSession[];
  attendances: AttendanceRecord[];
  attendanceCorrections: AttendanceCorrection[];
  invoices: Invoice[];
  payments: Payment[];
  paymentAllocations: PaymentAllocation[];
  studentCredits: StudentCredit[];
  refunds: Refund[];
  expenses: Expense[];
  otherRevenues: OtherRevenue[];
  financialAdjustments: FinancialAdjustment[];
  cashClosings: CashClosing[];
  prospects: Prospect[];
  prospectFollowUps: ProspectFollowUp[];
  parentReminders: ParentReminder[];
  absenceNotifications: AbsenceNotification[];
  paymentPromises: PaymentPromise[];
  paymentPromiseHistory: PaymentPromiseHistory[];
  studentDiscounts: StudentDiscount[];
  studentDiscountHistory: StudentDiscountHistory[];
  auditLogs: AuditLog[];
  backupRecords: BackupRecord[];

  // Offline Queue & Sync
  offlineQueue: OfflineOperation[];
  isSyncingQueue: boolean;
  pendingServerIds: Set<string>;
  syncOfflineQueue: () => Promise<void>;
  discardOfflineOperation: (operationId: string) => Promise<void>;
  resolveConflictWithOverwrite: (operationId: string) => Promise<void>;

  // Setup & Settings
  completeInitialSetup: (input: {
    centerName: string;
    tagline?: string;
    address?: string;
    phone?: string;
    email?: string;
    lateDays: number;
    suspensionDays: number;
    preBillingLeadDays?: number;
  }) => Promise<void>;
  updateCenterSettings: (input: Partial<CenterSettings>) => Promise<void>;
  updateTuitionRate: (input: {
    level: AcademicLevel;
    newAmount: number;
    effectiveFromDate: string;
    reason?: string;
  }) => Promise<void>;

  // Students
  createStudent: (input: {
    firstName: string;
    lastName: string;
    level: AcademicLevel;
    groupId: string;
    status: StudentStatus;
    enrollmentDate: string;
    courseStartDate: string;
    guardianName: string;
    guardianPhone: string;
    guardianRelation?: string;
    guardianEmail?: string;
    familyCode?: string;
    neighborhood?: string;
    phone?: string;
    sourceProspectId?: string;
    notes?: string;
    forceAllowDuplicate?: boolean;
    levelOverride?: boolean;
    capacityOverride?: boolean;
    overrideReason?: string;
  }) => Promise<Student>;
  updateStudent: (
    studentId: string,
    updates: Partial<Student>,
    groupTransferReason?: string,
    placementOverride?: {
      levelOverride?: boolean;
      capacityOverride?: boolean;
      overrideReason?: string;
    }
  ) => Promise<void>;
  recordStudentDeparture: (input: {
    studentId: string;
    effectiveDepartureDate: string;
    departureReason: string;
  }) => Promise<void>;
  toggleStudentArchive: (
    studentId: string,
    archive: boolean,
    placementOptions?: {
      targetGroupId?: string;
      levelOverride?: boolean;
      capacityOverride?: boolean;
      overrideReason?: string;
    }
  ) => Promise<void>;
  deleteTestStudentCascade: (studentId: string) => Promise<{ deletedCount: number }>;
  migrateGroupSeatsFromLegacy: () => Promise<{
    seatsWritten: number;
    studentsUpdated: number;
    groupsUpdated: number;
    overCapacityGroups: Array<{ groupId: string; code: string; occupied: number; capacity: number }>;
    studentsWithoutGroup: string[];
  }>;
  verifyGroupSeatsIntegrity: () => ReturnType<typeof verifyGroupSeatsConsistency>;

  // Billing Cycles & Pre-Billing Parent Signal
  lastBillingSignal: { count: number; date: string } | null;
  dismissBillingSignal: () => void;
  runBillingGenerationForAll: () => Promise<number>;

  // Groups & Sessions
  createGroup: (input: {
    code: string;
    name: string;
    levels: AcademicLevel[];
    capacity: number;
    room?: string;
    teacherName?: string;
    activeDays: number[];
    startTime: string;
    endTime: string;
    effectiveFromDate: string;
  }) => Promise<Group>;
  updateGroupSchedule: (input: {
    groupId: string;
    name?: string;
    levels?: AcademicLevel[];
    capacity: number;
    room?: string;
    teacherName?: string;
    activeDays: number[];
    startTime: string;
    endTime: string;
    effectiveFromDate: string;
    reason: string;
  }) => Promise<void>;
  ensureSessionsForRange: (dateStart: string, dateEnd: string) => Promise<number>;
  ensureSessionForDate: (groupId: string, date: string) => Promise<CourseSession>;
  updateSessionStatus: (input: {
    sessionId: string;
    status: SessionStatus;
    rescheduledToDate?: string;
    newStartTime?: string;
    newEndTime?: string;
    newRoom?: string;
    reason: string;
  }) => Promise<void>;
  recordCenterClosure: (input: {
    date: string;
    endDate?: string;
    reason: string;
  }) => Promise<number>;

  // Attendance
  markAttendance: (input: {
    sessionId: string;
    groupId: string;
    studentId: string;
    date: string;
    status: AttendanceStatus;
    note?: string;
    correctionReason?: string;
  }) => Promise<{ queuedOffline: boolean; notificationStatus?: 'prepared' | 'cancelled' | 'unchanged' | 'error' }>;
  markAllPresentForSession: (session: CourseSession) => Promise<{ count: number; queuedOffline: boolean }>;
  approveAbsenceNotification: (input: {
    notifId: string;
    messageBody: string;
    recipientName?: string;
    recipientPhone?: string;
  }) => Promise<void>;
  markAbsenceNotificationSent: (input: {
    notifId: string;
    messageBody?: string;
    recipientName?: string;
    recipientPhone?: string;
  }) => Promise<void>;
  markAbsenceNotificationError: (input: {
    notifId: string;
    errorMessage: string;
  }) => Promise<void>;
  retryAbsenceNotification: (input: {
    notifId: string;
    messageBody?: string;
    recipientName?: string;
    recipientPhone?: string;
  }) => Promise<void>;
  cancelAbsenceNotification: (input: {
    notifId: string;
    reason: string;
  }) => Promise<void>;

  // Finances
  recordPayment: (input: {
    studentId: string;
    cashReceived: number;
    creditToUse: number;
    allocations: AllocationSelection[];
    method: PaymentMethod;
    externalRef?: string;
    paperReceipt?: string;
    paymentDate: string;
    notes?: string;
  }) => Promise<{ payment: Payment; queuedOffline: boolean }>;
  recordFamilyGroupedPayment: (input: {
    entries: Array<{
      studentId: string;
      cashReceived: number;
      creditToUse: number;
      allocations: AllocationSelection[];
    }>;
    method: PaymentMethod;
    externalRef?: string;
    paperReceipt?: string;
    paymentDate: string;
    notes?: string;
  }) => Promise<{ payments: Payment[]; queuedOffline: boolean }>;
  recordParentReminder: (input: {
    studentId: string;
    invoiceIds?: string[];
    channel: ReminderChannel;
    kind: ReminderKind;
    summary: string;
  }) => Promise<ParentReminder>;
  createPaymentPromise: (input: {
    studentId: string;
    invoiceId?: string;
    promisedAmount: number;
    promisedDate: string;
    note?: string;
  }) => Promise<PaymentPromise>;
  updatePaymentPromise: (input: {
    promiseId: string;
    status?: PaymentPromiseStatus;
    promisedDate?: string;
    promisedAmount?: number;
    note?: string;
    statusNote?: string;
  }) => Promise<PaymentPromise>;
  saveStudentDiscount: (input: {
    studentId: string;
    discountType: DiscountType;
    value: number;
    isActive: boolean;
    effectiveFromDate: string;
    reason: string;
  }) => Promise<StudentDiscount>;
  incrementPaymentPrintCount: (paymentId: string) => Promise<void>;
  recordRefund: (input: {
    paymentId: string;
    amount: number;
    method: PaymentMethod;
    externalRef?: string;
    reason: string;
    refundDate: string;
  }) => Promise<Refund>;
  recordExpense: (input: {
    category: string;
    description: string;
    amount: number;
    method: PaymentMethod;
    externalRef?: string;
    expenseDate: string;
  }) => Promise<{ expense: Expense; queuedOffline: boolean }>;
  recordOtherRevenue: (input: {
    category: string;
    description: string;
    amount: number;
    method: PaymentMethod;
    externalRef?: string;
    revenueDate: string;
  }) => Promise<{ revenue: OtherRevenue; queuedOffline: boolean }>;
  createFinancialAdjustment: (input: {
    targetCollection: 'payments' | 'expenses' | 'otherRevenues';
    targetId: string;
    reason: string;
    postClosingConfirmed?: boolean;
  }) => Promise<void>;
  createCashClosing: (input: {
    closingDate: string;
    closingScope?: ClosingScope;
    periodKey?: string;
    periodStartDate?: string;
    periodEndDate?: string;
    totalInflows?: number;
    totalOutflows?: number;
    openingCashBalance: number;
    cashInflows: number;
    cashOutflows: number;
    theoreticalCashBalance: number;
    countedCashBalance: number;
    varianceJustification?: string;
    waveTotal: number;
    orangeTotal: number;
    mtnTotal: number;
    moovTotal?: number;
    transferTotal: number;
    checkTotal: number;
  }) => Promise<CashClosing>;

  // Prospects
  createProspect: (input: {
    firstName: string;
    lastName: string;
    phone: string;
    neighborhood?: string;
    targetLevel: AcademicLevel;
    acquisitionChannel: string;
    nextFollowUpDate?: string;
    notes?: string;
    forceAllowDuplicate?: boolean;
  }) => Promise<Prospect>;
  updateProspectStage: (input: {
    prospectId: string;
    stage: ProspectStage;
    lossReason?: string;
    nextFollowUpDate?: string;
  }) => Promise<void>;
  addProspectFollowUp: (input: {
    prospectId: string;
    contactDate: string;
    channel: string;
    summary: string;
    nextFollowUpDate?: string;
  }) => Promise<void>;
  convertProspectToStudent: (input: {
    prospectId: string;
    groupId: string;
    enrollmentDate: string;
    courseStartDate: string;
    guardianName: string;
    guardianPhone: string;
    guardianRelation?: string;
    status: StudentStatus;
    confirmHomonym?: boolean;
    homonymReason?: string;
    levelOverride?: boolean;
    capacityOverride?: boolean;
    overrideReason?: string;
  }) => Promise<Student>;

  // Backups & Restore
  driveTokenActive: boolean;
  driveBackups: DriveBackupFileMeta[];
  backupInProgress: boolean;
  backupAlertMessage: string | null;
  connectDriveAndRefresh: () => Promise<void>;
  runManualDriveBackup: () => Promise<BackupRecord>;
  downloadFullJsonBackup: () => Promise<void>;
  previewRestoreFromJson: (rawJson: string) => Promise<BackupEnvelope>;
  previewRestoreFromDriveFile: (fileId: string) => Promise<BackupEnvelope>;
  executeVerifiedRestore: (envelope: BackupEnvelope) => Promise<RestoreComparisonSummary>;
  purgeAllOwnerWrittenData: () => Promise<{ deletedCount: number; preservedImmutableCount: number }>;
}

const CapSavoirContext = createContext<CapSavoirContextValue | null>(null);

export const CapSavoirProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<'owner' | 'staff'>('staff');
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [accessDeniedReason, setAccessDeniedReason] = useState<string | null>(null);

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [deviceSessionToken, setDeviceSessionToken] = useState<string | null>(null);
  const [deviceRevoked, setDeviceRevoked] = useState(false);
  const [deviceEnrollmentError, setDeviceEnrollmentError] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [firestoreReady, setFirestoreReady] = useState(false);
  const [coreSnapshotsReady, setCoreSnapshotsReady] = useState(false);

  // PIN lock state
  const [pinConfig, setPinConfig] = useState<PinConfigRecord | null>(null);
  const [isPinLocked, setIsPinLocked] = useState(false);
  const [pinCryptoKey, setPinCryptoKey] = useState<CryptoKey | null>(null);

  // Collections state
  const [centerSettings, setCenterSettings] = useState<CenterSettings | null>(null);
  const [securityPolicy, setSecurityPolicy] = useState<SecurityPolicy | null>(null);
  const [authorizedUsers, setAuthorizedUsers] = useState<AuthorizedUser[]>([]);
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [tuitionRates, setTuitionRates] = useState<TuitionRate[]>([]);
  const [rateHistory, setRateHistory] = useState<RateHistory[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupSeats, setGroupSeats] = useState<GroupSeat[]>([]);
  const [groupScheduleHistory, setGroupScheduleHistory] = useState<GroupScheduleHistory[]>([]);
  const [groupAssignments, setGroupAssignments] = useState<GroupAssignment[]>([]);
  const [sessions, setSessions] = useState<CourseSession[]>([]);
  const [attendances, setAttendances] = useState<AttendanceRecord[]>([]);
  const [attendanceCorrections, setAttendanceCorrections] = useState<AttendanceCorrection[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentAllocations, setPaymentAllocations] = useState<PaymentAllocation[]>([]);
  const [studentCredits, setStudentCredits] = useState<StudentCredit[]>([]);
  const [refunds, setRefunds] = useState<Refund[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [otherRevenues, setOtherRevenues] = useState<OtherRevenue[]>([]);
  const [financialAdjustments, setFinancialAdjustments] = useState<FinancialAdjustment[]>([]);
  const [cashClosings, setCashClosings] = useState<CashClosing[]>([]);
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [prospectFollowUps, setProspectFollowUps] = useState<ProspectFollowUp[]>([]);
  const [parentReminders, setParentReminders] = useState<ParentReminder[]>([]);
  const [absenceNotifications, setAbsenceNotifications] = useState<AbsenceNotification[]>([]);
  const [paymentPromises, setPaymentPromises] = useState<PaymentPromise[]>([]);
  const [paymentPromiseHistory, setPaymentPromiseHistory] = useState<PaymentPromiseHistory[]>([]);
  const [studentDiscounts, setStudentDiscounts] = useState<StudentDiscount[]>([]);
  const [studentDiscountHistory, setStudentDiscountHistory] = useState<StudentDiscountHistory[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [backupRecords, setBackupRecords] = useState<BackupRecord[]>([]);

  // Offline Queue & Pending Server IDs
  const [offlineQueue, setOfflineQueue] = useState<OfflineOperation[]>([]);
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [pendingServerIds, setPendingServerIds] = useState<Set<string>>(new Set());
  const [optimisticPaymentSnapshots, setOptimisticPaymentSnapshots] = useState<
    Record<
      string,
      {
        payment: Payment;
        allocations: PaymentAllocation[];
        invoiceUpdates: Record<
          string,
          { amountPaid: number; remainingAmount: number; status: Invoice['status'] }
        >;
      }
    >
  >({});

  // Drive backup state
  const [driveTokenActive, setDriveTokenActive] = useState<boolean>(!!getCachedDriveToken());
  const [driveBackups, setDriveBackups] = useState<DriveBackupFileMeta[]>([]);
  const [backupInProgress, setBackupInProgress] = useState(false);
  const [lastBillingSignal, setLastBillingSignal] = useState<{ count: number; date: string } | null>(null);
  const dismissBillingSignal = useCallback(() => setLastBillingSignal(null), []);
  const autoBackupAttemptedTodayRef = useRef<string | null>(null);
  const initialBootstrapDoneRef = useRef<boolean>(false);
  const enrollInFlightRef = useRef<Promise<void> | null>(null);
  const deviceSessionTokenRef = useRef<string | null>(null);
  const bootstrapInFlightRef = useRef<Promise<void> | null>(null);
  const authSequenceRef = useRef<number>(0);
  const billingInFlightRef = useRef<boolean>(false);
  const devicesRef = useRef<DeviceRecord[]>([]);
  const securityPolicyRef = useRef<SecurityPolicy | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    deviceSessionTokenRef.current = deviceSessionToken;
  }, [deviceSessionToken]);

  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);

  useEffect(() => {
    securityPolicyRef.current = securityPolicy;
  }, [securityPolicy]);

  // Online/Offline listener
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load deviceId & PIN config
  useEffect(() => {
    (async () => {
      const id = await getOrCreateLocalDeviceId();
      setDeviceId(id);
      const cfg = await getPinConfig();
      setPinConfig(cfg);
      if (cfg?.enabled) {
        setIsPinLocked(true);
      }
      const ops = await listOfflineOperations(null);
      setOfflineQueue(ops);
    })();
  }, []);

  // Inactivity timer for PIN comfort lock
  useEffect(() => {
    if (!pinConfig?.enabled || isPinLocked) return;
    const lockMs = Math.max(1, pinConfig.autoLockMinutes || 5) * 60_000;
    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', markActivity, { passive: true });
    window.addEventListener('keydown', markActivity, { passive: true });
    const interval = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= lockMs) {
        setIsPinLocked(true);
        setPinCryptoKey(null);
      }
    }, 15_000);
    return () => {
      window.removeEventListener('pointerdown', markActivity);
      window.removeEventListener('keydown', markActivity);
      window.clearInterval(interval);
    };
  }, [pinConfig, isPinLocked]);

  // Helper to reload offline queue
  const refreshOfflineQueue = useCallback(async (key?: CryptoKey | null) => {
    const list = await listOfflineOperations(key ?? pinCryptoKey);
    setOfflineQueue(list);
  }, [pinCryptoKey]);

  // PIN methods
  const unlockWithPin = useCallback(
    async (pin: string): Promise<boolean> => {
      const key = await verifyAndUnlockPin(pin);
      if (!key) return false;
      setPinCryptoKey(key);
      setIsPinLocked(false);
      lastActivityRef.current = Date.now();
      await refreshOfflineQueue(key);
      return true;
    },
    [refreshOfflineQueue]
  );

  const configurePin = useCallback(async (pin: string, autoLockMinutes: number = 5) => {
    const key = await setLocalPin(pin, autoLockMinutes);
    const cfg = await getPinConfig();
    setPinConfig(cfg);
    setPinCryptoKey(key);
    setIsPinLocked(false);
    lastActivityRef.current = Date.now();
  }, []);

  const removePin = useCallback(async () => {
    await disableLocalPin();
    setPinConfig(null);
    setPinCryptoKey(null);
    setIsPinLocked(false);
  }, []);

  const lockAppNow = useCallback(() => {
    if (pinConfig?.enabled) {
      setIsPinLocked(true);
      setPinCryptoKey(null);
    }
  }, [pinConfig]);

  // Helper: write audit log safely
  const writeAuditLog = useCallback(
    async (params: {
      actionType: string;
      targetCollection: string;
      targetId: string;
      summary: string;
      details?: string;
    }) => {
      if (!user?.email || !deviceId) return;
      const logId = makeId('log');
      const payload = stripUndefined({
        tenantId: TENANT_ID,
        actionType: params.actionType,
        actorEmail: user.email.toLowerCase(),
        deviceId,
        targetCollection: params.targetCollection,
        targetId: params.targetId,
        summary: params.summary.slice(0, 235),
        details: params.details ? params.details.slice(0, 790) : undefined,
        createdAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'auditLogs', logId), payload);
    },
    [user, deviceId]
  );

  // Express Server Enrollment (dédupliqué pour éviter toute course critique entre useEffect et bootstrap)
  const enrollCurrentDevice = useCallback(
    async (customLabel?: string) => {
      if (!user || !deviceId) return;
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
      if (enrollInFlightRef.current && !customLabel) {
        return enrollInFlightRef.current;
      }

      const expectedUid = user.uid;
      const isSameSignedInUser = () =>
        Boolean(auth.currentUser && auth.currentUser.uid === expectedUid);

      const task = (async () => {
        const idToken = await user.getIdToken();
        if (!isSameSignedInUser()) return;

        const isOwnerAccount =
          userRole === 'owner' || (user.email || '').toLowerCase() === OWNER_EMAIL;
        const payload: Record<string, unknown> = {
          deviceId,
          label: customLabel || defaultDeviceLabel(),
        };
        if (isOwnerAccount) {
          payload.minAuthTimeSeconds = securityPolicyRef.current?.minAuthTimeSeconds || 0;
          payload.revokedDeviceIds = devicesRef.current
            .filter((d) => d.status === 'revoked')
            .map((d) => d.deviceId);
        }

        let res: Response;
        try {
          res = await fetch('/api/auth/device/enroll', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify(payload),
          });
        } catch (fetchErr) {
          if (!isSameSignedInUser()) return;
          if (!(fetchErr instanceof TypeError)) throw fetchErr;
          await new Promise((resolve) => setTimeout(resolve, 350));
          if (!isSameSignedInUser()) return;
          try {
            res = await fetch('/api/auth/device/enroll', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify(payload),
            });
          } catch {
            throw new Error(
              'Impossible de joindre le serveur pour vérifier cet appareil. Vérifiez votre connexion réseau et réessayez.'
            );
          }
        }

        if (!isSameSignedInUser()) return;

        if (res.status === 403) {
          const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
          if (body.code === 'DEVICE_REVOKED') {
            setDeviceRevoked(true);
            await purgeLocalVaultOnRevocation();
            clearCachedDriveToken();
            await signOut(auth);
            return;
          }
          throw new Error(body.error || 'Accès appareil refusé.');
        }

        if (res.status === 401) {
          const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
          if (body.code === 'SESSION_CUTOFF') {
            setAccessDeniedReason(body.error || 'Session coupée par le propriétaire.');
            await signOut(auth);
            return;
          }
          throw new Error(body.error || 'Session invalide.');
        }

        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `Erreur serveur (${res.status}) lors de l’enrôlement de l’appareil.`);
        }

        const data = (await res.json()) as {
          deviceId: string;
          sessionEpoch: number;
          deviceSessionToken: string;
        };

        if (!isSameSignedInUser()) return;

        // Register / update in Firestore devices/{deviceId} BEFORE any tenant data writes
        const deviceRef = doc(db, 'devices', deviceId);
        const nowAbidjan = getCurrentAbidjanDateTime();
        let existingSnap;
        try {
          existingSnap = await getDoc(deviceRef);
        } catch (err) {
          if (!isSameSignedInUser()) return;
          handleFirestoreError(err, OperationType.GET, `devices/${deviceId}`);
        }

        if (!isSameSignedInUser()) return;

        if (!existingSnap.exists()) {
          try {
            await setDoc(
              deviceRef,
              stripUndefined({
                tenantId: TENANT_ID,
                deviceId,
                label: customLabel || defaultDeviceLabel(),
                userAgent: navigator.userAgent.slice(0, 280),
                ownerUid: user.uid,
                ownerEmail: user.email!.toLowerCase(),
                status: 'active',
                sessionEpoch: data.sessionEpoch || 1,
                lastSeenAt: nowAbidjan,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.CREATE, `devices/${deviceId}`);
          }
        } else {
          const prev = existingSnap.data() as DeviceRecord;
          if (prev.status === 'revoked') {
            setDeviceRevoked(true);
            await purgeLocalVaultOnRevocation();
            clearCachedDriveToken();
            await signOut(auth);
            return;
          }
          try {
            await updateDoc(
              deviceRef,
              stripUndefined({
                label: customLabel || prev.label,
                lastSeenAt: nowAbidjan,
                updatedAt: serverTimestamp(),
              })
            );
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.UPDATE, `devices/${deviceId}`);
          }
        }

        if (!isSameSignedInUser()) return;
        deviceSessionTokenRef.current = data.deviceSessionToken;
        setDeviceSessionToken(data.deviceSessionToken);
        setDeviceEnrollmentError(null);
      })();

      const wrappedTask = (async () => {
        try {
          await task;
        } catch (err) {
          if (!isSameSignedInUser()) return;
          const msg = err instanceof Error ? err.message : String(err);
          setDeviceEnrollmentError(msg);
          throw err;
        }
      })();

      enrollInFlightRef.current = wrappedTask;
      try {
        await wrappedTask;
      } finally {
        if (enrollInFlightRef.current === wrappedTask) {
          enrollInFlightRef.current = null;
        }
      }
    },
    [user, userRole, deviceId]
  );

  // Garantit que l'appareil courant est enrôlé avant toute écriture Firestore critique
  const ensureDeviceRegisteredForWrite = useCallback(async (): Promise<void> => {
    if (!user || !deviceId) throw new Error('Non authentifié.');
    if (enrollInFlightRef.current) {
      await enrollInFlightRef.current;
    }
    const activeInFirestore = devicesRef.current.some(
      (d) => d.deviceId === deviceId && d.status === 'active'
    );
    const liveToken = deviceSessionTokenRef.current || deviceSessionToken;
    if (!liveToken || !activeInFirestore) {
      if (isOnline) {
        await enrollCurrentDevice();
      }
    }
  }, [user, deviceId, deviceSessionToken, isOnline, enrollCurrentDevice]);

  // Express Gate helper before critical server writes
  const verifyExpressGate = useCallback(async (): Promise<void> => {
    const liveToken = deviceSessionTokenRef.current || deviceSessionToken;
    if (!user || !liveToken) return;
    const idToken = await user.getIdToken();
    const res = await fetch('/api/operations/authorize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
        'X-Device-Session': liveToken,
      },
      body: JSON.stringify({ deviceId }),
    });
    if (res.status === 403 || res.status === 401) {
      const err = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (err.code === 'DEVICE_REVOKED') {
        setDeviceRevoked(true);
        await purgeLocalVaultOnRevocation();
        clearCachedDriveToken();
        await signOut(auth);
      }
      throw new Error(err.error || 'Autorisation serveur refusée.');
    }
    if (!res.ok) {
      throw new Error('Serveur de contrôle inaccessible.');
    }
  }, [user, deviceSessionToken, deviceId]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      const seq = ++authSequenceRef.current;
      setAuthError(null);
      if (!firebaseUser) {
        initialBootstrapDoneRef.current = false;
        setUser(null);
        setUserRole('staff');
        deviceSessionTokenRef.current = null;
        setDeviceSessionToken(null);
        setFirestoreReady(false);
        setAuthLoading(false);
        return;
      }

      const isCurrentAuthUser = () =>
        authSequenceRef.current === seq &&
        Boolean(auth.currentUser && auth.currentUser.uid === firebaseUser.uid);

      const email = (firebaseUser.email || '').toLowerCase();
      if (!firebaseUser.emailVerified) {
        setAccessDeniedReason('Votre adresse Google doit être vérifiée pour accéder à CAP SAVOIR MANAGER.');
        await signOut(auth);
        if (authSequenceRef.current === seq) {
          setAuthLoading(false);
        }
        return;
      }

      let resolvedRole: 'owner' | 'staff' = email === OWNER_EMAIL ? 'owner' : 'staff';

      // Check Firestore whitelist if not primary owner
      if (email !== OWNER_EMAIL) {
        try {
          const authUserSnap = await getDoc(doc(db, 'authorizedUsers', email));
          if (!isCurrentAuthUser()) return;
          if (!authUserSnap.exists() || (authUserSnap.data() as AuthorizedUser).status !== 'active') {
            setAccessDeniedReason(
              `Accès refusé : le compte ${email} n'est pas autorisé par le propriétaire (${OWNER_EMAIL}).`
            );
            await signOut(auth);
            if (authSequenceRef.current === seq) {
              setAuthLoading(false);
            }
            return;
          }
          resolvedRole = (authUserSnap.data() as AuthorizedUser).role === 'owner' ? 'owner' : 'staff';
        } catch {
          if (!isCurrentAuthUser()) return;
          setAccessDeniedReason(`Accès refusé : compte non autorisé (${email}).`);
          await signOut(auth);
          if (authSequenceRef.current === seq) {
            setAuthLoading(false);
          }
          return;
        }
      }

      // Check minAuthTime cutoff
      try {
        const secSnap = await getDoc(doc(db, 'settings', 'security'));
        if (!isCurrentAuthUser()) return;
        if (secSnap.exists()) {
          const pol = secSnap.data() as SecurityPolicy;
          const tokenRes = await firebaseUser.getIdTokenResult();
          if (!isCurrentAuthUser()) return;
          const authTimeSec = Math.floor(new Date(tokenRes.authTime).getTime() / 1000);
          if (authTimeSec < pol.minAuthTimeSeconds) {
            setAccessDeniedReason(
              'Votre session a été coupée suite à une révocation d’urgence. Veuillez vous reconnecter avec Google.'
            );
            await signOut(auth);
            if (authSequenceRef.current === seq) {
              setAuthLoading(false);
            }
            return;
          }
        }
      } catch {
        // Offline or security doc not yet seeded
      }

      if (!isCurrentAuthUser()) return;

      setAccessDeniedReason(null);
      setUserRole(resolvedRole);
      setUser(firebaseUser);
      setFirestoreReady(true);
      setAuthLoading(false);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void testFirestoreConnection();
      }
    });
    return () => unsub();
  }, []);

  // Enroll device automatically once user + deviceId ready & online
  useEffect(() => {
    if (!user || !deviceId || !isOnline || deviceRevoked) return;
    if (deviceSessionToken) return;
    if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
    enrollCurrentDevice().catch((err) => {
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
      const msg = err instanceof Error ? err.message : String(err);
      setDeviceEnrollmentError(msg);
      console.error('Device enrollment error:', err);
    });
  }, [user, deviceId, isOnline, deviceRevoked, deviceSessionToken, enrollCurrentDevice]);

  // Réconciliation atomique des compteurs activeStudentCount depuis les données Firestore fraîches (owner uniquement)
  const reconcileGroupCountersFromFirestore = useCallback(
    async (options?: { logAudit?: boolean }): Promise<number> => {
      if (!user || !deviceId || !auth.currentUser || auth.currentUser.uid !== user.uid) return 0;
      const expectedUid = user.uid;
      const expectedSeq = authSequenceRef.current;
      const isSameSignedInUser = () =>
        authSequenceRef.current === expectedSeq &&
        Boolean(auth.currentUser && auth.currentUser.uid === expectedUid);

      const isOwnerAccount =
        userRole === 'owner' || (user.email || '').toLowerCase() === OWNER_EMAIL;
      if (!isOwnerAccount) return 0;

      let groupsSnap;
      try {
        groupsSnap = await getDocs(
          query(collection(db, 'groups'), where('tenantId', '==', TENANT_ID))
        );
      } catch (err) {
        if (!isSameSignedInUser()) return 0;
        handleFirestoreError(err, OperationType.LIST, 'groups');
      }

      if (!isSameSignedInUser()) return 0;

      let studentsSnap;
      try {
        studentsSnap = await getDocs(
          query(collection(db, 'students'), where('tenantId', '==', TENANT_ID))
        );
      } catch (err) {
        if (!isSameSignedInUser()) return 0;
        handleFirestoreError(err, OperationType.LIST, 'students');
      }

      if (!isSameSignedInUser()) return 0;

      const freshGroups = groupsSnap.docs.map((d) => ({ ...(d.data() as Group), id: d.id }));
      const freshStudents = studentsSnap.docs.map((d) => ({ ...(d.data() as Student), id: d.id }));
      const itemsToUpdate = reconcileGroupCounts(freshGroups, freshStudents).filter(
        (item) => item.needsUpdate
      );
      if (itemsToUpdate.length === 0) return 0;

      for (let i = 0; i < itemsToUpdate.length; i += 400) {
        if (!isSameSignedInUser()) return 0;
        const chunk = itemsToUpdate.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.update(doc(db, 'groups', item.groupId), {
            activeStudentCount: item.computedCount,
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }
        try {
          await batch.commit();
        } catch (err) {
          if (!isSameSignedInUser()) return 0;
          handleFirestoreError(
            err,
            OperationType.UPDATE,
            `groups/${chunk.map((c) => c.groupId).join(',')}`
          );
        }
      }

      if (!isSameSignedInUser()) return 0;

      if (options?.logAudit) {
        await writeAuditLog({
          actionType: 'RECONCILE_GROUP_COUNTERS',
          targetCollection: 'groups',
          targetId: 'batch',
          summary: `Réconciliation compteurs groupes (${itemsToUpdate.length} groupe(s) synchronisé(s))`,
          details: itemsToUpdate
            .map((i) => `${i.code}: ${i.previousCount ?? 'absent'} -> ${i.computedCount}`)
            .join(' | '),
        });
      }
      return itemsToUpdate.length;
    },
    [user, deviceId, userRole, writeAuditLog]
  );

  const verifyGroupSeatsIntegrity = useCallback(() => {
    return verifyGroupSeatsConsistency({
      groups,
      students,
      seats: groupSeats,
    });
  }, [groups, students, groupSeats]);

  const migrateGroupSeatsFromLegacy = useCallback(async () => {
    if (!user || !deviceId || !auth.currentUser) {
      throw new Error('Non authentifié.');
    }
    const isOwnerAccount =
      userRole === 'owner' || (user.email || '').toLowerCase() === OWNER_EMAIL;
    if (!isOwnerAccount) {
      throw new Error('Action strictement réservée au propriétaire (owner).');
    }
    await ensureDeviceRegisteredForWrite();

    const [groupsSnap, studentsSnap, seatsSnap] = await Promise.all([
      getDocs(query(collection(db, 'groups'), where('tenantId', '==', TENANT_ID))),
      getDocs(query(collection(db, 'students'), where('tenantId', '==', TENANT_ID))),
      getDocs(query(collection(db, 'groupSeats'), where('tenantId', '==', TENANT_ID))),
    ]);

    const freshGroups = groupsSnap.docs.map((d) => ({ ...(d.data() as Group), id: d.id }));
    const freshStudents = studentsSnap.docs.map((d) => ({ ...(d.data() as Student), id: d.id }));
    const freshSeats = seatsSnap.docs.map((d) => ({ ...(d.data() as GroupSeat), id: d.id }));

    const plan = planGroupSeatsMigration({
      groups: freshGroups,
      students: freshStudents,
      existingSeats: freshSeats,
      overrideAuthorizedBy: user.email!.toLowerCase(),
    });

    const studentMap = new Map(freshStudents.map((s) => [s.id, s]));
    const seatById = new Map(freshSeats.map((s) => [s.id, s]));
    const studentUpdatesById = new Map(plan.studentUpdates.map((u) => [u.studentId, u]));
    const seatWritesByStudentId = new Map<string, (typeof plan.seatsToWrite)[number]>();
    const releaseSeats: Array<(typeof plan.seatsToWrite)[number]> = [];

    for (const sw of plan.seatsToWrite) {
      if (sw.occupied && sw.studentId) {
        seatWritesByStudentId.set(sw.studentId, sw);
      } else {
        releaseSeats.push(sw);
      }
    }

    // 1. Pair each student update with its seat in its own atomic transaction (bijection safe)
    const studentIdsToProcess = new Set<string>([
      ...studentUpdatesById.keys(),
      ...seatWritesByStudentId.keys(),
    ]);

    let seatsWritten = 0;
    let studentsUpdated = 0;

    for (const stuId of studentIdsToProcess) {
      const stu = studentMap.get(stuId);
      if (!stu) continue;
      const stuUpd = studentUpdatesById.get(stuId);
      const seatWrite = seatWritesByStudentId.get(stuId);
      const targetSeatId = stuUpd ? stuUpd.seatId : seatWrite?.seatId || stu.seatId || '';
      const targetSeatNum = stuUpd ? stuUpd.seatNumber : seatWrite?.seatNumber ?? stu.seatNumber ?? 0;

      await runTransaction(db, async (tx) => {
        const stuRef = doc(db, 'students', stuId);
        const stuSnap = await tx.get(stuRef);
        if (!stuSnap.exists()) return;
        const liveStu = stuSnap.data() as Student;

        const targetSeatRef = targetSeatId ? doc(db, 'groupSeats', targetSeatId) : null;
        const targetSeatSnap = targetSeatRef ? await tx.get(targetSeatRef) : null;
        const oldSeatRef =
          liveStu.seatId && liveStu.seatId !== targetSeatId
            ? doc(db, 'groupSeats', liveStu.seatId)
            : null;
        const oldSeatSnap = oldSeatRef ? await tx.get(oldSeatRef) : null;

        if (oldSeatRef && oldSeatSnap?.exists()) {
          const oldSeat = oldSeatSnap.data() as GroupSeat;
          if (oldSeat.occupied && oldSeat.studentId === stuId) {
            tx.set(oldSeatRef, {
              tenantId: TENANT_ID,
              groupId: oldSeat.groupId,
              seatNumber: oldSeat.seatNumber,
              occupied: false,
              studentId: '',
              isOverrideSeat: false,
              deviceId,
              createdAt: (oldSeatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            seatsWritten += 1;
          }
        }

        if (targetSeatRef && seatWrite) {
          tx.set(
            targetSeatRef,
            stripUndefined({
              tenantId: TENANT_ID,
              groupId: seatWrite.groupId,
              seatNumber: seatWrite.seatNumber,
              occupied: true,
              studentId: stuId,
              isOverrideSeat: seatWrite.isOverrideSeat,
              capacityOverrideReason: seatWrite.isOverrideSeat
                ? seatWrite.capacityOverrideReason
                : undefined,
              overrideAuthorizedBy: seatWrite.isOverrideSeat
                ? seatWrite.overrideAuthorizedBy
                : undefined,
              deviceId,
              createdAt: targetSeatSnap?.exists()
                ? (targetSeatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                : serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
          seatsWritten += 1;
        }

        if (stuUpd) {
          tx.update(stuRef, {
            seatId: targetSeatId,
            seatNumber: targetSeatNum,
            deviceId,
            updatedAt: serverTimestamp(),
          });
          studentsUpdated += 1;
        }
      });
    }

    // 2. Release orphaned occupied seats
    for (const rel of releaseSeats) {
      const existingSeat = seatById.get(rel.seatId);
      if (!existingSeat) continue;
      const seatRef = doc(db, 'groupSeats', rel.seatId);
      const seatSnap = await getDoc(seatRef);
      if (!seatSnap.exists()) continue;
      await setDoc(seatRef, {
        tenantId: TENANT_ID,
        groupId: rel.groupId,
        seatNumber: rel.seatNumber,
        occupied: false,
        studentId: '',
        isOverrideSeat: false,
        deviceId,
        createdAt: (seatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      seatsWritten += 1;
    }

    // 3. Synchronize group counters
    for (const gUpd of plan.groupCountUpdates) {
      await updateDoc(doc(db, 'groups', gUpd.groupId), {
        activeStudentCount: gUpd.activeStudentCount,
        deviceId,
        updatedAt: serverTimestamp(),
      });
    }

    await writeAuditLog({
      actionType: 'MIGRATE_GROUP_SEATS',
      targetCollection: 'groupSeats',
      targetId: 'batch',
      summary: `Migration groupSeats : ${seatsWritten} place(s), ${studentsUpdated} élève(s), ${plan.groupCountUpdates.length} groupe(s)`,
    });

    return {
      seatsWritten,
      studentsUpdated,
      groupsUpdated: plan.groupCountUpdates.length,
      overCapacityGroups: plan.overCapacityGroups,
      studentsWithoutGroup: plan.studentsWithoutGroup,
    };
  }, [user, userRole, deviceId, ensureDeviceRegisteredForWrite, writeAuditLog]);

  // First-run automatic seed of SecurityPolicy, Owner AuthorizedUser, G1/G2/G3, TuitionRates (when clean DB)
  const ensureInitialBootstrap = useCallback(
    async (options?: { throwOnError?: boolean }) => {
      if (!user || !deviceId) return;
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
      if (initialBootstrapDoneRef.current) return;
      if (bootstrapInFlightRef.current) {
        return bootstrapInFlightRef.current;
      }

      const expectedUid = user.uid;
      const expectedSeq = authSequenceRef.current;
      const isSameSignedInUser = () =>
        authSequenceRef.current === expectedSeq &&
        Boolean(auth.currentUser && auth.currentUser.uid === expectedUid);

      const email = (user.email || '').toLowerCase();
      if (email !== OWNER_EMAIL) {
        if (userRole === 'owner') {
          try {
            await enrollCurrentDevice();
            if (!isSameSignedInUser()) return;
            await reconcileGroupCountersFromFirestore({ logAudit: false });
            if (!isSameSignedInUser()) return;
            initialBootstrapDoneRef.current = true;
          } catch (err) {
            if (!isSameSignedInUser()) return;
            console.error('Co-owner bootstrap warning:', err);
          }
        }
        return;
      }

      const task = (async () => {
        // 1. Ensure device doc exists FIRST (required by isActiveDevice() in rules)
        await enrollCurrentDevice();
        if (!isSameSignedInUser()) return;

        let deviceSnap;
        try {
          deviceSnap = await getDoc(doc(db, 'devices', deviceId));
        } catch (err) {
          if (!isSameSignedInUser()) return;
          handleFirestoreError(err, OperationType.GET, `devices/${deviceId}`);
        }
        if (!isSameSignedInUser()) return;
        if (!deviceSnap.exists()) {
          throw new Error("L'enregistrement de cet appareil dans Firestore n'a pas pu être confirmé.");
        }
        if ((deviceSnap.data() as DeviceRecord).status === 'revoked') {
          setDeviceRevoked(true);
          await purgeLocalVaultOnRevocation();
          await signOut(auth);
          throw new Error('Cet appareil est révoqué.');
        }

        const today = getCurrentAbidjanDate();

        // 2. Security Policy
        if (!isSameSignedInUser()) return;
        const secRef = doc(db, 'settings', 'security');
        let secSnap;
        try {
          secSnap = await getDoc(secRef);
        } catch (err) {
          if (!isSameSignedInUser()) return;
          handleFirestoreError(err, OperationType.GET, 'settings/security');
        }
        if (!isSameSignedInUser()) return;
        if (!secSnap.exists()) {
          try {
            await setDoc(secRef, {
              tenantId: TENANT_ID,
              ownerEmail: OWNER_EMAIL,
              minAuthTimeSeconds: 0,
              updatedBy: email,
              deviceId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.CREATE, 'settings/security');
          }
        }

        // 3. Owner AuthorizedUser
        if (!isSameSignedInUser()) return;
        const ownerRef = doc(db, 'authorizedUsers', OWNER_EMAIL);
        let ownerSnap;
        try {
          ownerSnap = await getDoc(ownerRef);
        } catch (err) {
          if (!isSameSignedInUser()) return;
          handleFirestoreError(err, OperationType.GET, `authorizedUsers/${OWNER_EMAIL}`);
        }
        if (!isSameSignedInUser()) return;
        if (!ownerSnap.exists()) {
          const safeDisplayName =
            (user.displayName || 'Propriétaire CAP SAVOIR').trim().slice(0, 120) ||
            'Propriétaire CAP SAVOIR';
          try {
            await setDoc(ownerRef, {
              tenantId: TENANT_ID,
              email: OWNER_EMAIL,
              displayName: safeDisplayName,
              role: 'owner',
              status: 'active',
              addedBy: OWNER_EMAIL,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.CREATE, `authorizedUsers/${OWNER_EMAIL}`);
          }
        }

        // 4. Seed initial 9 TuitionRates if missing
        for (const lvl of ACADEMIC_LEVELS) {
          if (!isSameSignedInUser()) return;
          const rateId = `rate_${lvl}`;
          const rateRef = doc(db, 'tuitionRates', rateId);
          let rateSnap;
          try {
            rateSnap = await getDoc(rateRef);
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.GET, `tuitionRates/${rateId}`);
          }
          if (!isSameSignedInUser()) return;
          if (!rateSnap.exists()) {
            try {
              await setDoc(rateRef, {
                tenantId: TENANT_ID,
                level: lvl,
                monthlyAmount: INITIAL_TUITION_RATES[lvl],
                effectiveFromDate: today,
                updatedBy: email,
                deviceId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              if (!isSameSignedInUser()) return;
              handleFirestoreError(err, OperationType.CREATE, `tuitionRates/${rateId}`);
            }
          }
        }

        // 5. Seed G1, G2, G3 + initial groupScheduleHistory if missing
        for (const seed of INITIAL_GROUPS_SEED) {
          if (!isSameSignedInUser()) return;
          const grpRef = doc(db, 'groups', seed.id);
          let grpSnap;
          try {
            grpSnap = await getDoc(grpRef);
          } catch (err) {
            if (!isSameSignedInUser()) return;
            handleFirestoreError(err, OperationType.GET, `groups/${seed.id}`);
          }
          if (!isSameSignedInUser()) return;
          if (!grpSnap.exists()) {
            try {
              await setDoc(grpRef, {
                tenantId: TENANT_ID,
                code: seed.code,
                name: seed.name,
                levels: seed.levels,
                capacity: seed.capacity,
                activeStudentCount: 0,
                room: seed.room,
                activeDays: seed.activeDays,
                startTime: seed.startTime,
                endTime: seed.endTime,
                effectiveFromDate: today,
                isArchived: false,
                deviceId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              if (!isSameSignedInUser()) return;
              handleFirestoreError(err, OperationType.CREATE, `groups/${seed.id}`);
            }
            if (!isSameSignedInUser()) return;
            const gshId = `gsh_init_${seed.code}`;
            const gshRef = doc(db, 'groupScheduleHistory', gshId);
            let gshSnap;
            try {
              gshSnap = await getDoc(gshRef);
            } catch (err) {
              if (!isSameSignedInUser()) return;
              handleFirestoreError(err, OperationType.GET, `groupScheduleHistory/${gshId}`);
            }
            if (!isSameSignedInUser()) return;
            if (!gshSnap.exists()) {
              try {
                await setDoc(gshRef, {
                  tenantId: TENANT_ID,
                  groupId: seed.id,
                  groupCode: seed.code,
                  days: seed.activeDays,
                  startTime: seed.startTime,
                  endTime: seed.endTime,
                  capacity: seed.capacity,
                  room: seed.room,
                  effectiveFromDate: today,
                  reason: 'Configuration initiale automatique CAP SAVOIR',
                  changedBy: email,
                  deviceId,
                  createdAt: serverTimestamp(),
                });
              } catch (err) {
                if (!isSameSignedInUser()) return;
                handleFirestoreError(err, OperationType.CREATE, `groupScheduleHistory/${gshId}`);
              }
            }
          }
        }

        // 6. Réconcilier automatiquement les éventuels groupes historiques sans activeStudentCount ou désynchronisés
        if (!isSameSignedInUser()) return;
        await reconcileGroupCountersFromFirestore({ logAudit: false });

        if (!isSameSignedInUser()) return;
        initialBootstrapDoneRef.current = true;
      })();

      bootstrapInFlightRef.current = task;
      try {
        await task;
      } catch (err) {
        initialBootstrapDoneRef.current = false;
        if (!isSameSignedInUser()) return;
        console.error('Initial bootstrap warning:', err);
        if (options?.throwOnError) {
          throw err;
        }
      } finally {
        if (bootstrapInFlightRef.current === task) {
          bootstrapInFlightRef.current = null;
        }
      }
    },
    [user, userRole, deviceId, enrollCurrentDevice, reconcileGroupCountersFromFirestore]
  );

  useEffect(() => {
    if (user && deviceId && firestoreReady && isOnline) {
      ensureInitialBootstrap();
    }
  }, [user, deviceId, firestoreReady, isOnline, ensureInitialBootstrap]);

  // Firestore real-time subscriptions (strictly filtered by tenantId == 'cap_savoir')
  useEffect(() => {
    setCoreSnapshotsReady(false);
    if (!user || !firestoreReady || !auth.currentUser || auth.currentUser.uid !== user.uid) return;

    const unsubs: Unsubscribe[] = [];
    const pendingByCollection = new Map<string, Set<string>>();
    const loadedSnapshotKeys = new Set<string>();
    const requiredCoreKeys = [
      'settings/center',
      'devices',
      'tuitionRates',
      'rateHistory',
      'students',
      'invoices',
      'paymentAllocations',
      'studentDiscounts',
    ];

    const markSnapshotLoaded = (key: string) => {
      if (!loadedSnapshotKeys.has(key)) {
        loadedSnapshotKeys.add(key);
        if (requiredCoreKeys.every((reqKey) => loadedSnapshotKeys.has(reqKey))) {
          setCoreSnapshotsReady(true);
        }
      }
    };

    const recomputePending = () => {
      const merged = new Set<string>();
      for (const s of pendingByCollection.values()) {
        for (const id of s) merged.add(id);
      }
      setPendingServerIds(merged);
    };

    const subscribeCol = <T extends { id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>
    ) => {
      const q = query(collection(db, colName), where('tenantId', '==', TENANT_ID));
      const u = onSnapshot(
        q,
        { includeMetadataChanges: true },
        (snap) => {
          const items: T[] = [];
          const colPending = new Set<string>();
          snap.forEach((d) => {
            if (d.metadata.hasPendingWrites) {
              colPending.add(d.id);
            }
            items.push({ ...(d.data() as T), id: d.id });
          });
          pendingByCollection.set(colName, colPending);
          recomputePending();
          setter(items);
          markSnapshotLoaded(colName);
        },
        (err) => {
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            console.warn(`Firestore permission denied on list "${colName}" for ${user.email || user.uid}`);
            void (async () => {
              try {
                const secSnap = await getDoc(doc(db, 'settings', 'security'));
                if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
                if (secSnap.exists()) {
                  const pol = secSnap.data() as SecurityPolicy;
                  const tokenRes = await auth.currentUser.getIdTokenResult();
                  if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
                  const authTimeSec = Math.floor(new Date(tokenRes.authTime).getTime() / 1000);
                  if (authTimeSec < pol.minAuthTimeSeconds) {
                    setAccessDeniedReason(
                      'Votre session a été coupée suite à une révocation d’urgence. Veuillez vous reconnecter avec Google.'
                    );
                    await signOut(auth);
                  }
                }
              } catch {
                // Ne pas masquer le code permission-denied initial
              }
            })();
            markSnapshotLoaded(colName);
            return;
          }
          try {
            handleFirestoreError(err, OperationType.LIST, colName);
          } catch {
            // Erreur déjà journalisée par handleFirestoreError sans crash du listener
          }
        }
      );
      unsubs.push(u);
    };

    // Singletons
    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'center'),
        (snap) => {
          setCenterSettings(snap.exists() ? ({ ...(snap.data() as CenterSettings), id: snap.id }) : null);
          markSnapshotLoaded('settings/center');
        },
        (err) => {
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
          const code = (err as { code?: string })?.code;
          if (code === 'permission-denied') {
            console.warn('Firestore permission denied on get "settings/center"');
            markSnapshotLoaded('settings/center');
            return;
          }
          try {
            handleFirestoreError(err, OperationType.GET, 'settings/center');
          } catch {
            // Déjà journalisé
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'settings', 'security'),
        (snap) => {
          const pol = snap.exists() ? ({ ...(snap.data() as SecurityPolicy), id: snap.id }) : null;
          setSecurityPolicy(pol);
          if (pol && pol.minAuthTimeSeconds > 0 && auth.currentUser && auth.currentUser.uid === user.uid) {
            void auth.currentUser
              .getIdTokenResult()
              .then((tokenRes) => {
                if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
                const authTimeSec = Math.floor(new Date(tokenRes.authTime).getTime() / 1000);
                if (authTimeSec < pol.minAuthTimeSeconds) {
                  setAccessDeniedReason(
                    'Votre session a été coupée suite à une révocation d’urgence. Veuillez vous reconnecter avec Google.'
                  );
                  return signOut(auth);
                }
              })
              .catch(() => {});
          }
        },
        (err) => {
          if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
          try {
            handleFirestoreError(err, OperationType.GET, 'settings/security');
          } catch {
            // Déjà journalisé
          }
        }
      )
    );

    if (userRole === 'owner') {
      subscribeCol<AuthorizedUser>('authorizedUsers', setAuthorizedUsers);
      subscribeCol<DeviceRecord>('devices', setDevices);
    } else {
      const userEmail = (user.email || '').toLowerCase();
      if (userEmail) {
        unsubs.push(
          onSnapshot(
            doc(db, 'authorizedUsers', userEmail),
            (snap) => {
              if (!snap.exists()) {
                setAuthorizedUsers([]);
                return;
              }
              const data = { ...(snap.data() as AuthorizedUser), id: snap.id };
              setAuthorizedUsers([data]);
              if (data.status === 'revoked') {
                setAccessDeniedReason('Votre accès a été révoqué par le propriétaire.');
                signOut(auth).catch(() => {});
              }
            },
            (err) => {
              if (!auth.currentUser) return;
              handleFirestoreError(err, OperationType.GET, `authorizedUsers/${userEmail}`);
            }
          )
        );
      }
      if (deviceId) {
        unsubs.push(
          onSnapshot(
            doc(db, 'devices', deviceId),
            (snap) => {
              setDevices(snap.exists() ? [{ ...(snap.data() as DeviceRecord), id: snap.id }] : []);
              markSnapshotLoaded('devices');
            },
            (err) => {
              if (!auth.currentUser) return;
              handleFirestoreError(err, OperationType.GET, `devices/${deviceId}`);
            }
          )
        );
      } else {
        markSnapshotLoaded('devices');
      }
    }
    subscribeCol<TuitionRate>('tuitionRates', setTuitionRates);
    subscribeCol<RateHistory>('rateHistory', setRateHistory);
    subscribeCol<Student>('students', setStudents);
    subscribeCol<Group>('groups', setGroups);
    subscribeCol<GroupSeat>('groupSeats', setGroupSeats);
    subscribeCol<GroupScheduleHistory>('groupScheduleHistory', setGroupScheduleHistory);
    subscribeCol<GroupAssignment>('groupAssignments', setGroupAssignments);
    subscribeCol<CourseSession>('sessions', setSessions);
    subscribeCol<AttendanceRecord>('attendances', setAttendances);
    subscribeCol<AttendanceCorrection>('attendanceCorrections', setAttendanceCorrections);
    subscribeCol<Invoice>('invoices', setInvoices);
    subscribeCol<Payment>('payments', setPayments);
    subscribeCol<PaymentAllocation>('paymentAllocations', setPaymentAllocations);
    subscribeCol<StudentCredit>('studentCredits', setStudentCredits);
    subscribeCol<Refund>('refunds', setRefunds);
    subscribeCol<Expense>('expenses', setExpenses);
    subscribeCol<OtherRevenue>('otherRevenues', setOtherRevenues);
    subscribeCol<FinancialAdjustment>('financialAdjustments', setFinancialAdjustments);
    subscribeCol<CashClosing>('cashClosings', setCashClosings);
    subscribeCol<Prospect>('prospects', setProspects);
    subscribeCol<ProspectFollowUp>('prospectFollowUps', setProspectFollowUps);
    subscribeCol<ParentReminder>('parentReminders', setParentReminders);
    subscribeCol<AbsenceNotification>('absenceNotifications', setAbsenceNotifications);
    subscribeCol<PaymentPromise>('paymentPromises', setPaymentPromises);
    subscribeCol<PaymentPromiseHistory>('paymentPromiseHistory', setPaymentPromiseHistory);
    subscribeCol<StudentDiscount>('studentDiscounts', setStudentDiscounts);
    subscribeCol<StudentDiscountHistory>('studentDiscountHistory', setStudentDiscountHistory);
    subscribeCol<AuditLog>('auditLogs', setAuditLogs);
    subscribeCol<BackupRecord>('backupRecords', setBackupRecords);

    return () => {
      setCoreSnapshotsReady(false);
      unsubs.forEach((u) => u());
    };
  }, [user, userRole, deviceId, firestoreReady]);

  // Monitor devices collection for real-time revocation of CURRENT device
  useEffect(() => {
    if (!deviceId || devices.length === 0) return;
    const current = devices.find((d) => d.deviceId === deviceId);
    if (current && current.status === 'revoked') {
      setDeviceRevoked(true);
      purgeLocalVaultOnRevocation()
        .then(() => {
          clearCachedDriveToken();
          return signOut(auth);
        })
        .catch(() => {});
    }
  }, [deviceId, devices]);

  // Monitor authorizedUsers whitelist & sync to Express (owner only)
  useEffect(() => {
    if (!user || userRole !== 'owner' || !deviceSessionToken || authorizedUsers.length === 0) return;
    const activeEmails = authorizedUsers.filter((u) => u.status === 'active').map((u) => u.email);
    user
      .getIdToken()
      .then((idToken) =>
        fetch('/api/auth/users/sync-whitelist', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-Device-Session': deviceSessionToken,
          },
          body: JSON.stringify({ activeEmails }),
        })
      )
      .catch(() => {});
  }, [user, userRole, deviceSessionToken, authorizedUsers]);

  // Google Sign-In / Sign-Out
  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    setAccessDeniedReason(null);
    setDeviceRevoked(false);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Échec de connexion Google.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const signOutUser = useCallback(async () => {
    clearCachedDriveToken();
    setDriveTokenActive(false);
    setDeviceSessionToken(null);
    await signOut(auth);
  }, []);

  // Revoke another (or current) device (auditLog atomique dans le même batch pour rester valide en auto-révocation)
  const revokeDevice = useCallback(
    async (targetDeviceId: string) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const nowAbidjan = getCurrentAbidjanDateTime();
      if (deviceSessionToken && isOnline) {
        const idToken = await user.getIdToken();
        await fetch('/api/auth/device/revoke', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
            'X-Device-Session': deviceSessionToken,
          },
          body: JSON.stringify({ targetDeviceId }),
        });
      }
      const targetDoc = devices.find((d) => d.deviceId === targetDeviceId);
      const batch = writeBatch(db);
      batch.update(doc(db, 'devices', targetDeviceId), {
        status: 'revoked',
        sessionEpoch: (targetDoc?.sessionEpoch || 1) + 1,
        revokedAt: nowAbidjan,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'auditLogs', makeId('log')), {
        tenantId: TENANT_ID,
        actionType: 'REVOKE_DEVICE',
        actorEmail: user.email!.toLowerCase(),
        deviceId,
        targetCollection: 'devices',
        targetId: targetDeviceId,
        summary: `Révocation de l’appareil ${targetDoc?.label || targetDeviceId}`.slice(0, 235),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    },
    [user, deviceId, deviceSessionToken, isOnline, devices, ensureDeviceRegisteredForWrite]
  );

  // Global emergency cut of all sessions (auditLog atomique avant prise d'effet de minAuthTimeSeconds)
  const cutAllSessionsGlobally = useCallback(async () => {
    if (!user || !deviceId) throw new Error('Non authentifié.');
    await ensureDeviceRegisteredForWrite();
    const tokenRes = await user.getIdTokenResult();
    const cutoffSeconds = Math.floor(new Date(tokenRes.authTime).getTime() / 1000) + 1;

    if (deviceSessionToken && isOnline) {
      const idToken = await user.getIdToken();
      await fetch('/api/auth/device/cut-all-sessions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
          'X-Device-Session': deviceSessionToken,
        },
      }).catch(() => {});
    }

    const batch = writeBatch(db);
    batch.update(doc(db, 'settings', 'security'), {
      minAuthTimeSeconds: cutoffSeconds,
      updatedBy: user.email!.toLowerCase(),
      deviceId,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'auditLogs', makeId('log')), {
      tenantId: TENANT_ID,
      actionType: 'CUT_ALL_SESSIONS',
      actorEmail: user.email!.toLowerCase(),
      deviceId,
      targetCollection: 'settings',
      targetId: 'security',
      summary: 'Coupure globale de toutes les sessions actives (récupération perte/vol)',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    setAccessDeniedReason(
      'Coupure globale appliquée : toutes les sessions précédentes ont été invalidées. Veuillez vous reconnecter avec Google.'
    );
    await signOut(auth);
  }, [user, deviceId, deviceSessionToken, isOnline, ensureDeviceRegisteredForWrite]);

  // Authorized users management
  const addAuthorizedUser = useCallback(
    async (emailInput: string, displayName: string, role: 'owner' | 'staff') => {
      if (!user) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const email = emailInput.trim().toLowerCase();
      if (!email || !email.includes('@')) throw new Error('Adresse e-mail Google invalide.');
      await setDoc(doc(db, 'authorizedUsers', email), {
        tenantId: TENANT_ID,
        email,
        displayName: displayName.trim() || email,
        role,
        status: 'active',
        addedBy: user.email!.toLowerCase(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actionType: 'ADD_AUTHORIZED_USER',
        targetCollection: 'authorizedUsers',
        targetId: email,
        summary: `Autorisation du compte ${email} (${role})`,
      });
    },
    [user, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const toggleAuthorizedUserStatus = useCallback(
    async (emailInput: string, nextStatus: 'active' | 'revoked') => {
      if (!user) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const email = emailInput.trim().toLowerCase();
      if (email === OWNER_EMAIL && nextStatus === 'revoked') {
        throw new Error('Le compte propriétaire principal ne peut jamais être révoqué.');
      }
      await updateDoc(doc(db, 'authorizedUsers', email), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        actionType: nextStatus === 'revoked' ? 'REVOKE_USER' : 'ACTIVATE_USER',
        targetCollection: 'authorizedUsers',
        targetId: email,
        summary: `Changement statut compte ${email} -> ${nextStatus}`,
      });
    },
    [user, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  // Initial setup & Center Settings
  const completeInitialSetup = useCallback(
    async (input: {
      centerName: string;
      tagline?: string;
      address?: string;
      phone?: string;
      email?: string;
      lateDays: number;
      suspensionDays: number;
      preBillingLeadDays?: number;
    }) => {
      if (!user || !deviceId) throw new Error('Appareil non prêt.');
      await ensureInitialBootstrap({ throwOnError: true });

      const centerRef = doc(db, 'settings', 'center');
      const existingSnap = await getDoc(centerRef);
      const baseFields = stripUndefined({
        tenantId: TENANT_ID,
        centerName: input.centerName.trim() || 'CAP SAVOIR',
        tagline: input.tagline?.trim() || 'COURS À DOMICILE SUR MESURE',
        address: input.address?.trim() || undefined,
        phone: input.phone?.trim() || undefined,
        email: input.email?.trim() || undefined,
        timezone: 'Africa/Abidjan',
        currency: 'XOF',
        lateDays: input.lateDays,
        suspensionDays: input.suspensionDays,
        preBillingLeadDays: normalizePreBillingLeadDays(input.preBillingLeadDays ?? PRE_BILLING_LEAD_DAYS),
        schemaVersion: 1,
        initialSetupDone: true,
        deviceId,
        updatedAt: serverTimestamp(),
      });

      try {
        if (!existingSnap.exists()) {
          await setDoc(centerRef, {
            ...baseFields,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(centerRef, baseFields);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'settings/center');
      }

      await writeAuditLog({
        actionType: 'INITIAL_SETUP',
        targetCollection: 'settings',
        targetId: 'center',
        summary: `Mise en service initiale du centre ${input.centerName}`,
      });
    },
    [user, deviceId, ensureInitialBootstrap, writeAuditLog]
  );

  const updateCenterSettings = useCallback(
    async (input: Partial<CenterSettings>) => {
      if (!user || !deviceId || !centerSettings) throw new Error('Paramètres non initialisés.');
      await ensureDeviceRegisteredForWrite();
      const normalizedLead =
        input.preBillingLeadDays !== undefined
          ? normalizePreBillingLeadDays(input.preBillingLeadDays)
          : centerSettings.preBillingLeadDays;
      await updateDoc(
        doc(db, 'settings', 'center'),
        stripUndefined({
          ...centerSettings,
          ...input,
          ...(normalizedLead !== undefined ? { preBillingLeadDays: normalizedLead } : {}),
          id: undefined,
          tenantId: TENANT_ID,
          timezone: 'Africa/Abidjan',
          currency: 'XOF',
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );
      await writeAuditLog({
        actionType: 'UPDATE_CENTER_SETTINGS',
        targetCollection: 'settings',
        targetId: 'center',
        summary: 'Mise à jour des paramètres du centre',
      });
    },
    [user, deviceId, centerSettings, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const updateTuitionRate = useCallback(
    async (input: {
      level: AcademicLevel;
      newAmount: number;
      effectiveFromDate: string;
      reason?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (input.newAmount <= 0) throw new Error('Le tarif mensuel doit être positif.');
      await ensureDeviceRegisteredForWrite();
      const rateId = `rate_${input.level}`;
      const existing = tuitionRates.find((r) => r.level === input.level);
      const previousAmount = existing ? existing.monthlyAmount : INITIAL_TUITION_RATES[input.level];

      const batch = writeBatch(db);
      const rateRef = doc(db, 'tuitionRates', rateId);
      if (existing) {
        batch.update(rateRef, {
          monthlyAmount: input.newAmount,
          effectiveFromDate: input.effectiveFromDate,
          updatedBy: user.email!.toLowerCase(),
          deviceId,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(rateRef, {
          tenantId: TENANT_ID,
          level: input.level,
          monthlyAmount: input.newAmount,
          effectiveFromDate: input.effectiveFromDate,
          updatedBy: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const histId = makeId('rhist');
      batch.set(
        doc(db, 'rateHistory', histId),
        stripUndefined({
          tenantId: TENANT_ID,
          level: input.level,
          previousAmount,
          newAmount: input.newAmount,
          effectiveFromDate: input.effectiveFromDate,
          reason: input.reason?.trim() || undefined,
          changedBy: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
        })
      );
      await batch.commit();

      await writeAuditLog({
        actionType: 'UPDATE_TUITION_RATE',
        targetCollection: 'tuitionRates',
        targetId: rateId,
        summary: `Tarif ${input.level} : ${previousAmount} -> ${input.newAmount} FCFA (effet ${input.effectiveFromDate})`,
      });
    },
    [user, deviceId, tuitionRates, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  // Sync student suspension status automatically against J+15 Abidjan rules
  const syncStudentStandingFromInvoices = useCallback(
    async (student: Student, latestInvoices: Invoice[]) => {
      if (!deviceId) return;
      if (
        student.status === 'preinscrit' ||
        student.status === 'parti' ||
        student.status === 'archive' ||
        student.status === 'en_pause'
      ) {
        return;
      }
      const today = getCurrentAbidjanDate();
      const lateDays = centerSettings?.lateDays || 5;
      const suspensionDays = centerSettings?.suspensionDays || 15;
      const standing = evaluateStudentDebtStanding(
        latestInvoices.filter((i) => i.studentId === student.id),
        today,
        lateDays,
        suspensionDays
      );

      if (standing.shouldBeSuspended && student.status !== 'suspendu') {
        try {
          await updateDoc(doc(db, 'students', student.id), {
            status: 'suspendu',
            deviceId,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `students/${student.id}`);
        }
      } else if (!standing.shouldBeSuspended && student.status === 'suspendu') {
        try {
          await updateDoc(doc(db, 'students', student.id), {
            status: 'actif',
            deviceId,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `students/${student.id}`);
        }
      }
    },
    [deviceId, centerSettings]
  );

  // Billing generation (and safe owner reconciliation of premature/misdated unpaid invoices)
  const effectiveLeadDays = normalizePreBillingLeadDays(centerSettings?.preBillingLeadDays);

  const runBillingGenerationForStudentList = useCallback(
    async (
      targetStudents: Student[],
      currentInvoices: Invoice[],
      overrideDiscounts?: StudentDiscount[]
    ): Promise<number> => {
      if (!deviceId || !user || !auth.currentUser || auth.currentUser.uid !== user.uid) return 0;
      await ensureDeviceRegisteredForWrite();
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return 0;

      let deviceSnap;
      try {
        deviceSnap = await getDoc(doc(db, 'devices', deviceId));
      } catch (err) {
        if (!auth.currentUser || auth.currentUser.uid !== user.uid) return 0;
        handleFirestoreError(err, OperationType.GET, `devices/${deviceId}`);
      }
      if (!deviceSnap.exists() || (deviceSnap.data() as DeviceRecord).status !== 'active') {
        return 0;
      }

      const today = getCurrentAbidjanDate();
      const isPrimaryOwner = (user.email || '').toLowerCase() === OWNER_EMAIL;
      const allocatedInvoiceIds = new Set(paymentAllocations.map((a) => a.invoiceId));
      let generatedCount = 0;
      let workingInvoices = [...currentInvoices];

      if (isPrimaryOwner) {
        const toDeleteIds = new Set<string>();
        for (const st of targetStudents) {
          const obsolete = findObsoleteUnpaidInvoicesForStudent(
            st,
            workingInvoices,
            allocatedInvoiceIds,
            today,
            effectiveLeadDays
          );
          for (const inv of obsolete) {
            toDeleteIds.add(inv.id);
          }
        }
        if (toDeleteIds.size > 0) {
          const idsArr = Array.from(toDeleteIds);
          for (let i = 0; i < idsArr.length; i += 400) {
            const delBatch = writeBatch(db);
            for (const invId of idsArr.slice(i, i + 400)) {
              delBatch.delete(doc(db, 'invoices', invId));
            }
            try {
              await delBatch.commit();
            } catch (err) {
              handleFirestoreError(err, OperationType.DELETE, 'invoices');
            }
          }
          workingInvoices = workingInvoices.filter((inv) => !toDeleteIds.has(inv.id));
        }
      }

      for (const st of targetStudents) {
        const drafts = computeMissingCyclesForStudent(
          st,
          workingInvoices,
          tuitionRates,
          rateHistory,
          today,
          effectiveLeadDays,
          overrideDiscounts ?? studentDiscounts
        );
        if (drafts.length > 0) {
          const batch = writeBatch(db);
          const createdForStudent: Invoice[] = [];
          for (const draft of drafts) {
            const invId = `inv_${st.id}_${draft.cycleStartDate.replace(/-/g, '')}`;
            if (workingInvoices.some((i) => i.id === invId)) {
              continue;
            }
            try {
              const existingInvSnap = await getDoc(doc(db, 'invoices', invId));
              if (existingInvSnap.exists()) {
                workingInvoices.push({ ...(existingInvSnap.data() as Invoice), id: existingInvSnap.id });
                continue;
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.GET, `invoices/${invId}`);
            }

            const invoiceNumber = computeNextSequentialCode({
              existingCodes: [...workingInvoices, ...createdForStudent].map((i) => i.invoiceNumber),
              prefix: `ECH-${today.slice(0, 4)}-`,
              padLength: 4,
            });
            const invObj: Invoice = {
              id: invId,
              tenantId: TENANT_ID,
              invoiceNumber,
              studentId: st.id,
              levelAtGeneration: draft.levelAtGeneration,
              cycleStartDate: draft.cycleStartDate,
              cycleEndDate: draft.cycleEndDate,
              generatedDate: draft.generatedDate,
              anchorDay: draft.anchorDay,
              amountDue: draft.amountDue,
              amountPaid: 0,
              remainingAmount: draft.amountDue,
              status: 'non_payee',
              deviceId,
            };
            batch.set(
              doc(db, 'invoices', invId),
              stripUndefined({
                ...invObj,
                id: undefined,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
            createdForStudent.push(invObj);
            generatedCount += 1;
          }
          if (createdForStudent.length > 0) {
            try {
              await batch.commit();
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, 'invoices');
            }
            workingInvoices.push(...createdForStudent);
          }
          await syncStudentStandingFromInvoices(st, workingInvoices);
        } else {
          await syncStudentStandingFromInvoices(st, workingInvoices);
        }
      }
      if (generatedCount > 0) {
        setLastBillingSignal({ count: generatedCount, date: today });
      }
      return generatedCount;
    },
    [
      deviceId,
      user,
      paymentAllocations,
      tuitionRates,
      rateHistory,
      studentDiscounts,
      effectiveLeadDays,
      ensureDeviceRegisteredForWrite,
      syncStudentStandingFromInvoices,
    ]
  );

  const runBillingGenerationForAll = useCallback(async (): Promise<number> => {
    return runBillingGenerationForStudentList(students, invoices);
  }, [runBillingGenerationForStudentList, students, invoices]);

  // Auto-run billing check once per Abidjan date + lead-days setting (or immediately when premature/misdated unpaid invoices exist for owner)
  const lastBillingRunSignatureRef = useRef<string | null>(null);
  const attemptedObsoleteSigRef = useRef<string>('');
  useEffect(() => {
    if (
      !user ||
      !deviceId ||
      !coreSnapshotsReady ||
      !centerSettings?.initialSetupDone ||
      !isOnline ||
      deviceRevoked ||
      billingInFlightRef.current
    ) {
      return;
    }
    const activeDeviceReady = devices.some(
      (d) => d.deviceId === deviceId && d.status === 'active'
    );
    if (!activeDeviceReady || students.length === 0) return;

    const today = getCurrentAbidjanDate();
    const runSig = `${today}|${effectiveLeadDays}`;
    const isPrimaryOwner = (user.email || '').toLowerCase() === OWNER_EMAIL;
    const allocatedIds = new Set(paymentAllocations.map((a) => a.invoiceId));
    const obsoleteSig = isPrimaryOwner
      ? students
          .flatMap((st) =>
            findObsoleteUnpaidInvoicesForStudent(st, invoices, allocatedIds, today, effectiveLeadDays)
          )
          .map((inv) => inv.id)
          .sort()
          .join(',')
      : '';

    const needsInitialDailyRun = lastBillingRunSignatureRef.current !== runSig;
    const needsObsoleteCleanup = Boolean(obsoleteSig) && attemptedObsoleteSigRef.current !== obsoleteSig;

    if (!needsInitialDailyRun && !needsObsoleteCleanup) return;

    if (obsoleteSig) {
      attemptedObsoleteSigRef.current = obsoleteSig;
    }
    billingInFlightRef.current = true;
    runBillingGenerationForStudentList(students, invoices)
      .then(() => {
        lastBillingRunSignatureRef.current = runSig;
      })
      .catch((err) => {
        console.warn('Billing generation deferred:', err);
      })
      .finally(() => {
        billingInFlightRef.current = false;
      });
  }, [
    user,
    deviceId,
    coreSnapshotsReady,
    centerSettings,
    effectiveLeadDays,
    isOnline,
    deviceRevoked,
    devices,
    students,
    invoices,
    paymentAllocations,
    runBillingGenerationForStudentList,
  ]);

  // Local PWA push notifications when approaching invoices exist (requires explicit user opt-in)
  useEffect(() => {
    if (!user || !coreSnapshotsReady || !centerSettings?.initialSetupDone) return;
    const today = getCurrentAbidjanDate();
    const approachingCount = invoices.filter((inv) => isInvoiceApproachingDue(inv, today)).length;
    if (approachingCount === 0) return;

    maybeNotifyApproachingBilling({
      today,
      leadDays: effectiveLeadDays,
      approachingCount,
      newlyCreatedCount: lastBillingSignal?.count || 0,
      centerName: centerSettings.centerName,
    }).catch(() => {});
  }, [user, coreSnapshotsReady, centerSettings, invoices, effectiveLeadDays, lastBillingSignal]);

  // Create Student (contrôle atomique de capacité et dérogations owner motivées/journalisées)
  const createStudent = useCallback(
    async (input: {
      firstName: string;
      lastName: string;
      level: AcademicLevel;
      groupId: string;
      status: StudentStatus;
      enrollmentDate: string;
      courseStartDate: string;
      guardianName: string;
      guardianPhone: string;
      guardianRelation?: string;
      guardianEmail?: string;
      familyCode?: string;
      neighborhood?: string;
      phone?: string;
      sourceProspectId?: string;
      notes?: string;
      forceAllowDuplicate?: boolean;
      levelOverride?: boolean;
      capacityOverride?: boolean;
      overrideReason?: string;
    }): Promise<Student> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (!input.groupId) {
        throw new Error('Veuillez sélectionner un groupe compatible avec le niveau de l’élève.');
      }

      await ensureDeviceRegisteredForWrite();
      const normName = normalizeName(input.firstName, input.lastName);
      const normGuardianPhone = normalizePhone(input.guardianPhone);

      const freshStudentsSnap = await getDocs(
        query(collection(db, 'students'), where('tenantId', '==', TENANT_ID))
      );
      const freshStudents = freshStudentsSnap.docs.map((d) => ({ ...(d.data() as Student), id: d.id }));
      const knownStudents = freshStudents.length > 0 ? freshStudents : students;

      if (!input.forceAllowDuplicate) {
        const dup = knownStudents.find(
          (s) =>
            s.fullNameNormalized === normName &&
            normalizePhone(s.guardianPhone) === normGuardianPhone
        );
        if (dup) {
          throw new Error(
            `Doublon détecté : ${dup.firstName} ${dup.lastName} (${dup.matricule}) existe déjà avec ce numéro tuteur.`
          );
        }
      }

      const year = input.enrollmentDate.slice(0, 4) || getCurrentAbidjanDate().slice(0, 4);
      const matricule = computeNextSequentialCode({
        existingCodes: knownStudents.map((s) => s.matricule),
        prefix: `CS-${year}-`,
        padLength: 3,
      });
      const studentId = makeId('stu');
      const baseStudentObj: Student = {
        id: studentId,
        tenantId: TENANT_ID,
        matricule,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        fullNameNormalized: normName,
        neighborhood: input.neighborhood?.trim() || undefined,
        phone: input.phone?.trim() || undefined,
        level: input.level,
        status: input.status,
        groupId: input.groupId,
        seatId: '',
        seatNumber: 0,
        enrollmentDate: input.enrollmentDate,
        courseStartDate: input.courseStartDate,
        guardianName: input.guardianName.trim(),
        guardianPhone: input.guardianPhone.trim(),
        guardianRelation: input.guardianRelation?.trim() || undefined,
        guardianEmail: input.guardianEmail?.trim() || undefined,
        familyCode: input.familyCode?.trim() ? input.familyCode.trim().toUpperCase() : undefined,
        sourceProspectId: input.sourceProspectId,
        notes: input.notes?.trim() || undefined,
        deviceId,
      };

      const fallbackGroupCount = countActiveStudentsInGroup(knownStudents, input.groupId, studentId);
      const occupiesSeat = studentOccupiesGroupSeat(input.status);
      const actorEmail = user.email!.toLowerCase();

      let finalStudentObj = baseStudentObj;

      await reserveGroupSeatOptimistic({
        runAttempt: async () => {
          let latestSeats: GroupSeat[] = [];
          if (occupiesSeat) {
            try {
              const seatsSnap = await getDocs(
                query(
                  collection(db, 'groupSeats'),
                  where('tenantId', '==', TENANT_ID),
                  where('groupId', '==', input.groupId)
                )
              );
              latestSeats = seatsSnap.docs.map((d) => ({ ...(d.data() as GroupSeat), id: d.id }));
            } catch {
              latestSeats = groupSeats.filter((s) => s.groupId === input.groupId);
            }
          }

          await runTransaction(db, async (tx) => {
            const grpRef = doc(db, 'groups', input.groupId);
            const grpSnap = await tx.get(grpRef);
            if (!grpSnap.exists()) {
              throw new Error('Le groupe sélectionné est introuvable.');
            }
            const liveGroup = { ...(grpSnap.data() as Group), id: grpSnap.id };
            const currentCount =
              typeof liveGroup.activeStudentCount === 'number'
                ? liveGroup.activeStudentCount
                : fallbackGroupCount;
            const seatCount = latestSeats.filter((s) => s.occupied).length;
            const effectiveMemberCount = Math.max(currentCount, seatCount);

            const placement = validateGroupPlacement({
              level: input.level,
              group: liveGroup,
              activeMemberCount: effectiveMemberCount,
              occupiesSeat,
              alreadyOccupiesSeatInGroup: false,
              allowLevelOverride: input.levelOverride,
              allowCapacityOverride: input.capacityOverride,
              overrideReason: input.overrideReason,
              userRole,
            });
            if (!placement.ok) {
              throw new Error(placement.message);
            }

            let targetSeatId = '';
            let targetSeatNumber = 0;
            let isOverrideSeat = false;
            let seatRef: ReturnType<typeof doc> | null = null;
            let seatSnap: Awaited<ReturnType<typeof tx.get>> | null = null;

            if (occupiesSeat) {
              const candidate = selectFreeSeatNumber({
                groupId: input.groupId,
                capacity: placement.effectiveCapacity,
                existingSeats: latestSeats,
                allowCapacityOverride: placement.usedCapacityOverride,
                preferredStudentId: studentId,
              });
              if (!candidate) {
                throw new Error(
                  `Capacité maximale atteinte (${effectiveMemberCount}/${placement.effectiveCapacity}) dans le groupe ${liveGroup.code}.`
                );
              }
              targetSeatId = candidate.seatId;
              targetSeatNumber = candidate.seatNumber;
              isOverrideSeat = candidate.isOverrideSeat;
              seatRef = doc(db, 'groupSeats', targetSeatId);
              seatSnap = await tx.get(seatRef);
              if (seatSnap.exists() && (seatSnap.data() as GroupSeat).occupied) {
                throw new Error(
                  `ATOMIC_CONFLICT: La place n°${targetSeatNumber} vient d’être attribuée à un autre élève.`
                );
              }
            }

            const studentPayload: Student = {
              ...baseStudentObj,
              seatId: targetSeatId,
              seatNumber: targetSeatNumber,
            };
            finalStudentObj = studentPayload;

            if (occupiesSeat && seatRef) {
              tx.set(
                seatRef,
                stripUndefined({
                  tenantId: TENANT_ID,
                  groupId: input.groupId,
                  seatNumber: targetSeatNumber,
                  occupied: true,
                  studentId,
                  isOverrideSeat,
                  capacityOverrideReason: isOverrideSeat ? placement.cleanedOverrideReason : undefined,
                  overrideAuthorizedBy: isOverrideSeat ? actorEmail : undefined,
                  deviceId,
                  createdAt: seatSnap?.exists()
                    ? (seatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                    : serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );

              tx.update(grpRef, {
                activeStudentCount: currentCount + 1,
                lastSeatMutationId: targetSeatId,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            }

            tx.set(
              doc(db, 'students', studentId),
              stripUndefined({
                ...studentPayload,
                id: undefined,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );

            const assignId = makeId('ga');
            tx.set(
              doc(db, 'groupAssignments', assignId),
              stripUndefined({
                tenantId: TENANT_ID,
                studentId,
                groupId: input.groupId,
                groupCode: liveGroup.code || input.groupId,
                startDate: input.courseStartDate,
                reason:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? `Affectation initiale avec dérogation (${placement.cleanedOverrideReason})`
                    : 'Affectation initiale à l’inscription',
                levelOverride: placement.usedLevelOverride ? true : undefined,
                capacityOverride: placement.usedCapacityOverride ? true : undefined,
                studentLevelAtAssignment: placement.usedLevelOverride ? input.level : undefined,
                overrideReason:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? placement.cleanedOverrideReason
                    : undefined,
                overrideAuthorizedBy:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? actorEmail
                    : undefined,
                changedBy: actorEmail,
                deviceId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );

            if (placement.usedLevelOverride || placement.usedCapacityOverride) {
              const overrideKinds = [
                placement.usedLevelOverride ? `niveau (${input.level} -> ${liveGroup.code})` : null,
                placement.usedCapacityOverride
                  ? `capacité (${effectiveMemberCount + 1}/${placement.effectiveCapacity})`
                  : null,
              ]
                .filter(Boolean)
                .join(' + ');

              tx.set(
                doc(db, 'auditLogs', makeId('log')),
                stripUndefined({
                  tenantId: TENANT_ID,
                  actionType: 'GROUP_PLACEMENT_OVERRIDE',
                  actorEmail,
                  deviceId,
                  targetCollection: 'groupAssignments',
                  targetId: assignId,
                  summary: `Dérogation ${overrideKinds} pour ${studentPayload.firstName} ${studentPayload.lastName} (${matricule})`,
                  details: `Motif : ${placement.cleanedOverrideReason}`,
                  createdAt: serverTimestamp(),
                })
              );
            }
          });
        },
      });

      await writeAuditLog({
        actionType: 'CREATE_STUDENT',
        targetCollection: 'students',
        targetId: studentId,
        summary: `Inscription élève ${finalStudentObj.firstName} ${finalStudentObj.lastName} (${matricule})`,
      });

      // Immediately generate any due cycle up to today Abidjan
      await runBillingGenerationForStudentList([finalStudentObj], invoices);
      return finalStudentObj;
    },
    [
      user,
      userRole,
      deviceId,
      students,
      groupSeats,
      invoices,
      writeAuditLog,
      runBillingGenerationForStudentList,
      ensureDeviceRegisteredForWrite,
    ]
  );

  const updateStudent = useCallback(
    async (
      studentId: string,
      updates: Partial<Student>,
      groupTransferReason?: string,
      placementOverride?: {
        levelOverride?: boolean;
        capacityOverride?: boolean;
        overrideReason?: string;
      }
    ) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const current = students.find((s) => s.id === studentId);
      if (!current) throw new Error('Élève introuvable.');

      const merged: Student = {
        ...current,
        ...updates,
        familyCode:
          updates.familyCode !== undefined
            ? updates.familyCode.trim().toUpperCase()
            : current.familyCode,
        fullNameNormalized: normalizeName(
          updates.firstName ?? current.firstName,
          updates.lastName ?? current.lastName
        ),
        deviceId,
      };

      if (!merged.groupId) {
        throw new Error('Veuillez sélectionner un groupe compatible avec le niveau de l’élève.');
      }

      const today = getCurrentAbidjanDate();
      const actorEmail = user.email!.toLowerCase();

      // Fetch fresh open groupAssignments from Firestore (avoid stale React state)
      let openAssignments: GroupAssignment[] = [];
      try {
        const gaSnap = await getDocs(
          query(
            collection(db, 'groupAssignments'),
            where('tenantId', '==', TENANT_ID),
            where('studentId', '==', studentId)
          )
        );
        openAssignments = gaSnap.docs
          .map((d) => ({ ...(d.data() as GroupAssignment), id: d.id }))
          .filter((a) => !a.endDate);
      } catch {
        openAssignments = groupAssignments.filter(
          (a) => a.studentId === studentId && !a.endDate
        );
      }

      await reserveGroupSeatOptimistic({
        runAttempt: async () => {
          let latestNextSeats: GroupSeat[] = [];
          try {
            const seatsSnap = await getDocs(
              query(
                collection(db, 'groupSeats'),
                where('tenantId', '==', TENANT_ID),
                where('groupId', '==', merged.groupId)
              )
            );
            latestNextSeats = seatsSnap.docs.map((d) => ({ ...(d.data() as GroupSeat), id: d.id }));
          } catch {
            latestNextSeats = groupSeats.filter((s) => s.groupId === merged.groupId);
          }

          await runTransaction(db, async (tx) => {
            // Lectures tx.get() obligatoires avant toute écriture
            const stuRef = doc(db, 'students', studentId);
            const stuSnap = await tx.get(stuRef);
            if (!stuSnap.exists()) throw new Error('Élève introuvable.');
            const livePrev = { ...(stuSnap.data() as Student), id: stuSnap.id };

            const prevGroupId = livePrev.groupId;
            const nextGroupId = merged.groupId;
            const sameGroup = prevGroupId === nextGroupId;

            const prevGrpRef = prevGroupId ? doc(db, 'groups', prevGroupId) : null;
            const nextGrpRef = doc(db, 'groups', nextGroupId);

            const prevGrpSnap = prevGrpRef ? await tx.get(prevGrpRef) : null;
            const nextGrpSnap = sameGroup ? prevGrpSnap : await tx.get(nextGrpRef);
            if (!nextGrpSnap || !nextGrpSnap.exists()) {
              throw new Error('Le groupe sélectionné est introuvable.');
            }

            const openSnapshots = await Promise.all(
              openAssignments.map((a) => tx.get(doc(db, 'groupAssignments', a.id)))
            );

            const oldSeatRef = livePrev.seatId ? doc(db, 'groupSeats', livePrev.seatId) : null;
            const oldSeatSnap = oldSeatRef ? await tx.get(oldSeatRef) : null;

            const liveNextGroup = { ...(nextGrpSnap.data() as Group), id: nextGrpSnap.id };
            const livePrevGroup =
              prevGrpSnap && prevGrpSnap.exists()
                ? { ...(prevGrpSnap.data() as Group), id: prevGrpSnap.id }
                : null;

            const wasOccupying = Boolean(prevGroupId && studentOccupiesGroupSeat(livePrev.status));
            const willOccupy = Boolean(nextGroupId && studentOccupiesGroupSeat(merged.status));

            const fallbackPrevCount = prevGroupId
              ? countActiveStudentsInGroup(students, prevGroupId)
              : 0;
            const fallbackNextCount = countActiveStudentsInGroup(
              students,
              nextGroupId,
              sameGroup ? undefined : studentId
            );

            const prevGroupCount =
              livePrevGroup && typeof livePrevGroup.activeStudentCount === 'number'
                ? livePrevGroup.activeStudentCount
                : fallbackPrevCount;
            const nextGroupCount =
              typeof liveNextGroup.activeStudentCount === 'number'
                ? liveNextGroup.activeStudentCount
                : fallbackNextCount;
            const seatCountNext = latestNextSeats.filter(
              (s) => s.occupied && s.studentId !== studentId
            ).length;
            const effectiveNextCount = Math.max(
              sameGroup && wasOccupying ? Math.max(0, nextGroupCount - 1) : nextGroupCount,
              seatCountNext
            );

            const groupOrSeatOrLevelChanged =
              !sameGroup ||
              merged.level !== livePrev.level ||
              (!wasOccupying && willOccupy);

            let usedLevelOverride = false;
            let usedCapacityOverride = false;
            let cleanedOverrideReason: string | undefined;
            let effectiveCapacity = getEffectiveGroupCapacity(liveNextGroup);

            if (groupOrSeatOrLevelChanged) {
              const placement = validateGroupPlacement({
                level: merged.level,
                group: liveNextGroup,
                activeMemberCount:
                  sameGroup && wasOccupying ? nextGroupCount : effectiveNextCount,
                occupiesSeat: willOccupy,
                alreadyOccupiesSeatInGroup: sameGroup && wasOccupying,
                allowLevelOverride: placementOverride?.levelOverride,
                allowCapacityOverride: placementOverride?.capacityOverride,
                overrideReason: placementOverride?.overrideReason,
                userRole,
              });
              if (!placement.ok) {
                throw new Error(placement.message);
              }
              usedLevelOverride = placement.usedLevelOverride;
              usedCapacityOverride = placement.usedCapacityOverride;
              cleanedOverrideReason = placement.cleanedOverrideReason;
              effectiveCapacity = placement.effectiveCapacity;
            }

            // Déterminer si l'élève garde sa place existante ou s'il en acquiert une nouvelle
            const ownExistingSeatValid = Boolean(
              willOccupy &&
                sameGroup &&
                wasOccupying &&
                livePrev.seatId &&
                oldSeatSnap?.exists() &&
                (oldSeatSnap.data() as GroupSeat).occupied &&
                (oldSeatSnap.data() as GroupSeat).studentId === studentId &&
                (oldSeatSnap.data() as GroupSeat).groupId === nextGroupId
            );

            let targetSeatId = '';
            let targetSeatNumber = 0;
            let isOverrideSeat = false;
            let newSeatRef: ReturnType<typeof doc> | null = null;
            let newSeatSnap: Awaited<ReturnType<typeof tx.get>> | null = null;

            if (willOccupy) {
              if (ownExistingSeatValid) {
                targetSeatId = livePrev.seatId!;
                targetSeatNumber =
                  typeof livePrev.seatNumber === 'number' && livePrev.seatNumber >= 1
                    ? livePrev.seatNumber
                    : (oldSeatSnap!.data() as GroupSeat).seatNumber;
              } else {
                const candidate = selectFreeSeatNumber({
                  groupId: nextGroupId,
                  capacity: effectiveCapacity,
                  existingSeats: latestNextSeats,
                  allowCapacityOverride:
                    Boolean(placementOverride?.capacityOverride && userRole === 'owner') ||
                    (sameGroup && wasOccupying && userRole === 'owner'),
                  preferredStudentId: studentId,
                });
                if (!candidate) {
                  throw new Error(
                    `Capacité maximale atteinte (${effectiveNextCount}/${effectiveCapacity}) dans le groupe ${liveNextGroup.code}.`
                  );
                }
                targetSeatId = candidate.seatId;
                targetSeatNumber = candidate.seatNumber;
                isOverrideSeat = candidate.isOverrideSeat;

                if (targetSeatId !== livePrev.seatId) {
                  newSeatRef = doc(db, 'groupSeats', targetSeatId);
                  newSeatSnap = await tx.get(newSeatRef);
                  if (
                    newSeatSnap.exists() &&
                    (newSeatSnap.data() as GroupSeat).occupied &&
                    (newSeatSnap.data() as GroupSeat).studentId !== studentId
                  ) {
                    throw new Error(
                      `ATOMIC_CONFLICT: La place n°${targetSeatNumber} vient d’être attribuée à un autre élève.`
                    );
                  }
                } else {
                  newSeatRef = oldSeatRef;
                  newSeatSnap = oldSeatSnap;
                }
              }
            }

            // Écritures atomiques (toutes les lectures tx.get() sont terminées)
            const releasingOldSeat = Boolean(
              oldSeatRef &&
                oldSeatSnap?.exists() &&
                (oldSeatSnap.data() as GroupSeat).occupied &&
                (oldSeatSnap.data() as GroupSeat).studentId === studentId &&
                (!willOccupy || targetSeatId !== livePrev.seatId)
            );
            if (releasingOldSeat && oldSeatRef && oldSeatSnap) {
              const oldSeatData = oldSeatSnap.data() as GroupSeat & { createdAt?: unknown };
              tx.set(oldSeatRef, {
                tenantId: TENANT_ID,
                groupId: oldSeatData.groupId,
                seatNumber: oldSeatData.seatNumber,
                occupied: false,
                studentId: '',
                isOverrideSeat: false,
                deviceId,
                createdAt: oldSeatData.createdAt || serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }

            if (willOccupy && !ownExistingSeatValid && newSeatRef) {
              tx.set(
                newSeatRef,
                stripUndefined({
                  tenantId: TENANT_ID,
                  groupId: nextGroupId,
                  seatNumber: targetSeatNumber,
                  occupied: true,
                  studentId,
                  isOverrideSeat,
                  capacityOverrideReason: isOverrideSeat
                    ? cleanedOverrideReason || 'Dérogation ou migration place'
                    : undefined,
                  overrideAuthorizedBy: isOverrideSeat ? actorEmail : undefined,
                  deviceId,
                  createdAt: newSeatSnap?.exists()
                    ? (newSeatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                    : serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );
            }

            if (sameGroup) {
              const delta = (willOccupy ? 1 : 0) - (wasOccupying ? 1 : 0);
              // Édition mineure (delta === 0) : ne jamais modifier groups/{groupId} pour éviter de bloquer les groupes en sureffectif
              if (delta !== 0) {
                const mutationSeatId = delta > 0 ? targetSeatId : livePrev.seatId;
                tx.update(
                  nextGrpRef,
                  stripUndefined({
                    activeStudentCount: Math.max(0, nextGroupCount + delta),
                    lastSeatMutationId: mutationSeatId || undefined,
                    deviceId,
                    updatedAt: serverTimestamp(),
                  })
                );
              }
            } else {
              if (prevGrpRef && prevGrpSnap?.exists() && wasOccupying) {
                tx.update(
                  prevGrpRef,
                  stripUndefined({
                    activeStudentCount: Math.max(0, prevGroupCount - 1),
                    lastSeatMutationId: livePrev.seatId || undefined,
                    deviceId,
                    updatedAt: serverTimestamp(),
                  })
                );
              }
              if (willOccupy) {
                tx.update(nextGrpRef, {
                  activeStudentCount: nextGroupCount + 1,
                  lastSeatMutationId: targetSeatId,
                  deviceId,
                  updatedAt: serverTimestamp(),
                });
              }
            }

            tx.update(
              stuRef,
              stripUndefined({
                ...merged,
                id: undefined,
                matricule: livePrev.matricule,
                seatId: willOccupy ? targetSeatId : '',
                seatNumber: willOccupy ? targetSeatNumber : 0,
                tenantId: TENANT_ID,
                updatedAt: serverTimestamp(),
              })
            );

            const shouldCreateNewAssignment =
              !sameGroup || usedLevelOverride || usedCapacityOverride;
            if (shouldCreateNewAssignment) {
              for (const snapA of openSnapshots) {
                if (!snapA.exists()) continue;
                tx.update(snapA.ref, {
                  endDate: today,
                  reason:
                    groupTransferReason ||
                    cleanedOverrideReason ||
                    (sameGroup ? 'Changement de niveau avec dérogation' : 'Changement de groupe'),
                  changedBy: actorEmail,
                  deviceId,
                  updatedAt: serverTimestamp(),
                });
              }

              const newAssignId = makeId('ga');
              tx.set(
                doc(db, 'groupAssignments', newAssignId),
                stripUndefined({
                  tenantId: TENANT_ID,
                  studentId,
                  groupId: nextGroupId,
                  groupCode: liveNextGroup.code || nextGroupId,
                  startDate: today,
                  reason:
                    usedLevelOverride || usedCapacityOverride
                      ? `${groupTransferReason || 'Affectation'} (dérogation : ${cleanedOverrideReason})`
                      : groupTransferReason || 'Changement de groupe',
                  levelOverride: usedLevelOverride ? true : undefined,
                  capacityOverride: usedCapacityOverride ? true : undefined,
                  studentLevelAtAssignment: usedLevelOverride ? merged.level : undefined,
                  overrideReason:
                    usedLevelOverride || usedCapacityOverride ? cleanedOverrideReason : undefined,
                  overrideAuthorizedBy:
                    usedLevelOverride || usedCapacityOverride ? actorEmail : undefined,
                  changedBy: actorEmail,
                  deviceId,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );

              if (usedLevelOverride || usedCapacityOverride) {
                const overrideKinds = [
                  usedLevelOverride ? `niveau (${merged.level} -> ${liveNextGroup.code})` : null,
                  usedCapacityOverride
                    ? `capacité (${effectiveNextCount + 1}/${effectiveCapacity})`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' + ');

                tx.set(
                  doc(db, 'auditLogs', makeId('log')),
                  stripUndefined({
                    tenantId: TENANT_ID,
                    actionType: 'GROUP_PLACEMENT_OVERRIDE',
                    actorEmail,
                    deviceId,
                    targetCollection: 'groupAssignments',
                    targetId: newAssignId,
                    summary: `Dérogation ${overrideKinds} pour ${merged.firstName} ${merged.lastName} (${merged.matricule})`,
                    details: `Motif : ${cleanedOverrideReason}`,
                    createdAt: serverTimestamp(),
                  })
                );
              }
            }
          });
        },
      });

      await writeAuditLog({
        actionType: 'UPDATE_STUDENT',
        targetCollection: 'students',
        targetId: studentId,
        summary: `Modification dossier élève ${merged.firstName} ${merged.lastName} (${merged.matricule})`,
      });

      if (
        updates.courseStartDate !== current.courseStartDate ||
        updates.status !== current.status ||
        updates.level !== current.level
      ) {
        await runBillingGenerationForStudentList([merged], invoices);
      }
    },
    [
      user,
      userRole,
      deviceId,
      students,
      groupSeats,
      groupAssignments,
      invoices,
      ensureDeviceRegisteredForWrite,
      writeAuditLog,
      runBillingGenerationForStudentList,
    ]
  );

  const recordStudentDeparture = useCallback(
    async (input: {
      studentId: string;
      effectiveDepartureDate: string;
      departureReason: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const current = students.find((s) => s.id === input.studentId);
      if (!current) throw new Error('Élève introuvable.');

      let openAssignments: GroupAssignment[] = [];
      try {
        const gaSnap = await getDocs(
          query(
            collection(db, 'groupAssignments'),
            where('tenantId', '==', TENANT_ID),
            where('studentId', '==', input.studentId)
          )
        );
        openAssignments = gaSnap.docs
          .map((d) => ({ ...(d.data() as GroupAssignment), id: d.id }))
          .filter((a) => !a.endDate);
      } catch {
        openAssignments = groupAssignments.filter(
          (a) => a.studentId === input.studentId && !a.endDate
        );
      }
      const actorEmail = user.email!.toLowerCase();

      await runTransaction(db, async (tx) => {
        const stuRef = doc(db, 'students', input.studentId);
        const stuSnap = await tx.get(stuRef);
        if (!stuSnap.exists()) throw new Error('Élève introuvable.');
        const liveStu = { ...(stuSnap.data() as Student), id: stuSnap.id };

        const grpRef = liveStu.groupId ? doc(db, 'groups', liveStu.groupId) : null;
        const grpSnap = grpRef ? await tx.get(grpRef) : null;
        const oldSeatRef = liveStu.seatId ? doc(db, 'groupSeats', liveStu.seatId) : null;
        const oldSeatSnap = oldSeatRef ? await tx.get(oldSeatRef) : null;
        const openSnaps = await Promise.all(
          openAssignments.map((a) => tx.get(doc(db, 'groupAssignments', a.id)))
        );

        let releasedSeatId: string | undefined;
        if (oldSeatRef && oldSeatSnap?.exists()) {
          const oldSeatData = oldSeatSnap.data() as GroupSeat & { createdAt?: unknown };
          if (oldSeatData.occupied && oldSeatData.studentId === input.studentId) {
            tx.set(oldSeatRef, {
              tenantId: TENANT_ID,
              groupId: oldSeatData.groupId,
              seatNumber: oldSeatData.seatNumber,
              occupied: false,
              studentId: '',
              isOverrideSeat: false,
              deviceId,
              createdAt: oldSeatData.createdAt || serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            releasedSeatId = oldSeatRef.id;
          }
        }

        if (grpRef && grpSnap?.exists() && studentOccupiesGroupSeat(liveStu.status)) {
          const liveGrp = grpSnap.data() as Group;
          const baseCount =
            typeof liveGrp.activeStudentCount === 'number'
              ? liveGrp.activeStudentCount
              : countActiveStudentsInGroup(students, liveStu.groupId);
          tx.update(
            grpRef,
            stripUndefined({
              activeStudentCount: Math.max(0, baseCount - 1),
              lastSeatMutationId: releasedSeatId || liveStu.seatId || undefined,
              deviceId,
              updatedAt: serverTimestamp(),
            })
          );
        }

        tx.update(stuRef, {
          status: 'parti',
          seatId: '',
          seatNumber: 0,
          effectiveDepartureDate: input.effectiveDepartureDate,
          departureReason: input.departureReason.trim() || 'Départ déclaré',
          deviceId,
          updatedAt: serverTimestamp(),
        });

        for (const snapA of openSnaps) {
          if (!snapA.exists()) continue;
          tx.update(snapA.ref, {
            endDate: input.effectiveDepartureDate,
            reason: `Départ effectif : ${input.departureReason.trim()}`,
            changedBy: actorEmail,
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }
      });

      await writeAuditLog({
        actionType: 'STUDENT_DEPARTURE',
        targetCollection: 'students',
        targetId: input.studentId,
        summary: `Départ effectif ${current.firstName} ${current.lastName} au ${input.effectiveDepartureDate} (sans prorata, dettes conservées)`,
      });
    },
    [user, deviceId, students, groupAssignments, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const toggleStudentArchive = useCallback(
    async (
      studentId: string,
      archive: boolean,
      placementOptions?: {
        targetGroupId?: string;
        levelOverride?: boolean;
        capacityOverride?: boolean;
        overrideReason?: string;
      }
    ) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const current = students.find((s) => s.id === studentId);
      if (!current) throw new Error('Élève introuvable.');

      const today = getCurrentAbidjanDate();
      const actorEmail = user.email!.toLowerCase();

      let openAssignments: GroupAssignment[] = [];
      try {
        const gaSnap = await getDocs(
          query(
            collection(db, 'groupAssignments'),
            where('tenantId', '==', TENANT_ID),
            where('studentId', '==', studentId)
          )
        );
        openAssignments = gaSnap.docs
          .map((d) => ({ ...(d.data() as GroupAssignment), id: d.id }))
          .filter((a) => !a.endDate);
      } catch {
        openAssignments = groupAssignments.filter(
          (a) => a.studentId === studentId && !a.endDate
        );
      }

      await reserveGroupSeatOptimistic({
        runAttempt: async () => {
          const targetGroupHint = archive
            ? current.groupId
            : placementOptions?.targetGroupId || current.groupId;
          let latestSeats: GroupSeat[] = [];
          if (!archive && targetGroupHint) {
            try {
              const seatsSnap = await getDocs(
                query(
                  collection(db, 'groupSeats'),
                  where('tenantId', '==', TENANT_ID),
                  where('groupId', '==', targetGroupHint)
                )
              );
              latestSeats = seatsSnap.docs.map((d) => ({ ...(d.data() as GroupSeat), id: d.id }));
            } catch {
              latestSeats = groupSeats.filter((s) => s.groupId === targetGroupHint);
            }
          }

          await runTransaction(db, async (tx) => {
            const stuRef = doc(db, 'students', studentId);
            const stuSnap = await tx.get(stuRef);
            if (!stuSnap.exists()) throw new Error('Élève introuvable.');
            const liveStu = { ...(stuSnap.data() as Student), id: stuSnap.id };

            const targetGroupId = archive
              ? liveStu.groupId
              : placementOptions?.targetGroupId || liveStu.groupId;

            if (!archive && !targetGroupId) {
              throw new Error('Veuillez sélectionner un groupe compatible pour réactiver cet élève.');
            }

            const grpRef = targetGroupId ? doc(db, 'groups', targetGroupId) : null;
            const grpSnap = grpRef ? await tx.get(grpRef) : null;
            const oldSeatRef = liveStu.seatId ? doc(db, 'groupSeats', liveStu.seatId) : null;
            const oldSeatSnap = oldSeatRef ? await tx.get(oldSeatRef) : null;
            const openSnapshots = await Promise.all(
              openAssignments.map((a) => tx.get(doc(db, 'groupAssignments', a.id)))
            );

            if (archive) {
              let releasedSeatId: string | undefined;
              if (oldSeatRef && oldSeatSnap?.exists()) {
                const oldSeatData = oldSeatSnap.data() as GroupSeat & { createdAt?: unknown };
                if (oldSeatData.occupied && oldSeatData.studentId === studentId) {
                  tx.set(oldSeatRef, {
                    tenantId: TENANT_ID,
                    groupId: oldSeatData.groupId,
                    seatNumber: oldSeatData.seatNumber,
                    occupied: false,
                    studentId: '',
                    isOverrideSeat: false,
                    deviceId,
                    createdAt: oldSeatData.createdAt || serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                  releasedSeatId = oldSeatRef.id;
                }
              }

              if (grpRef && grpSnap?.exists() && studentOccupiesGroupSeat(liveStu.status)) {
                const liveGrp = grpSnap.data() as Group;
                const baseCount =
                  typeof liveGrp.activeStudentCount === 'number'
                    ? liveGrp.activeStudentCount
                    : countActiveStudentsInGroup(students, liveStu.groupId);
                tx.update(
                  grpRef,
                  stripUndefined({
                    activeStudentCount: Math.max(0, baseCount - 1),
                    lastSeatMutationId: releasedSeatId || liveStu.seatId || undefined,
                    deviceId,
                    updatedAt: serverTimestamp(),
                  })
                );
              }

              for (const snapA of openSnapshots) {
                if (!snapA.exists()) continue;
                tx.update(snapA.ref, {
                  endDate: today,
                  reason: 'Archivage dossier élève',
                  changedBy: actorEmail,
                  deviceId,
                  updatedAt: serverTimestamp(),
                });
              }

              tx.update(stuRef, {
                preArchiveStatus: liveStu.status,
                status: 'archive',
                seatId: '',
                seatNumber: 0,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            } else {
              if (!grpRef || !grpSnap || !grpSnap.exists()) {
                throw new Error('Le groupe sélectionné est introuvable.');
              }
              const liveGrp = { ...(grpSnap.data() as Group), id: grpSnap.id };
              const restoredStatus: StudentStatus =
                liveStu.preArchiveStatus && liveStu.preArchiveStatus !== 'archive'
                  ? liveStu.preArchiveStatus
                  : 'actif';
              const willOccupy = studentOccupiesGroupSeat(restoredStatus);
              const wasOccupying = studentOccupiesGroupSeat(liveStu.status);

              const baseCount =
                typeof liveGrp.activeStudentCount === 'number'
                  ? liveGrp.activeStudentCount
                  : countActiveStudentsInGroup(students, targetGroupId, studentId);
              const seatCount = latestSeats.filter(
                (s) => s.occupied && s.studentId !== studentId
              ).length;
              const effectiveMemberCount = Math.max(baseCount, seatCount);

              const placement = validateGroupPlacement({
                level: liveStu.level,
                group: liveGrp,
                activeMemberCount: effectiveMemberCount,
                occupiesSeat: willOccupy,
                alreadyOccupiesSeatInGroup: false,
                allowLevelOverride: placementOptions?.levelOverride,
                allowCapacityOverride: placementOptions?.capacityOverride,
                overrideReason: placementOptions?.overrideReason,
                userRole,
              });
              if (!placement.ok) {
                throw new Error(placement.message);
              }

              let targetSeatId = '';
              let targetSeatNumber = 0;
              let isOverrideSeat = false;
              let newSeatRef: ReturnType<typeof doc> | null = null;
              let newSeatSnap: Awaited<ReturnType<typeof tx.get>> | null = null;

              if (willOccupy) {
                const candidate = selectFreeSeatNumber({
                  groupId: targetGroupId,
                  capacity: placement.effectiveCapacity,
                  existingSeats: latestSeats,
                  allowCapacityOverride: placement.usedCapacityOverride,
                  preferredStudentId: studentId,
                });
                if (!candidate) {
                  throw new Error(
                    `Capacité maximale atteinte (${effectiveMemberCount}/${placement.effectiveCapacity}) dans le groupe ${liveGrp.code}.`
                  );
                }
                targetSeatId = candidate.seatId;
                targetSeatNumber = candidate.seatNumber;
                isOverrideSeat = candidate.isOverrideSeat;
                newSeatRef = doc(db, 'groupSeats', targetSeatId);
                newSeatSnap = await tx.get(newSeatRef);
                if (
                  newSeatSnap.exists() &&
                  (newSeatSnap.data() as GroupSeat).occupied &&
                  (newSeatSnap.data() as GroupSeat).studentId !== studentId
                ) {
                  throw new Error(
                    `ATOMIC_CONFLICT: La place n°${targetSeatNumber} vient d’être attribuée à un autre élève.`
                  );
                }
              }

              if (willOccupy && newSeatRef) {
                tx.set(
                  newSeatRef,
                  stripUndefined({
                    tenantId: TENANT_ID,
                    groupId: targetGroupId,
                    seatNumber: targetSeatNumber,
                    occupied: true,
                    studentId,
                    isOverrideSeat,
                    capacityOverrideReason: isOverrideSeat
                      ? placement.cleanedOverrideReason
                      : undefined,
                    overrideAuthorizedBy: isOverrideSeat ? actorEmail : undefined,
                    deviceId,
                    createdAt: newSeatSnap?.exists()
                      ? (newSeatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                      : serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  })
                );

                if (!wasOccupying) {
                  tx.update(grpRef, {
                    activeStudentCount: baseCount + 1,
                    lastSeatMutationId: targetSeatId,
                    deviceId,
                    updatedAt: serverTimestamp(),
                  });
                }
              }

              for (const snapA of openSnapshots) {
                if (!snapA.exists()) continue;
                tx.update(snapA.ref, {
                  endDate: today,
                  reason: 'Clôture avant réactivation',
                  changedBy: actorEmail,
                  deviceId,
                  updatedAt: serverTimestamp(),
                });
              }

              const newAssignId = makeId('ga');
              tx.set(
                doc(db, 'groupAssignments', newAssignId),
                stripUndefined({
                  tenantId: TENANT_ID,
                  studentId,
                  groupId: targetGroupId,
                  groupCode: liveGrp.code || targetGroupId,
                  startDate: today,
                  reason:
                    placement.usedLevelOverride || placement.usedCapacityOverride
                      ? `Réactivation élève avec dérogation (${placement.cleanedOverrideReason})`
                      : 'Réactivation dossier élève',
                  levelOverride: placement.usedLevelOverride ? true : undefined,
                  capacityOverride: placement.usedCapacityOverride ? true : undefined,
                  studentLevelAtAssignment: placement.usedLevelOverride ? liveStu.level : undefined,
                  overrideReason:
                    placement.usedLevelOverride || placement.usedCapacityOverride
                      ? placement.cleanedOverrideReason
                      : undefined,
                  overrideAuthorizedBy:
                    placement.usedLevelOverride || placement.usedCapacityOverride
                      ? actorEmail
                      : undefined,
                  changedBy: actorEmail,
                  deviceId,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );

              if (placement.usedLevelOverride || placement.usedCapacityOverride) {
                const overrideKinds = [
                  placement.usedLevelOverride ? `niveau (${liveStu.level} -> ${liveGrp.code})` : null,
                  placement.usedCapacityOverride
                    ? `capacité (${effectiveMemberCount + 1}/${placement.effectiveCapacity})`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' + ');

                tx.set(
                  doc(db, 'auditLogs', makeId('log')),
                  stripUndefined({
                    tenantId: TENANT_ID,
                    actionType: 'GROUP_PLACEMENT_OVERRIDE',
                    actorEmail,
                    deviceId,
                    targetCollection: 'groupAssignments',
                    targetId: newAssignId,
                    summary: `Dérogation ${overrideKinds} à la réactivation de ${liveStu.firstName} ${liveStu.lastName} (${liveStu.matricule})`,
                    details: `Motif : ${placement.cleanedOverrideReason}`,
                    createdAt: serverTimestamp(),
                  })
                );
              }

              tx.update(stuRef, {
                status: restoredStatus,
                groupId: targetGroupId,
                seatId: willOccupy ? targetSeatId : '',
                seatNumber: willOccupy ? targetSeatNumber : 0,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            }
          });
        },
      });

      await writeAuditLog({
        actionType: archive ? 'ARCHIVE_STUDENT' : 'RESTORE_STUDENT',
        targetCollection: 'students',
        targetId: studentId,
        summary: `${archive ? 'Archivage' : 'Réactivation'} de ${current.firstName} ${current.lastName}`,
      });
    },
    [
      user,
      userRole,
      deviceId,
      students,
      groupSeats,
      groupAssignments,
      ensureDeviceRegisteredForWrite,
      writeAuditLog,
    ]
  );

  // Groups & Schedule History
  const createGroup = useCallback(
    async (input: {
      code: string;
      name: string;
      levels: AcademicLevel[];
      capacity: number;
      room?: string;
      teacherName?: string;
      activeDays: number[];
      startTime: string;
      endTime: string;
      effectiveFromDate: string;
    }): Promise<Group> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const cleanCode = input.code.trim().toUpperCase();
      if (groups.some((g) => g.code.toUpperCase() === cleanCode)) {
        throw new Error(`Le code de groupe ${cleanCode} existe déjà.`);
      }
      const groupId = `group_${cleanCode}_${makeId('g').slice(-6)}`;
      const grp: Group = {
        id: groupId,
        tenantId: TENANT_ID,
        code: cleanCode,
        name: input.name.trim(),
        levels: input.levels,
        capacity: input.capacity,
        activeStudentCount: 0,
        room: input.room?.trim() || undefined,
        teacherName: input.teacherName?.trim() || undefined,
        activeDays: input.activeDays,
        startTime: input.startTime,
        endTime: input.endTime,
        effectiveFromDate: input.effectiveFromDate,
        isArchived: false,
        deviceId,
      };
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'groups', groupId),
        stripUndefined({
          ...grp,
          id: undefined,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      batch.set(
        doc(db, 'groupScheduleHistory', makeId('gsh')),
        stripUndefined({
          tenantId: TENANT_ID,
          groupId,
          groupCode: cleanCode,
          days: input.activeDays,
          startTime: input.startTime,
          endTime: input.endTime,
          capacity: input.capacity,
          room: input.room?.trim() || undefined,
          effectiveFromDate: input.effectiveFromDate,
          reason: 'Création du groupe',
          changedBy: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
        })
      );
      await batch.commit();
      await writeAuditLog({
        actionType: 'CREATE_GROUP',
        targetCollection: 'groups',
        targetId: groupId,
        summary: `Création groupe ${cleanCode} (${input.name})`,
      });
      return grp;
    },
    [user, deviceId, groups, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const updateGroupSchedule = useCallback(
    async (input: {
      groupId: string;
      name?: string;
      levels?: AcademicLevel[];
      capacity: number;
      room?: string;
      teacherName?: string;
      activeDays: number[];
      startTime: string;
      endTime: string;
      effectiveFromDate: string;
      reason: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();

      const [grpSnap, groupStudentsSnap, groupSeatsSnap] = await Promise.all([
        getDoc(doc(db, 'groups', input.groupId)),
        getDocs(
          query(
            collection(db, 'students'),
            where('tenantId', '==', TENANT_ID),
            where('groupId', '==', input.groupId)
          )
        ),
        getDocs(
          query(
            collection(db, 'groupSeats'),
            where('tenantId', '==', TENANT_ID),
            where('groupId', '==', input.groupId)
          )
        ),
      ]);

      const existing = grpSnap.exists()
        ? ({ ...(grpSnap.data() as Group), id: grpSnap.id } as Group)
        : groups.find((g) => g.id === input.groupId);
      if (!existing) throw new Error('Groupe introuvable.');

      const liveStudentsInGroup = groupStudentsSnap.docs.map((d) => ({
        ...(d.data() as Student),
        id: d.id,
      }));
      const liveSeatsInGroup = groupSeatsSnap.docs.map((d) => ({
        ...(d.data() as GroupSeat),
        id: d.id,
      }));
      const occupiedFromStudents = countActiveStudentsInGroup(liveStudentsInGroup, input.groupId);
      const occupiedFromSeats = liveSeatsInGroup.filter((s) => s.occupied).length;
      const occupiedFromCounter =
        typeof existing.activeStudentCount === 'number' ? existing.activeStudentCount : 0;
      const effectiveOccupied = Math.max(occupiedFromStudents, occupiedFromSeats, occupiedFromCounter);

      if (input.capacity < existing.capacity && input.capacity < effectiveOccupied) {
        throw new Error(
          `Impossible de réduire la capacité à ${input.capacity} : le groupe ${existing.code} compte actuellement ${effectiveOccupied} élève(s) occupant une place.`
        );
      }
      if (userRole !== 'owner' && input.capacity > 20 && input.capacity > existing.capacity) {
        throw new Error(
          'La capacité par défaut est limitée à 20 élèves. Seul le propriétaire (owner) peut relever cette limite.'
        );
      }

      // Si la capacité est réduite et que des places occupées dépassent la nouvelle capacité, compacter atomiquement
      if (input.capacity < existing.capacity && liveSeatsInGroup.length > 0) {
        const compactionMoves = planCapacityReductionCompaction({
          groupId: input.groupId,
          newCapacity: input.capacity,
          seats: liveSeatsInGroup,
        });
        for (const move of compactionMoves) {
          await runTransaction(db, async (tx) => {
            const fromRef = doc(db, 'groupSeats', move.fromSeat.id);
            const toRef = doc(db, 'groupSeats', move.toSeatId);
            const stuRef = doc(db, 'students', move.fromSeat.studentId);

            const [fromSnap, toSnap, stuSnap] = await Promise.all([
              tx.get(fromRef),
              tx.get(toRef),
              tx.get(stuRef),
            ]);
            if (!fromSnap.exists() || !stuSnap.exists()) return;
            const liveFrom = fromSnap.data() as GroupSeat & { createdAt?: unknown };
            if (!liveFrom.occupied || liveFrom.studentId !== move.fromSeat.studentId) return;
            if (toSnap.exists() && (toSnap.data() as GroupSeat).occupied) {
              throw new Error(
                `Conflit lors du compactage des places vers le siège n°${move.toSeatNumber}.`
              );
            }

            tx.set(fromRef, {
              tenantId: TENANT_ID,
              groupId: input.groupId,
              seatNumber: liveFrom.seatNumber,
              occupied: false,
              studentId: '',
              isOverrideSeat: false,
              deviceId,
              createdAt: liveFrom.createdAt || serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.set(toRef, {
              tenantId: TENANT_ID,
              groupId: input.groupId,
              seatNumber: move.toSeatNumber,
              occupied: true,
              studentId: move.fromSeat.studentId,
              isOverrideSeat: false,
              deviceId,
              createdAt: toSnap.exists()
                ? (toSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                : serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.update(stuRef, {
              seatId: move.toSeatId,
              seatNumber: move.toSeatNumber,
              deviceId,
              updatedAt: serverTimestamp(),
            });
          });
        }
      }

      const batch = writeBatch(db);
      batch.update(
        doc(db, 'groups', input.groupId),
        stripUndefined({
          name: input.name?.trim() || existing.name,
          levels: input.levels && input.levels.length > 0 ? input.levels : existing.levels,
          capacity: input.capacity,
          room: input.room?.trim() || undefined,
          teacherName: input.teacherName?.trim() || undefined,
          activeDays: input.activeDays,
          startTime: input.startTime,
          endTime: input.endTime,
          effectiveFromDate: input.effectiveFromDate,
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );

      batch.set(
        doc(db, 'groupScheduleHistory', makeId('gsh')),
        stripUndefined({
          tenantId: TENANT_ID,
          groupId: input.groupId,
          groupCode: existing.code,
          days: input.activeDays,
          startTime: input.startTime,
          endTime: input.endTime,
          capacity: input.capacity,
          room: input.room?.trim() || undefined,
          effectiveFromDate: input.effectiveFromDate,
          reason: input.reason.trim() || 'Modification d’horaire',
          changedBy: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
        })
      );

      await batch.commit();
      await writeAuditLog({
        actionType: 'UPDATE_GROUP_SCHEDULE',
        targetCollection: 'groups',
        targetId: input.groupId,
        summary: `Nouvel horaire ${existing.code} à effet du ${input.effectiveFromDate} (séances passées préservées)`,
      });
    },
    [user, userRole, deviceId, groups, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const ensureSessionsForRangeInternal = useCallback(
    async (
      dateStart: string,
      dateEnd: string
    ): Promise<{ count: number; createdSessions: CourseSession[] }> => {
      if (!user || !deviceId) return { count: 0, createdSessions: [] };
      const activeGroups = groups.filter((g) => !g.isArchived);
      if (activeGroups.length === 0) return { count: 0, createdSessions: [] };

      const existingKeys = new Set(sessions.map((s) => `${s.groupId}_${s.date}`));
      const existingIds = new Set(sessions.map((s) => s.id));
      try {
        const liveSnap = await getDocs(
          query(collection(db, 'sessions'), where('tenantId', '==', TENANT_ID))
        );
        liveSnap.forEach((docSnap) => {
          const data = docSnap.data() as Partial<CourseSession>;
          existingIds.add(docSnap.id);
          if (data.groupId && data.date) {
            existingKeys.add(`${data.groupId}_${data.date}`);
          }
        });
      } catch {
        // Fallback sur les séances déjà chargées en mémoire si la lecture réseau échoue
      }

      const createdList: CourseSession[] = [];
      const startMs = Date.parse(`${dateStart}T00:00:00Z`);
      const endMs = Date.parse(`${dateEnd}T00:00:00Z`);
      for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
        const d = new Date(ms);
        const isoDate = d.toISOString().slice(0, 10);
        const dow = d.getUTCDay();

        for (const grp of activeGroups) {
          const sched = resolveScheduleForDate(grp, groupScheduleHistory, isoDate);
          if (!sched.days.includes(dow)) continue;
          const key = `${grp.id}_${isoDate}`;
          const sessionId = `sess_${grp.id}_${isoDate.replace(/-/g, '')}`;
          if (existingKeys.has(key) || existingIds.has(sessionId)) continue;

          const newSession: CourseSession = {
            id: sessionId,
            tenantId: TENANT_ID,
            groupId: grp.id,
            groupCode: grp.code,
            date: isoDate,
            startTime: sched.startTime,
            endTime: sched.endTime,
            room: sched.room,
            status: 'prevue',
            deviceId,
          };
          existingKeys.add(key);
          existingIds.add(sessionId);
          createdList.push(newSession);
        }
      }

      if (createdList.length > 0) {
        await ensureDeviceRegisteredForWrite();
        for (let i = 0; i < createdList.length; i += 400) {
          const chunk = createdList.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const newSession of chunk) {
            batch.set(
              doc(db, 'sessions', newSession.id),
              stripUndefined({
                ...newSession,
                id: undefined,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          }
          await batch.commit();
        }
      }
      return { count: createdList.length, createdSessions: createdList };
    },
    [user, deviceId, groups, sessions, groupScheduleHistory, ensureDeviceRegisteredForWrite]
  );

  const ensureSessionsForRange = useCallback(
    async (dateStart: string, dateEnd: string): Promise<number> => {
      const res = await ensureSessionsForRangeInternal(dateStart, dateEnd);
      return res.count;
    },
    [ensureSessionsForRangeInternal]
  );

  const ensureSessionForDate = useCallback(
    async (groupId: string, date: string): Promise<CourseSession> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (isFutureAttendanceDate(date, getCurrentAbidjanDate())) {
        throw new Error(
          'Ouverture de séance impossible pour une date future (fuseau Abidjan). Utilisez la planification dans Groupes & Séances.'
        );
      }
      const existing = resolveSessionForGroupDate(sessions, groupId, date);
      if (existing) {
        if (existing.status === 'annulee' || existing.status === 'reportee') {
          throw new Error(
            `Une séance ${existing.status === 'annulee' ? 'annulée' : 'reportée'} existe déjà pour ${existing.groupCode} le ${date}. Gérez-la dans Groupes & Séances.`
          );
        }
        return existing;
      }
      const grp = groups.find((g) => g.id === groupId);
      if (!grp || grp.isArchived) {
        throw new Error('Groupe introuvable ou archivé.');
      }

      const sessionId = `sess_${grp.id}_${date.replace(/-/g, '')}`;
      // Contrôle live pour éviter d'écraser une séance existante ou de créer un doublon avec sess_rep_*
      if (isOnline) {
        try {
          const liveMatchesSnap = await getDocs(
            query(collection(db, 'sessions'), where('tenantId', '==', TENANT_ID))
          );
          const liveMatches: CourseSession[] = [];
          liveMatchesSnap.forEach((d) => {
            const data = d.data() as CourseSession;
            if (data.groupId === groupId && data.date === date) {
              liveMatches.push({ ...data, id: d.id });
            }
          });
          const liveExisting = resolveSessionForGroupDate(liveMatches, groupId, date);
          if (liveExisting) {
            if (liveExisting.status === 'annulee' || liveExisting.status === 'reportee') {
              throw new Error(
                `Une séance ${liveExisting.status === 'annulee' ? 'annulée' : 'reportée'} existe déjà pour ${liveExisting.groupCode} le ${date}. Gérez-la dans Groupes & Séances.`
              );
            }
            return liveExisting;
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('existe déjà')) {
            throw err;
          }
          // Poursuite avec création déterministe si la lecture live échoue momentanément
        }
      }

      await ensureDeviceRegisteredForWrite();
      const sched = resolveScheduleForDate(grp, groupScheduleHistory, date);
      const newSession: CourseSession = {
        id: sessionId,
        tenantId: TENANT_ID,
        groupId: grp.id,
        groupCode: grp.code,
        date,
        startTime: sched.startTime,
        endTime: sched.endTime,
        room: sched.room,
        status: 'prevue',
        deviceId,
      };
      await setDoc(
        doc(db, 'sessions', sessionId),
        stripUndefined({
          ...newSession,
          id: undefined,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      return newSession;
    },
    [user, deviceId, isOnline, sessions, groups, groupScheduleHistory, ensureDeviceRegisteredForWrite]
  );

  const updateSessionStatus = useCallback(
    async (input: {
      sessionId: string;
      status: SessionStatus;
      rescheduledToDate?: string;
      newStartTime?: string;
      newEndTime?: string;
      newRoom?: string;
      reason: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const sess = sessions.find((s) => s.id === input.sessionId);
      if (!sess) throw new Error('Séance introuvable.');
      if (sess.status === 'annulee' && userRole !== 'owner') {
        throw new Error('Seul le propriétaire (owner) peut modifier une séance déjà annulée.');
      }

      if (input.status === 'reportee') {
        if (!input.rescheduledToDate) {
          throw new Error('Veuillez choisir une date de report.');
        }
        if (input.rescheduledToDate === sess.date) {
          throw new Error('La date de report doit être différente de la date initiale de la séance.');
        }
        const conflictSession = resolveSessionForGroupDate(
          sessions,
          sess.groupId,
          input.rescheduledToDate
        );
        if (
          conflictSession &&
          conflictSession.id !== sess.id &&
          (conflictSession.status === 'prevue' ||
            conflictSession.status === 'realisee' ||
            conflictSession.status === 'deplacee')
        ) {
          throw new Error(
            `Le groupe ${sess.groupCode} a déjà une séance active le ${input.rescheduledToDate}. Choisissez une autre date.`
          );
        }
        // Contrôle serveur sur l'ID déterministe de report pour éviter d'écraser un report concurrent
        const candidateRepId = `sess_rep_${sess.groupId}_${input.rescheduledToDate.replace(/-/g, '')}`;
        try {
          const liveRepSnap = await getDoc(doc(db, 'sessions', candidateRepId));
          if (liveRepSnap.exists()) {
            const liveRep = liveRepSnap.data() as CourseSession;
            if (
              liveRep.status === 'prevue' ||
              liveRep.status === 'realisee' ||
              liveRep.status === 'deplacee'
            ) {
              throw new Error(
                `Une séance reportée existe déjà pour ${sess.groupCode} le ${input.rescheduledToDate}. Choisissez une autre date.`
              );
            }
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('existe déjà')) {
            throw err;
          }
        }
      }

      const batch = writeBatch(db);
      batch.update(
        doc(db, 'sessions', input.sessionId),
        stripUndefined({
          status: input.status,
          rescheduledToDate: input.rescheduledToDate || undefined,
          startTime: input.newStartTime || sess.startTime,
          endTime: input.newEndTime || sess.endTime,
          room: input.newRoom || sess.room,
          reason: input.reason.trim(),
          modifiedBy: user.email!.toLowerCase(),
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );

      // If postponed to another date, create replacement session
      if (input.status === 'reportee' && input.rescheduledToDate) {
        const repId = `sess_rep_${sess.groupId}_${input.rescheduledToDate.replace(/-/g, '')}`;
        batch.set(
          doc(db, 'sessions', repId),
          stripUndefined({
            tenantId: TENANT_ID,
            groupId: sess.groupId,
            groupCode: sess.groupCode,
            date: input.rescheduledToDate,
            startTime: input.newStartTime || sess.startTime,
            endTime: input.newEndTime || sess.endTime,
            room: input.newRoom || sess.room,
            status: 'prevue',
            rescheduledFromSessionId: sess.id,
            reason: `Report du ${sess.date} : ${input.reason.trim()}`,
            modifiedBy: user.email!.toLowerCase(),
            deviceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      await batch.commit();
      await writeAuditLog({
        actionType: 'UPDATE_SESSION_STATUS',
        targetCollection: 'sessions',
        targetId: input.sessionId,
        summary: `Séance ${sess.groupCode} (${sess.date}) -> ${input.status} (${input.reason})`,
      });
    },
    [user, userRole, deviceId, sessions, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const recordCenterClosure = useCallback(
    async (input: { date: string; endDate?: string; reason: string }): Promise<number> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const startDate = input.date;
      const endDate = input.endDate && input.endDate.trim() ? input.endDate : input.date;
      if (endDate < startDate) {
        throw new Error('La date de fin de fermeture doit être postérieure ou égale à la date de début.');
      }
      const spanDays =
        Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
      if (spanDays > 60) {
        throw new Error('La plage de fermeture exceptionnelle est limitée à 60 jours maximum.');
      }
      await ensureDeviceRegisteredForWrite();
      const { createdSessions } = await ensureSessionsForRangeInternal(startDate, endDate);

      // Fusionner l'état local connu et les séances nouvellement créées (évite l'état React obsolète avant onSnapshot)
      const mergedById = new Map<string, CourseSession>();
      for (const s of sessions) mergedById.set(s.id, s);
      for (const s of createdSessions) mergedById.set(s.id, s);

      const rangeSessions = Array.from(mergedById.values()).filter(
        (s) => s.date >= startDate && s.date <= endDate && s.status !== 'annulee'
      );

      for (let i = 0; i < rangeSessions.length; i += 400) {
        const chunk = rangeSessions.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const s of chunk) {
          batch.update(doc(db, 'sessions', s.id), {
            status: 'annulee',
            isCenterClosure: true,
            reason: `Fermeture centre : ${input.reason.trim()}`,
            modifiedBy: user.email!.toLowerCase(),
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }

      const periodLabel = startDate === endDate ? startDate : `${startDate} -> ${endDate}`;
      await writeAuditLog({
        actionType: 'CENTER_CLOSURE',
        targetCollection: 'sessions',
        targetId: startDate,
        summary: `Fermeture exceptionnelle (${periodLabel}, ${rangeSessions.length} séances annulées) : ${input.reason}`,
      });
      return rangeSessions.length;
    },
    [user, deviceId, ensureDeviceRegisteredForWrite, ensureSessionsForRangeInternal, sessions, writeAuditLog]
  );

  // Execute a single payment atomically against Firestore (idempotent via operations/{operationId})
  const executePaymentTransaction = useCallback(
    async (payload: {
      operationId: string;
      paymentId: string;
      receiptNumber: string;
      studentId: string;
      cashReceived: number;
      creditToUse: number;
      allocations: AllocationSelection[];
      method: PaymentMethod;
      externalRef?: string;
      paperReceipt?: string;
      paymentDate: string;
      paymentDateTimeAbidjan: string;
      notes?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await verifyExpressGate();

      // Fetch live student credits when credit is applied so concurrent or recent credits are never missed
      const creditIdsToCheck = new Set<string>(
        studentCredits
          .filter(
            (c) =>
              c.studentId === payload.studentId &&
              c.status === 'disponible' &&
              c.remainingAmount > 0
          )
          .map((c) => c.id)
      );
      if (payload.creditToUse > 0) {
        try {
          const liveCredSnap = await getDocs(
            query(
              collection(db, 'studentCredits'),
              where('tenantId', '==', TENANT_ID),
              where('studentId', '==', payload.studentId)
            )
          );
          liveCredSnap.forEach((docSnap) => {
            const c = docSnap.data() as StudentCredit;
            if (c.status === 'disponible' && c.remainingAmount > 0) {
              creditIdsToCheck.add(docSnap.id);
            }
          });
        } catch {
          // Conserver les IDs connus si la requête préalable échoue
        }
      }

      const opRef = doc(db, 'operations', payload.operationId);
      const payPeriod =
        payload.paymentDate >= '2026-09-01'
          ? resolveTreasuryPeriodForDate(payload.paymentDate)
          : null;
      const payClosingRef = payPeriod
        ? doc(db, 'cashClosings', buildTreasuryClosingDocId(payPeriod.key))
        : null;
      const txResult = await runTransaction(db, async (tx) => {
        const existingOp = await tx.get(opRef);
        if (existingOp.exists()) {
          const existingPaySnap = await tx.get(doc(db, 'payments', payload.paymentId));
          if (existingPaySnap.exists()) {
            return {
              payDoc: { ...(existingPaySnap.data() as Payment), id: existingPaySnap.id },
              createdAllocs: [] as PaymentAllocation[],
              invUpdates: {} as Record<
                string,
                { amountPaid: number; remainingAmount: number; status: Invoice['status'] }
              >,
            };
          }
          throw new Error('Opération déjà enregistrée côté serveur.');
        }

        if (payClosingRef) {
          const closedSnap = await tx.get(payClosingRef);
          if (closedSnap.exists()) {
            const closedData = closedSnap.data() as CashClosing;
            throw new Error(
              `CONFLICT:La période de trésorerie ${payPeriod!.label} est déjà clôturée (${closedData.reference}). Impossible d’enregistrer un paiement daté du ${payload.paymentDate}.`
            );
          }
        }

        // Read fresh invoices & credits inside transaction
        const freshInvoices: Invoice[] = [];
        for (const alloc of payload.allocations) {
          const invSnap = await tx.get(doc(db, 'invoices', alloc.invoiceId));
          if (!invSnap.exists()) throw new Error(`Échéance introuvable : ${alloc.invoiceId}`);
          freshInvoices.push({ ...(invSnap.data() as Invoice), id: invSnap.id });
        }

        const freshCredits: StudentCredit[] = [];
        for (const credId of creditIdsToCheck) {
          const cSnap = await tx.get(doc(db, 'studentCredits', credId));
          if (cSnap.exists()) {
            freshCredits.push({ ...(cSnap.data() as StudentCredit), id: cSnap.id });
          }
        }

        const plan = buildValidatedPaymentPlan({
          studentId: payload.studentId,
          studentInvoices: freshInvoices,
          availableCredits: freshCredits,
          cashReceived: payload.cashReceived,
          creditToUse: payload.creditToUse,
          allocations: payload.allocations,
        });

        const payDoc: Payment = {
          id: payload.paymentId,
          tenantId: TENANT_ID,
          receiptNumber: payload.receiptNumber,
          studentId: payload.studentId,
          paymentType: plan.paymentType,
          primaryInvoiceId: plan.primaryInvoiceId,
          amountCashReceived: plan.cashReceived,
          creditApplied: plan.creditApplied,
          totalSettled: plan.totalSettled,
          overpaymentCreditGenerated: plan.overpaymentCreditGenerated,
          refundedAmount: 0,
          method: payload.method,
          externalRef: payload.externalRef?.trim() || undefined,
          paperReceipt: payload.paperReceipt?.trim().slice(0, 60) || undefined,
          paymentDate: payload.paymentDate,
          paymentDateTimeAbidjan: payload.paymentDateTimeAbidjan,
          printCount: 1,
          status: 'valide',
          notes: payload.notes?.trim() || undefined,
          operationId: payload.operationId,
          deviceId,
          createdBy: user.email!.toLowerCase(),
        };

        tx.set(
          doc(db, 'payments', payload.paymentId),
          stripUndefined({
            ...payDoc,
            id: undefined,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );

        const createdAllocs: PaymentAllocation[] = [];
        const invUpdates: Record<
          string,
          { amountPaid: number; remainingAmount: number; status: Invoice['status'] }
        > = {};

        for (const alloc of plan.normalizedAllocations) {
          tx.update(doc(db, 'invoices', alloc.invoiceId), {
            amountPaid: alloc.newPaid,
            remainingAmount: alloc.newRemaining,
            status: alloc.newStatus,
            deviceId,
            updatedAt: serverTimestamp(),
          });
          invUpdates[alloc.invoiceId] = {
            amountPaid: alloc.newPaid,
            remainingAmount: alloc.newRemaining,
            status: alloc.newStatus,
          };
          const allocId = makeId('pal');
          const allocDoc: PaymentAllocation = {
            id: allocId,
            tenantId: TENANT_ID,
            paymentId: payload.paymentId,
            invoiceId: alloc.invoiceId,
            studentId: payload.studentId,
            amountAllocated: alloc.amountAllocated,
            allocationSource: 'payment',
            deviceId,
          };
          createdAllocs.push(allocDoc);
          tx.set(doc(db, 'paymentAllocations', allocId), {
            tenantId: TENANT_ID,
            paymentId: payload.paymentId,
            invoiceId: alloc.invoiceId,
            studentId: payload.studentId,
            amountAllocated: alloc.amountAllocated,
            allocationSource: 'payment',
            deviceId,
            createdAt: serverTimestamp(),
          });
        }

        for (const ded of plan.creditDeductions) {
          tx.update(doc(db, 'studentCredits', ded.creditId), {
            remainingAmount: ded.newRemaining,
            status: ded.newStatus,
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }

        if (plan.overpaymentCreditGenerated > 0) {
          const credId = makeId('cred');
          tx.set(doc(db, 'studentCredits', credId), {
            tenantId: TENANT_ID,
            studentId: payload.studentId,
            sourcePaymentId: payload.paymentId,
            initialAmount: plan.overpaymentCreditGenerated,
            remainingAmount: plan.overpaymentCreditGenerated,
            status: 'disponible',
            deviceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId: payload.operationId,
          operationType: 'payment_create',
          targetCollection: 'payments',
          targetId: payload.paymentId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: payload.paymentDateTimeAbidjan,
          createdAt: serverTimestamp(),
        });

        return { payDoc, createdAllocs, invUpdates };
      });

      if (txResult.createdAllocs.length > 0) {
        setOptimisticPaymentSnapshots((prev) => ({
          ...prev,
          [payload.paymentId]: {
            payment: txResult.payDoc,
            allocations: txResult.createdAllocs,
            invoiceUpdates: txResult.invUpdates,
          },
        }));
      }

      const stu = students.find((s) => s.id === payload.studentId);
      if (stu) {
        const updatedInvs =
          Object.keys(txResult.invUpdates).length > 0
            ? invoices.map((inv) => {
                const patch = txResult.invUpdates[inv.id];
                if (!patch) return inv;
                return {
                  ...inv,
                  amountPaid: patch.amountPaid,
                  remainingAmount: patch.remainingAmount,
                  status: patch.status,
                };
              })
            : invoices;
        await syncStudentStandingFromInvoices(stu, updatedInvs);
      }

      await writeAuditLog({
        actionType: 'CREATE_PAYMENT',
        targetCollection: 'payments',
        targetId: payload.paymentId,
        summary: `Encaissement ${payload.receiptNumber} (${payload.cashReceived} FCFA) pour ${stu ? `${stu.firstName} ${stu.lastName}` : payload.studentId}`,
      });

      return txResult.payDoc;
    },
    [
      user,
      deviceId,
      verifyExpressGate,
      studentCredits,
      students,
      invoices,
      syncStudentStandingFromInvoices,
      writeAuditLog,
    ]
  );

  // Execute attendance mark atomically with version conflict check
  const executeAttendanceTransaction = useCallback(
    async (payload: {
      operationId: string;
      attendanceId: string;
      sessionId: string;
      groupId: string;
      studentId: string;
      date: string;
      status: AttendanceStatus;
      expectedVersion: number;
      note?: string;
      correctionReason?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (isFutureAttendanceDate(payload.date, getCurrentAbidjanDate())) {
        throw new Error(
          'Pointage impossible pour une séance à venir : la date sélectionnée est future (fuseau Abidjan).'
        );
      }
      const opRef = doc(db, 'operations', payload.operationId);
      const attRef = doc(db, 'attendances', payload.attendanceId);
      const sessRef = doc(db, 'sessions', payload.sessionId);

      await runTransaction(db, async (tx) => {
        // Toujours exécuter TOUTES les lectures tx.get() avant toute écriture Firestore
        const existingOp = await tx.get(opRef);
        if (existingOp.exists()) return;

        const existingAttSnap = await tx.get(attRef);
        const sessSnap = await tx.get(sessRef);
        if (!sessSnap.exists()) {
          throw new Error('La séance sélectionnée est introuvable.');
        }
        const liveSess = sessSnap.data() as CourseSession;
        if (liveSess.groupId !== payload.groupId) {
          throw new Error('Incohérence séance/groupe : cette séance n’appartient pas au groupe sélectionné.');
        }
        if (isFutureAttendanceDate(liveSess.date, getCurrentAbidjanDate())) {
          throw new Error(
            'Pointage impossible pour une séance à venir : la date de la séance est future (fuseau Abidjan).'
          );
        }
        if (liveSess.status === 'annulee' || liveSess.status === 'reportee') {
          throw new Error('Pointage impossible : cette séance a été annulée ou reportée.');
        }

        if (!existingAttSnap.exists()) {
          tx.set(
            attRef,
            stripUndefined({
              tenantId: TENANT_ID,
              sessionId: payload.sessionId,
              groupId: payload.groupId,
              studentId: payload.studentId,
              date: payload.date,
              status: payload.status,
              note: payload.note?.trim() || undefined,
              version: 1,
              operationId: payload.operationId,
              deviceId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        } else {
          const prev = existingAttSnap.data() as AttendanceRecord;
          if (payload.expectedVersion > 0 && prev.version !== payload.expectedVersion) {
            throw new Error(
              `CONFLICT:Présence modifiée entre-temps sur un autre appareil (version serveur ${prev.version}, attendue ${payload.expectedVersion}).`
            );
          }
          const nextVersion = prev.version + 1;
          tx.update(
            attRef,
            stripUndefined({
              status: payload.status,
              note: payload.note?.trim() || undefined,
              version: nextVersion,
              operationId: payload.operationId,
              deviceId,
              updatedAt: serverTimestamp(),
            })
          );
          if (prev.status !== payload.status) {
            tx.set(doc(db, 'attendanceCorrections', makeId('attc')), {
              tenantId: TENANT_ID,
              attendanceId: payload.attendanceId,
              sessionId: payload.sessionId,
              studentId: payload.studentId,
              previousStatus: prev.status,
              newStatus: payload.status,
              reason: payload.correctionReason?.trim() || 'Correction de pointage',
              correctedBy: user.email!.toLowerCase(),
              deviceId,
              createdAt: serverTimestamp(),
            });
          }
        }

        // Also mark session as 'realisee' if currently 'prevue'
        if (sessSnap.exists() && (sessSnap.data() as CourseSession).status === 'prevue') {
          tx.update(sessRef, {
            status: 'realisee',
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId: payload.operationId,
          operationType: 'attendance_mark',
          targetCollection: 'attendances',
          targetId: payload.attendanceId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: getCurrentAbidjanDateTime(),
          createdAt: serverTimestamp(),
        });
      });
    },
    [user, deviceId]
  );

  // Sync offline queue sequentially when back online
  const syncOfflineQueue = useCallback(async () => {
    if (!user || !deviceId || !isOnline || isSyncingQueue) return;
    const ops = await listOfflineOperations(pinCryptoKey);
    if (ops.length === 0) return;

    setIsSyncingQueue(true);
    try {
      for (const op of ops) {
        if (op.status === 'conflict') continue;
        try {
          if (op.kind === 'payment_create') {
            await executePaymentTransaction(
              op.payload as Parameters<typeof executePaymentTransaction>[0]
            );
          } else if (op.kind === 'attendance_mark') {
            await executeAttendanceTransaction(
              op.payload as Parameters<typeof executeAttendanceTransaction>[0]
            );
          } else if (op.kind === 'expense_create') {
            await verifyExpressGate();
            const p = op.payload as unknown as Expense & { id: string };
            const expPeriod =
              p.expenseDate >= '2026-09-01'
                ? resolveTreasuryPeriodForDate(p.expenseDate)
                : null;
            const expClosingRef = expPeriod
              ? doc(db, 'cashClosings', buildTreasuryClosingDocId(expPeriod.key))
              : null;
            await runTransaction(db, async (tx) => {
              const opRef = doc(db, 'operations', op.operationId);
              if ((await tx.get(opRef)).exists()) return;
              if (expClosingRef) {
                const closedSnap = await tx.get(expClosingRef);
                if (closedSnap.exists()) {
                  const closedData = closedSnap.data() as CashClosing;
                  throw new Error(
                    `CONFLICT:La période ${expPeriod!.label} a été clôturée (${closedData.reference}) avant la synchronisation de cette dépense datée du ${p.expenseDate}.`
                  );
                }
              }
              tx.set(
                doc(db, 'expenses', p.id),
                stripUndefined({
                  ...p,
                  id: undefined,
                  pendingServer: undefined,
                  deviceId,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );
              tx.set(opRef, {
                tenantId: TENANT_ID,
                operationId: op.operationId,
                operationType: 'expense_create',
                targetCollection: 'expenses',
                targetId: p.id,
                deviceId,
                actorUid: user.uid,
                clientTimestamp: op.createdAtAbidjan,
                createdAt: serverTimestamp(),
              });
            });
          } else if (op.kind === 'revenue_create') {
            await verifyExpressGate();
            const p = op.payload as unknown as OtherRevenue & { id: string };
            const revPeriod =
              p.revenueDate >= '2026-09-01'
                ? resolveTreasuryPeriodForDate(p.revenueDate)
                : null;
            const revClosingRef = revPeriod
              ? doc(db, 'cashClosings', buildTreasuryClosingDocId(revPeriod.key))
              : null;
            await runTransaction(db, async (tx) => {
              const opRef = doc(db, 'operations', op.operationId);
              if ((await tx.get(opRef)).exists()) return;
              if (revClosingRef) {
                const closedSnap = await tx.get(revClosingRef);
                if (closedSnap.exists()) {
                  const closedData = closedSnap.data() as CashClosing;
                  throw new Error(
                    `CONFLICT:La période ${revPeriod!.label} a été clôturée (${closedData.reference}) avant la synchronisation de cette recette datée du ${p.revenueDate}.`
                  );
                }
              }
              tx.set(
                doc(db, 'otherRevenues', p.id),
                stripUndefined({
                  ...p,
                  id: undefined,
                  pendingServer: undefined,
                  deviceId,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );
              tx.set(opRef, {
                tenantId: TENANT_ID,
                operationId: op.operationId,
                operationType: 'revenue_create',
                targetCollection: 'otherRevenues',
                targetId: p.id,
                deviceId,
                actorUid: user.uid,
                clientTimestamp: op.createdAtAbidjan,
                createdAt: serverTimestamp(),
              });
            });
          } else if (op.kind === 'reminder_create') {
            await verifyExpressGate();
            const p = op.payload as unknown as ParentReminder & { id: string };
            await runTransaction(db, async (tx) => {
              const opRef = doc(db, 'operations', op.operationId);
              if ((await tx.get(opRef)).exists()) return;
              tx.set(
                doc(db, 'parentReminders', p.id),
                stripUndefined({
                  ...p,
                  id: undefined,
                  pendingServer: undefined,
                  deviceId,
                  createdAt: serverTimestamp(),
                })
              );
              tx.set(opRef, {
                tenantId: TENANT_ID,
                operationId: op.operationId,
                operationType: 'reminder_create',
                targetCollection: 'parentReminders',
                targetId: p.id,
                deviceId,
                actorUid: user.uid,
                clientTimestamp: op.createdAtAbidjan,
                createdAt: serverTimestamp(),
              });
            });
          }
          await removeOfflineOperation(op.operationId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isConflict =
            msg.startsWith('CONFLICT:') ||
            msg.includes('soldée') ||
            msg.includes('dépasse le solde');
          await enqueueOfflineOperation(
            {
              ...op,
              status: isConflict ? 'conflict' : 'failed',
              errorMessage: msg.replace(/^CONFLICT:/, ''),
              conflictDetails: isConflict ? msg.replace(/^CONFLICT:/, '') : undefined,
              attempts: op.attempts + 1,
            },
            pinCryptoKey
          );
        }
      }
      await refreshOfflineQueue();
    } finally {
      setIsSyncingQueue(false);
    }
  }, [
    user,
    deviceId,
    isOnline,
    isSyncingQueue,
    pinCryptoKey,
    executePaymentTransaction,
    executeAttendanceTransaction,
    verifyExpressGate,
    refreshOfflineQueue,
  ]);

  useEffect(() => {
    if (isOnline && user && deviceSessionToken && !isPinLocked) {
      syncOfflineQueue().catch(() => {});
    }
  }, [isOnline, user, deviceSessionToken, isPinLocked, syncOfflineQueue]);

  const discardOfflineOperation = useCallback(
    async (operationId: string) => {
      await removeOfflineOperation(operationId);
      await refreshOfflineQueue();
    },
    [refreshOfflineQueue]
  );

  const resolveConflictWithOverwrite = useCallback(
    async (operationId: string) => {
      const ops = await listOfflineOperations(pinCryptoKey);
      const target = ops.find((o) => o.operationId === operationId);
      if (!target) return;
      if (target.kind === 'attendance_mark') {
        const p = target.payload as {
          attendanceId: string;
          status: AttendanceStatus;
          note?: string;
          correctionReason?: string;
        };
        let resolvedVersion = attendances.find((a) => a.id === p.attendanceId)?.version ?? 0;
        if (isOnline) {
          try {
            const liveSnap = await getDoc(doc(db, 'attendances', p.attendanceId));
            if (liveSnap.exists()) {
              const liveData = liveSnap.data() as Partial<AttendanceRecord>;
              if (typeof liveData.version === 'number') {
                resolvedVersion = liveData.version;
              }
            } else {
              resolvedVersion = 0;
            }
          } catch {
            // Repli sur la version locale connue si la lecture serveur échoue
          }
        }
        const mergedReason = p.correctionReason?.trim()
          ? `${p.correctionReason.trim()} (conflit résolu manuellement)`
          : 'Résolution manuelle de conflit hors ligne';
        await enqueueOfflineOperation(
          {
            ...target,
            status: 'pending_server',
            errorMessage: undefined,
            conflictDetails: undefined,
            payload: {
              ...target.payload,
              note: p.note,
              expectedVersion: resolvedVersion,
              correctionReason: mergedReason,
            },
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        await syncOfflineQueue();
      }
    },
    [pinCryptoKey, isOnline, attendances, refreshOfflineQueue, syncOfflineQueue]
  );

  const reconcileAbsenceNotificationAfterMark = useCallback(
    async (input: {
      sessionId: string;
      studentId: string;
      status: AttendanceStatus;
      attendanceVersion: number;
      correctionReason?: string;
    }): Promise<'prepared' | 'cancelled' | 'unchanged'> => {
      if (!user || !deviceId) return 'unchanged';
      const nowAbidjan = getCurrentAbidjanDateTime();
      const actorEmail = user.email!.toLowerCase();

      // Si la présence est corrigée vers un autre statut que absent_non_justifie,
      // annuler automatiquement toute notification non envoyée liée à cette séance/élève.
      if (input.status !== 'absent_non_justifie') {
        const toCancel = findNotificationsToCancelAfterCorrection(absenceNotifications, {
          sessionId: input.sessionId,
          studentId: input.studentId,
          newStatus: input.status,
        });
        if (toCancel.length === 0) return 'unchanged';
        for (const notif of toCancel) {
          const reason = input.correctionReason?.trim()
            ? `Pointage corrigé : ${input.correctionReason.trim()}`
            : `Pointage corrigé (${input.status})`;
          await updateDoc(doc(db, 'absenceNotifications', notif.id), {
            status: 'annulee',
            attendanceStatus: input.status,
            attendanceVersion: Math.max(1, input.attendanceVersion),
            cancelledBy: actorEmail,
            cancelledAtAbidjan: nowAbidjan,
            cancelReason: reason.slice(0, 280),
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }
        return 'cancelled';
      }

      const sess = sessions.find((s) => s.id === input.sessionId);
      const stu = students.find((s) => s.id === input.studentId);
      if (!sess || !stu) return 'unchanged';

      const grp = groups.find((g) => g.id === sess.groupId) || null;
      const config = normalizeAbsenceNotificationConfig(centerSettings);
      const built = buildAbsenceNotificationDraft({
        student: stu,
        session: sess,
        group: grp,
        groupScheduleHistory,
        sessions,
        attendances,
        existingNotifications: absenceNotifications,
        attendanceStatus: input.status,
        attendanceVersion: input.attendanceVersion,
        config,
        actorEmail,
        nowAbidjan,
        deviceId,
        tenantId: TENANT_ID,
      });

      if (!built) return 'unchanged';

      const { draft, isRequalification } = built;
      const notifRef = doc(db, 'absenceNotifications', draft.id);

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(notifRef);
        if (!snap.exists()) {
          tx.set(
            notifRef,
            stripUndefined({
              ...draft,
              id: undefined,
              pendingServer: undefined,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
          return;
        }
        const live = snap.data() as AbsenceNotification;
        // Prévention absolue des doublons et protection des envois confirmés
        if (live.status === 'envoyee' || (live.status !== 'annulee' && !isRequalification)) {
          return;
        }
        if (live.status === 'annulee') {
          tx.update(
            notifRef,
            stripUndefined({
              nextSessionDate: draft.nextSessionDate ?? deleteField(),
              nextSessionTime: draft.nextSessionTime ?? deleteField(),
              recipientName: draft.recipientName,
              recipientPhone: draft.recipientPhone ?? deleteField(),
              attendanceStatus: draft.attendanceStatus,
              attendanceVersion: draft.attendanceVersion,
              absenceCount: draft.absenceCount,
              kind: draft.kind,
              status: draft.status,
              messageBody: draft.messageBody,
              missingFields: draft.missingFields ?? deleteField(),
              followUpSuppressed: draft.followUpSuppressed ?? deleteField(),
              followUpSuppressedReason: draft.followUpSuppressedReason ?? deleteField(),
              approvedBy: deleteField(),
              approvedAtAbidjan: deleteField(),
              cancelledBy: deleteField(),
              cancelledAtAbidjan: deleteField(),
              cancelReason: deleteField(),
              lastError: deleteField(),
              deviceId,
              updatedAt: serverTimestamp(),
            })
          );
        }
      });

      return 'prepared';
    },
    [
      user,
      deviceId,
      absenceNotifications,
      sessions,
      students,
      groups,
      groupScheduleHistory,
      attendances,
      centerSettings,
    ]
  );

  // Attendance Actions
  const markAttendance = useCallback(
    async (input: {
      sessionId: string;
      groupId: string;
      studentId: string;
      date: string;
      status: AttendanceStatus;
      note?: string;
      correctionReason?: string;
    }): Promise<{ queuedOffline: boolean; notificationStatus?: 'prepared' | 'cancelled' | 'unchanged' | 'error' }> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (isFutureAttendanceDate(input.date, getCurrentAbidjanDate())) {
        throw new Error(
          'Pointage impossible pour une séance à venir : la date sélectionnée est future (fuseau Abidjan).'
        );
      }
      const localSess = sessions.find((s) => s.id === input.sessionId);
      if (localSess && (localSess.status === 'annulee' || localSess.status === 'reportee')) {
        throw new Error('Pointage impossible : cette séance a été annulée ou reportée.');
      }

      const attendanceId = `att_${input.sessionId}_${input.studentId}`;
      const rawExisting = attendances.find((a) => a.id === attendanceId);
      const operationId = makeId('opatt');

      // Compter les opérations hors ligne non en conflit déjà en file pour chaîner expectedVersion
      let queuedNonConflictCount = 0;
      if (!isOnline) {
        const queuedOps = await listOfflineOperations(pinCryptoKey);
        queuedNonConflictCount = queuedOps.filter(
          (op) =>
            op.kind === 'attendance_mark' &&
            op.status !== 'conflict' &&
            (op.payload as { attendanceId?: string }).attendanceId === attendanceId
        ).length;
      }

      const expectedVersion = computeNextExpectedAttendanceVersion(
        rawExisting?.version,
        queuedNonConflictCount
      );

      const payload = {
        operationId,
        attendanceId,
        sessionId: input.sessionId,
        groupId: input.groupId,
        studentId: input.studentId,
        date: input.date,
        status: input.status,
        expectedVersion,
        note: input.note,
        correctionReason: input.correctionReason,
      };

      if (!isOnline) {
        await enqueueOfflineOperation(
          {
            operationId,
            kind: 'attendance_mark',
            payload,
            createdAtAbidjan: getCurrentAbidjanDateTime(),
            status: 'pending_server',
            attempts: 0,
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        return { queuedOffline: true, notificationStatus: 'unchanged' };
      }

      await ensureDeviceRegisteredForWrite();
      await executeAttendanceTransaction(payload);

      let notificationStatus: 'prepared' | 'cancelled' | 'unchanged' | 'error' = 'unchanged';
      const nextAttVersion = rawExisting ? rawExisting.version + 1 : 1;
      try {
        notificationStatus = await reconcileAbsenceNotificationAfterMark({
          sessionId: input.sessionId,
          studentId: input.studentId,
          status: input.status,
          attendanceVersion: nextAttVersion,
          correctionReason: input.correctionReason,
        });
      } catch (notifErr) {
        console.warn('Notification d’absence non préparée automatiquement :', notifErr);
        notificationStatus = 'error';
      }

      return { queuedOffline: false, notificationStatus };
    },
    [
      user,
      deviceId,
      sessions,
      attendances,
      isOnline,
      pinCryptoKey,
      refreshOfflineQueue,
      ensureDeviceRegisteredForWrite,
      executeAttendanceTransaction,
      reconcileAbsenceNotificationAfterMark,
    ]
  );

  const approveAbsenceNotification = useCallback(
    async (input: {
      notifId: string;
      messageBody: string;
      recipientName?: string;
      recipientPhone?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const trimmedMsg = input.messageBody.trim();
      if (!trimmedMsg) throw new Error('Le message ne peut pas être vide.');
      const notif = absenceNotifications.find((n) => n.id === input.notifId);
      if (!notif) throw new Error('Notification introuvable.');
      if (!canTransitionAbsenceNotificationStatus(notif.status, 'approuvee')) {
        throw new Error('Cette notification ne peut plus être modifiée (déjà envoyée ou annulée).');
      }
      const nextPhone =
        input.recipientPhone !== undefined ? input.recipientPhone.trim() : notif.recipientPhone || '';
      if (!formatCiPhoneForWhatsApp(nextPhone)) {
        throw new Error('Numéro du parent manquant ou invalide. Corrigez-le avant d’approuver.');
      }
      const nextName =
        input.recipientName !== undefined && input.recipientName.trim()
          ? input.recipientName.trim().slice(0, 160)
          : notif.recipientName;

      await ensureDeviceRegisteredForWrite();
      const nowAbidjan = getCurrentAbidjanDateTime();
      const nextMissing = (notif.missingFields || []).filter(
        (m) =>
          m !== 'Téléphone parent invalide ou manquant' &&
          (nextName === 'Parent' ? true : m !== 'Nom/prénom du parent')
      );

      await updateDoc(
        doc(db, 'absenceNotifications', notif.id),
        stripUndefined({
          messageBody: trimmedMsg.slice(0, 1800),
          recipientName: nextName,
          recipientPhone: nextPhone.slice(0, 40),
          missingFields: nextMissing.length > 0 ? nextMissing : deleteField(),
          status: 'approuvee',
          approvedBy: user.email!.toLowerCase(),
          approvedAtAbidjan: nowAbidjan,
          lastError: deleteField(),
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );
      await writeAuditLog({
        actionType: 'APPROVE_ABSENCE_NOTIFICATION',
        targetCollection: 'absenceNotifications',
        targetId: notif.id,
        summary: `Notification d’absence approuvée pour ${notif.studentName} (${notif.groupCode} · ${notif.absenceDate})`,
      });
    },
    [user, deviceId, absenceNotifications, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const markAbsenceNotificationSent = useCallback(
    async (input: {
      notifId: string;
      messageBody?: string;
      recipientName?: string;
      recipientPhone?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const notif = absenceNotifications.find((n) => n.id === input.notifId);
      if (!notif) throw new Error('Notification introuvable.');
      if (!canTransitionAbsenceNotificationStatus(notif.status, 'envoyee')) {
        throw new Error('Cette notification a déjà été envoyée ou a été annulée.');
      }
      const finalPhone =
        input.recipientPhone !== undefined ? input.recipientPhone.trim() : notif.recipientPhone || '';
      if (!formatCiPhoneForWhatsApp(finalPhone)) {
        throw new Error('Numéro du parent manquant ou invalide. Impossible de confirmer l’envoi.');
      }
      const finalMsg = (input.messageBody ?? notif.messageBody).trim();
      if (!finalMsg) throw new Error('Le message ne peut pas être vide.');
      const finalName =
        input.recipientName !== undefined && input.recipientName.trim()
          ? input.recipientName.trim().slice(0, 160)
          : notif.recipientName;

      await ensureDeviceRegisteredForWrite();
      const today = getCurrentAbidjanDate();
      const nowAbidjan = getCurrentAbidjanDateTime();
      const actorEmail = user.email!.toLowerCase();
      const reminderId = makeId('rem');
      const opId = makeId('oprem');
      const notifRef = doc(db, 'absenceNotifications', notif.id);
      const reminderRef = doc(db, 'parentReminders', reminderId);
      const opRef = doc(db, 'operations', opId);

      await runTransaction(db, async (tx) => {
        const snap = await tx.get(notifRef);
        const existingOp = await tx.get(opRef);
        if (existingOp.exists()) return;
        if (!snap.exists()) throw new Error('Notification introuvable sur le serveur.');
        const live = snap.data() as AbsenceNotification;
        if (live.status === 'envoyee') return;
        if (live.status === 'annulee') {
          throw new Error('Cette notification a été annulée entre-temps.');
        }

        const nextMissing = (live.missingFields || []).filter(
          (m) =>
            m !== 'Téléphone parent invalide ou manquant' &&
            (finalName === 'Parent' ? true : m !== 'Nom/prénom du parent')
        );

        tx.set(reminderRef, {
          tenantId: TENANT_ID,
          studentId: live.studentId,
          reminderDate: today,
          reminderDateTimeAbidjan: nowAbidjan,
          channel: 'whatsapp',
          kind: 'autre',
          summary: buildReminderSummaryFromNotification(live),
          sentBy: actorEmail,
          deviceId,
          createdAt: serverTimestamp(),
        });

        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId: opId,
          operationType: 'reminder_create',
          targetCollection: 'parentReminders',
          targetId: reminderId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: nowAbidjan,
          createdAt: serverTimestamp(),
        });

        tx.update(
          notifRef,
          stripUndefined({
            messageBody: finalMsg.slice(0, 1800),
            recipientName: finalName,
            recipientPhone: finalPhone.slice(0, 40),
            missingFields: nextMissing.length > 0 ? nextMissing : deleteField(),
            status: 'envoyee',
            approvedBy: live.approvedBy || actorEmail,
            approvedAtAbidjan: live.approvedAtAbidjan || nowAbidjan,
            sentBy: actorEmail,
            sentAtAbidjan: nowAbidjan,
            lastError: deleteField(),
            reminderId,
            deviceId,
            updatedAt: serverTimestamp(),
          })
        );
      });

      await writeAuditLog({
        actionType: 'SEND_ABSENCE_NOTIFICATION',
        targetCollection: 'absenceNotifications',
        targetId: notif.id,
        summary: `Notification d’absence envoyée (${notif.kind}) à ${finalName} pour ${notif.studentName}`,
      });
    },
    [user, deviceId, absenceNotifications, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const markAbsenceNotificationError = useCallback(
    async (input: { notifId: string; errorMessage: string }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const notif = absenceNotifications.find((n) => n.id === input.notifId);
      if (!notif) throw new Error('Notification introuvable.');
      if (!canTransitionAbsenceNotificationStatus(notif.status, 'erreur_envoi')) {
        throw new Error('Impossible de marquer en erreur une notification déjà envoyée.');
      }
      const errMsg = input.errorMessage.trim() || 'Échec d’envoi ou numéro invalide';
      await ensureDeviceRegisteredForWrite();
      await updateDoc(doc(db, 'absenceNotifications', notif.id), {
        status: 'erreur_envoi',
        lastError: errMsg.slice(0, 300),
        deviceId,
        updatedAt: serverTimestamp(),
      });
    },
    [user, deviceId, absenceNotifications, ensureDeviceRegisteredForWrite]
  );

  const retryAbsenceNotification = useCallback(
    async (input: {
      notifId: string;
      messageBody?: string;
      recipientName?: string;
      recipientPhone?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const notif = absenceNotifications.find((n) => n.id === input.notifId);
      if (!notif) throw new Error('Notification introuvable.');
      if (!canTransitionAbsenceNotificationStatus(notif.status, 'en_attente_validation')) {
        throw new Error('Impossible de réessayer cette notification.');
      }
      const nextPhone =
        input.recipientPhone !== undefined ? input.recipientPhone.trim() : notif.recipientPhone || '';
      const hasValidPhone = Boolean(formatCiPhoneForWhatsApp(nextPhone));
      const nextName =
        input.recipientName !== undefined && input.recipientName.trim()
          ? input.recipientName.trim().slice(0, 160)
          : notif.recipientName;
      const nextMsg = (input.messageBody ?? notif.messageBody).trim();
      if (!nextMsg) throw new Error('Le message ne peut pas être vide.');

      const missing = (notif.missingFields || []).filter(
        (m) => m !== 'Téléphone parent invalide ou manquant'
      );
      if (!hasValidPhone) missing.push('Téléphone parent invalide ou manquant');

      await ensureDeviceRegisteredForWrite();
      await updateDoc(
        doc(db, 'absenceNotifications', notif.id),
        stripUndefined({
          messageBody: nextMsg.slice(0, 1800),
          recipientName: nextName,
          recipientPhone: nextPhone ? nextPhone.slice(0, 40) : deleteField(),
          missingFields: missing.length > 0 ? missing : deleteField(),
          status: 'en_attente_validation',
          lastError: deleteField(),
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );
    },
    [user, deviceId, absenceNotifications, ensureDeviceRegisteredForWrite]
  );

  const cancelAbsenceNotification = useCallback(
    async (input: { notifId: string; reason: string }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const notif = absenceNotifications.find((n) => n.id === input.notifId);
      if (!notif) throw new Error('Notification introuvable.');
      if (!canTransitionAbsenceNotificationStatus(notif.status, 'annulee')) {
        throw new Error('Une notification déjà envoyée ne peut pas être annulée.');
      }
      await ensureDeviceRegisteredForWrite();
      await updateDoc(doc(db, 'absenceNotifications', notif.id), {
        status: 'annulee',
        cancelledBy: user.email!.toLowerCase(),
        cancelledAtAbidjan: getCurrentAbidjanDateTime(),
        cancelReason: (input.reason.trim() || 'Annulée par le responsable').slice(0, 280),
        deviceId,
        updatedAt: serverTimestamp(),
      });
    },
    [user, deviceId, absenceNotifications, ensureDeviceRegisteredForWrite]
  );

  const markAllPresentForSession = useCallback(
    async (session: CourseSession): Promise<{ count: number; queuedOffline: boolean }> => {
      if (isFutureAttendanceDate(session.date, getCurrentAbidjanDate())) {
        throw new Error(
          'Pointage groupé impossible pour une séance à venir : la date sélectionnée est future (fuseau Abidjan).'
        );
      }
      if (session.status === 'annulee' || session.status === 'reportee') {
        throw new Error('Pointage groupé impossible : cette séance a été annulée ou reportée.');
      }
      // Ne marque STRICTEMENT que les élèves non pointés (jamais d'écrasement d'absent/retard/présent)
      const currentQueued = await listOfflineOperations(pinCryptoKey);
      const effectiveAttendances: Array<Pick<AttendanceRecord, 'sessionId' | 'studentId' | 'status'>> = [
        ...attendances,
      ];
      for (const op of currentQueued) {
        if (op.kind !== 'attendance_mark' || op.status === 'conflict') continue;
        const p = op.payload as {
          sessionId: string;
          studentId: string;
          status: AttendanceStatus;
        };
        effectiveAttendances.push({
          sessionId: p.sessionId,
          studentId: p.studentId,
          status: p.status,
        });
      }
      const unmarkedStudents = selectUnmarkedStudentsForSession(
        students,
        effectiveAttendances,
        session
      );
      let queuedAny = false;
      for (const stu of unmarkedStudents) {
        const res = await markAttendance({
          sessionId: session.id,
          groupId: session.groupId,
          studentId: stu.id,
          date: session.date,
          status: 'present',
        });
        if (res.queuedOffline) queuedAny = true;
      }
      return { count: unmarkedStudents.length, queuedOffline: queuedAny };
    },
    [students, attendances, pinCryptoKey, markAttendance]
  );

  // Payments, Refunds, Expenses, Other Revenues, Adjustments, Cash Closings
  const recordPaymentInternal = useCallback(
    async (
      input: {
        studentId: string;
        cashReceived: number;
        creditToUse: number;
        allocations: AllocationSelection[];
        method: PaymentMethod;
        externalRef?: string;
        paperReceipt?: string;
        paymentDate: string;
        notes?: string;
      },
      extraExistingCodes: string[] = []
    ): Promise<{ payment: Payment; queuedOffline: boolean }> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');

      const closedForPayDate = findClosedTreasuryPeriodForDate(input.paymentDate, cashClosings);
      if (closedForPayDate) {
        throw new Error(
          `Impossible d’enregistrer un paiement daté du ${input.paymentDate} : la période de trésorerie est déjà clôturée (${closedForPayDate.reference}). Choisissez une date dans la période ouverte.`
        );
      }

      // Pre-validate locally first (prevents invalid offline queueing)
      const studentInvoices = invoices.filter((i) => i.studentId === input.studentId);
      const studentCreds = studentCredits.filter((c) => c.studentId === input.studentId);
      const previewPlan = buildValidatedPaymentPlan({
        studentId: input.studentId,
        studentInvoices,
        availableCredits: studentCreds,
        cashReceived: input.cashReceived,
        creditToUse: input.creditToUse,
        allocations: input.allocations,
      });

      const operationId = makeId('oppay');
      const paymentId = makeId('pay');
      const year = input.paymentDate.slice(0, 4) || getCurrentAbidjanDate().slice(0, 4);
      const offlinePendingCodes = offlineQueue
        .filter((o) => o.kind === 'payment_create')
        .map((o) => String((o.payload as { receiptNumber?: string }).receiptNumber || ''));
      const receiptNumber = computeNextSequentialCode({
        existingCodes: [
          ...payments.map((p) => p.receiptNumber),
          ...offlinePendingCodes,
          ...extraExistingCodes,
        ],
        prefix: `REC-${year}-`,
        padLength: 4,
        offlineSuffix: !isOnline ? deviceId.slice(-4).toUpperCase() : undefined,
      });
      const paymentDateTimeAbidjan = getCurrentAbidjanDateTime();

      const normalizedPaperReceipt = input.paperReceipt?.trim().slice(0, 60) || undefined;
      const txPayload = {
        operationId,
        paymentId,
        receiptNumber,
        studentId: input.studentId,
        cashReceived: input.cashReceived,
        creditToUse: input.creditToUse,
        allocations: input.allocations,
        method: input.method,
        externalRef: input.externalRef,
        paperReceipt: normalizedPaperReceipt,
        paymentDate: input.paymentDate,
        paymentDateTimeAbidjan,
        notes: input.notes,
      };

      const provisionalPayment: Payment = {
        id: paymentId,
        tenantId: TENANT_ID,
        receiptNumber,
        studentId: input.studentId,
        paymentType: previewPlan.paymentType,
        primaryInvoiceId: previewPlan.primaryInvoiceId,
        amountCashReceived: previewPlan.cashReceived,
        creditApplied: previewPlan.creditApplied,
        totalSettled: previewPlan.totalSettled,
        overpaymentCreditGenerated: previewPlan.overpaymentCreditGenerated,
        refundedAmount: 0,
        method: input.method,
        externalRef: input.externalRef?.trim() || undefined,
        paperReceipt: normalizedPaperReceipt,
        paymentDate: input.paymentDate,
        paymentDateTimeAbidjan,
        printCount: 1,
        status: 'valide',
        notes: input.notes?.trim() || undefined,
        operationId,
        deviceId,
        createdBy: user.email!.toLowerCase(),
        pendingServer: true,
      };

      if (!isOnline) {
        await enqueueOfflineOperation(
          {
            operationId,
            kind: 'payment_create',
            payload: txPayload,
            createdAtAbidjan: paymentDateTimeAbidjan,
            status: 'pending_server',
            attempts: 0,
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        return { payment: provisionalPayment, queuedOffline: true };
      }

      const confirmed = await executePaymentTransaction(txPayload);
      return { payment: confirmed, queuedOffline: false };
    },
    [
      user,
      deviceId,
      invoices,
      studentCredits,
      payments,
      cashClosings,
      offlineQueue,
      isOnline,
      pinCryptoKey,
      refreshOfflineQueue,
      executePaymentTransaction,
    ]
  );

  const recordPayment = useCallback(
    async (input: {
      studentId: string;
      cashReceived: number;
      creditToUse: number;
      allocations: AllocationSelection[];
      method: PaymentMethod;
      externalRef?: string;
      paperReceipt?: string;
      paymentDate: string;
      notes?: string;
    }): Promise<{ payment: Payment; queuedOffline: boolean }> => {
      return recordPaymentInternal(input);
    },
    [recordPaymentInternal]
  );

  const recordFamilyGroupedPayment = useCallback(
    async (input: {
      entries: Array<{
        studentId: string;
        cashReceived: number;
        creditToUse: number;
        allocations: AllocationSelection[];
      }>;
      method: PaymentMethod;
      externalRef?: string;
      paperReceipt?: string;
      paymentDate: string;
      notes?: string;
    }): Promise<{ payments: Payment[]; queuedOffline: boolean }> => {
      // Pré-valider TOUS les enfants de la fratrie avant toute écriture Firestore
      validateFamilyGroupedEntries({
        entries: input.entries,
        invoices,
        studentCredits,
      });

      const createdPayments: Payment[] = [];
      const createdCodes: string[] = [];
      let queuedAny = false;
      const baseNote = input.notes?.trim();
      const groupedNote = baseNote
        ? `Paiement groupé fratrie — ${baseNote}`
        : 'Paiement groupé fratrie';

      for (const entry of input.entries) {
        const res = await recordPaymentInternal(
          {
            studentId: entry.studentId,
            cashReceived: entry.cashReceived,
            creditToUse: entry.creditToUse,
            allocations: entry.allocations,
            method: input.method,
            externalRef: input.externalRef,
            paperReceipt: input.paperReceipt,
            paymentDate: input.paymentDate,
            notes: groupedNote,
          },
          createdCodes
        );
        createdPayments.push(res.payment);
        createdCodes.push(res.payment.receiptNumber);
        if (res.queuedOffline) queuedAny = true;
      }

      return { payments: createdPayments, queuedOffline: queuedAny };
    },
    [invoices, studentCredits, recordPaymentInternal]
  );

  const incrementPaymentPrintCount = useCallback(
    async (paymentId: string) => {
      if (!user || !deviceId) return;
      await ensureDeviceRegisteredForWrite();
      await runTransaction(db, async (tx) => {
        const payRef = doc(db, 'payments', paymentId);
        const paySnap = await tx.get(payRef);
        if (!paySnap.exists()) return;
        const fresh = paySnap.data() as Payment;
        const currentCount =
          typeof fresh.printCount === 'number' && fresh.printCount >= 1 ? fresh.printCount : 1;
        tx.update(payRef, {
          printCount: currentCount + 1,
          deviceId,
          updatedAt: serverTimestamp(),
        });
      });
    },
    [user, deviceId, ensureDeviceRegisteredForWrite]
  );

  const recordRefund = useCallback(
    async (input: {
      paymentId: string;
      amount: number;
      method: PaymentMethod;
      externalRef?: string;
      reason: string;
      refundDate: string;
    }): Promise<Refund> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const closedForRefundDate = findClosedTreasuryPeriodForDate(input.refundDate, cashClosings);
      if (closedForRefundDate) {
        throw new Error(
          `Impossible d’enregistrer un remboursement daté du ${input.refundDate} : la période de trésorerie est déjà clôturée (${closedForRefundDate.reference}).`
        );
      }
      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const targetPayment = payments.find((p) => p.id === input.paymentId);
      if (!targetPayment) throw new Error('Paiement source introuvable.');
      const maxRefundable = getMaxRefundableAmount(targetPayment, refunds);
      if (input.amount <= 0 || input.amount > maxRefundable) {
        throw new Error(
          `Montant remboursable invalide : maximum autorisé ${maxRefundable.toLocaleString('fr-FR')} FCFA.`
        );
      }

      const refundId = makeId('ref');
      const operationId = makeId('opref');
      const year = input.refundDate.slice(0, 4);
      const refundReceiptNumber = computeNextSequentialCode({
        existingCodes: refunds.map((r) => r.refundReceiptNumber),
        prefix: `RMB-${year}-`,
        padLength: 4,
      });

      const refObj: Refund = {
        id: refundId,
        tenantId: TENANT_ID,
        refundReceiptNumber,
        studentId: targetPayment.studentId,
        paymentId: targetPayment.id,
        amount: input.amount,
        method: input.method,
        externalRef: input.externalRef?.trim() || undefined,
        reason: input.reason.trim(),
        refundDate: input.refundDate,
        operationId,
        deviceId,
        createdBy: user.email!.toLowerCase(),
      };

      // Pré-collecte des IDs de crédits liés au paiement source (complétée et re-lue par tx.get en transaction)
      const candidateCreditIds = new Set<string>(
        studentCredits
          .filter((c) => c.sourcePaymentId === targetPayment.id)
          .map((c) => c.id)
      );
      try {
        const liveCredSnap = await getDocs(
          query(
            collection(db, 'studentCredits'),
            where('tenantId', '==', TENANT_ID),
            where('sourcePaymentId', '==', targetPayment.id)
          )
        );
        liveCredSnap.forEach((docSnap) => candidateCreditIds.add(docSnap.id));
      } catch {
        // Si la pré-requête échoue, la transaction re-lit les IDs déjà connus et refuse si un trop-perçu est introuvable
      }

      // Pré-validation rapide côté client (la garantie réelle est rejouée sur snapshots frais dans la transaction)
      const localLinkedCredits = studentCredits.filter(
        (c) => c.sourcePaymentId === targetPayment.id
      );
      if (targetPayment.overpaymentCreditGenerated > 0 && candidateCreditIds.size === localLinkedCredits.length) {
        computeRefundCreditSyncPlan({
          payment: targetPayment,
          refundAmount: input.amount,
          sourceCredits: localLinkedCredits,
        });
      }

      const refPeriod =
        input.refundDate >= '2026-09-01' ? resolveTreasuryPeriodForDate(input.refundDate) : null;
      const refClosingRef = refPeriod
        ? doc(db, 'cashClosings', buildTreasuryClosingDocId(refPeriod.key))
        : null;
      const opRef = doc(db, 'operations', operationId);

      const txOutcome = await runTransaction(db, async (tx) => {
        const payRef = doc(db, 'payments', targetPayment.id);
        return executeAtomicRefundPlan({
          refundAmount: input.amount,
          periodLabel: refPeriod?.label || input.refundDate,
          tx: {
            hasOperation: async () => (await tx.get(opRef)).exists(),
            getClosedPeriodReference: async () => {
              if (!refClosingRef) return null;
              const closedSnap = await tx.get(refClosingRef);
              if (!closedSnap.exists()) return null;
              return (closedSnap.data() as CashClosing).reference;
            },
            getPayment: async () => {
              const paySnap = await tx.get(payRef);
              if (!paySnap.exists()) return null;
              return { ...(paySnap.data() as Payment), id: paySnap.id };
            },
            getLinkedCredits: async () => {
              const freshCredits: StudentCredit[] = [];
              for (const credId of Array.from(candidateCreditIds).sort()) {
                const cSnap = await tx.get(doc(db, 'studentCredits', credId));
                if (cSnap.exists()) {
                  freshCredits.push({ ...(cSnap.data() as StudentCredit), id: cSnap.id });
                }
              }
              return freshCredits;
            },
            updatePaymentRefundedAmount: (newRefundedAmount) => {
              tx.update(payRef, {
                refundedAmount: newRefundedAmount,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            },
            updateCredit: (upd) => {
              tx.update(doc(db, 'studentCredits', upd.creditId), {
                remainingAmount: upd.newRemaining,
                status: upd.newStatus,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            },
            createRefund: () => {
              tx.set(
                doc(db, 'refunds', refundId),
                stripUndefined({
                  ...refObj,
                  id: undefined,
                  createdAt: serverTimestamp(),
                })
              );
            },
            createOperation: () => {
              tx.set(opRef, {
                tenantId: TENANT_ID,
                operationId,
                operationType: 'refund_create',
                targetCollection: 'refunds',
                targetId: refundId,
                deviceId,
                actorUid: user.uid,
                clientTimestamp: getCurrentAbidjanDateTime(),
                createdAt: serverTimestamp(),
              });
            },
          },
        });
      });

      const creditDetail =
        txOutcome.plan && txOutcome.plan.creditUpdates.length > 0
          ? ` · crédits synchronisés : ${txOutcome.plan.creditUpdates
              .map((u) => `${u.creditId} (−${u.deductedAmount} FCFA → ${u.newStatus})`)
              .join(', ')}`
          : '';

      await writeAuditLog({
        actionType: 'CREATE_REFUND',
        targetCollection: 'refunds',
        targetId: refundId,
        summary: `Remboursement ${refundReceiptNumber} de ${input.amount} FCFA sur ${targetPayment.receiptNumber}${creditDetail}`,
      });

      return refObj;
    },
    [
      user,
      deviceId,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      payments,
      refunds,
      studentCredits,
      cashClosings,
      writeAuditLog,
    ]
  );

  const recordExpense = useCallback(
    async (input: {
      category: string;
      description: string;
      amount: number;
      method: PaymentMethod;
      externalRef?: string;
      expenseDate: string;
    }): Promise<{ expense: Expense; queuedOffline: boolean }> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (input.amount <= 0) throw new Error('Le montant de la dépense doit être supérieur à 0 FCFA.');
      const closedForExpDate = findClosedTreasuryPeriodForDate(input.expenseDate, cashClosings);
      if (closedForExpDate) {
        throw new Error(
          `Impossible d’enregistrer une dépense datée du ${input.expenseDate} : la période de trésorerie est déjà clôturée (${closedForExpDate.reference}). Choisissez une date dans la période ouverte.`
        );
      }

      const expenseId = makeId('exp');
      const operationId = makeId('opexp');
      const expYear = input.expenseDate.slice(0, 4) || getCurrentAbidjanDate().slice(0, 4);
      const reference = computeNextSequentialCode({
        existingCodes: expenses.map((e) => e.reference),
        prefix: `DEP-${expYear}-`,
        padLength: 4,
        offlineSuffix: !isOnline ? deviceId.slice(-4).toUpperCase() : undefined,
      });
      const expObj: Expense = {
        id: expenseId,
        tenantId: TENANT_ID,
        reference,
        category: input.category.trim(),
        description: input.description.trim(),
        amount: input.amount,
        method: input.method,
        externalRef: input.externalRef?.trim().slice(0, 100) || undefined,
        expenseDate: input.expenseDate,
        status: 'validee',
        operationId,
        deviceId,
        createdBy: user.email!.toLowerCase(),
      };

      if (!isOnline) {
        await enqueueOfflineOperation(
          {
            operationId,
            kind: 'expense_create',
            payload: expObj as unknown as Record<string, unknown>,
            createdAtAbidjan: getCurrentAbidjanDateTime(),
            status: 'pending_server',
            attempts: 0,
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        return { expense: { ...expObj, pendingServer: true }, queuedOffline: true };
      }

      await verifyExpressGate();
      const expPeriod =
        input.expenseDate >= '2026-09-01' ? resolveTreasuryPeriodForDate(input.expenseDate) : null;
      const expClosingRef = expPeriod
        ? doc(db, 'cashClosings', buildTreasuryClosingDocId(expPeriod.key))
        : null;
      await runTransaction(db, async (tx) => {
        const opRef = doc(db, 'operations', operationId);
        if ((await tx.get(opRef)).exists()) return;
        if (expClosingRef) {
          const closedSnap = await tx.get(expClosingRef);
          if (closedSnap.exists()) {
            const closedData = closedSnap.data() as CashClosing;
            throw new Error(
              `La période de trésorerie ${expPeriod!.label} est déjà clôturée (${closedData.reference}). Dépense antidatée bloquée.`
            );
          }
        }
        tx.set(
          doc(db, 'expenses', expenseId),
          stripUndefined({
            ...expObj,
            id: undefined,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId,
          operationType: 'expense_create',
          targetCollection: 'expenses',
          targetId: expenseId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: getCurrentAbidjanDateTime(),
          createdAt: serverTimestamp(),
        });
      });

      await writeAuditLog({
        actionType: 'CREATE_EXPENSE',
        targetCollection: 'expenses',
        targetId: expenseId,
        summary: `Dépense ${reference} (${input.amount} FCFA) : ${input.category}`,
      });

      return { expense: expObj, queuedOffline: false };
    },
    [
      user,
      deviceId,
      expenses,
      cashClosings,
      isOnline,
      pinCryptoKey,
      refreshOfflineQueue,
      verifyExpressGate,
      writeAuditLog,
    ]
  );

  const recordOtherRevenue = useCallback(
    async (input: {
      category: string;
      description: string;
      amount: number;
      method: PaymentMethod;
      externalRef?: string;
      revenueDate: string;
    }): Promise<{ revenue: OtherRevenue; queuedOffline: boolean }> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (input.amount <= 0) throw new Error('Le montant de la recette doit être supérieur à 0 FCFA.');
      const closedForRevDate = findClosedTreasuryPeriodForDate(input.revenueDate, cashClosings);
      if (closedForRevDate) {
        throw new Error(
          `Impossible d’enregistrer une recette datée du ${input.revenueDate} : la période de trésorerie est déjà clôturée (${closedForRevDate.reference}). Choisissez une date dans la période ouverte.`
        );
      }

      const revenueId = makeId('rev');
      const operationId = makeId('oprev');
      const revYear = input.revenueDate.slice(0, 4) || getCurrentAbidjanDate().slice(0, 4);
      const reference = computeNextSequentialCode({
        existingCodes: otherRevenues.map((r) => r.reference),
        prefix: `REC-AUT-${revYear}-`,
        padLength: 4,
        offlineSuffix: !isOnline ? deviceId.slice(-4).toUpperCase() : undefined,
      });
      const revObj: OtherRevenue = {
        id: revenueId,
        tenantId: TENANT_ID,
        reference,
        category: input.category.trim(),
        description: input.description.trim(),
        amount: input.amount,
        method: input.method,
        externalRef: input.externalRef?.trim().slice(0, 100) || undefined,
        revenueDate: input.revenueDate,
        status: 'validee',
        operationId,
        deviceId,
        createdBy: user.email!.toLowerCase(),
      };

      if (!isOnline) {
        await enqueueOfflineOperation(
          {
            operationId,
            kind: 'revenue_create',
            payload: revObj as unknown as Record<string, unknown>,
            createdAtAbidjan: getCurrentAbidjanDateTime(),
            status: 'pending_server',
            attempts: 0,
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        return { revenue: { ...revObj, pendingServer: true }, queuedOffline: true };
      }

      await verifyExpressGate();
      const revPeriod =
        input.revenueDate >= '2026-09-01' ? resolveTreasuryPeriodForDate(input.revenueDate) : null;
      const revClosingRef = revPeriod
        ? doc(db, 'cashClosings', buildTreasuryClosingDocId(revPeriod.key))
        : null;
      await runTransaction(db, async (tx) => {
        const opRef = doc(db, 'operations', operationId);
        if ((await tx.get(opRef)).exists()) return;
        if (revClosingRef) {
          const closedSnap = await tx.get(revClosingRef);
          if (closedSnap.exists()) {
            const closedData = closedSnap.data() as CashClosing;
            throw new Error(
              `La période de trésorerie ${revPeriod!.label} est déjà clôturée (${closedData.reference}). Recette antidatée bloquée.`
            );
          }
        }
        tx.set(
          doc(db, 'otherRevenues', revenueId),
          stripUndefined({
            ...revObj,
            id: undefined,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId,
          operationType: 'revenue_create',
          targetCollection: 'otherRevenues',
          targetId: revenueId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: getCurrentAbidjanDateTime(),
          createdAt: serverTimestamp(),
        });
      });

      await writeAuditLog({
        actionType: 'CREATE_OTHER_REVENUE',
        targetCollection: 'otherRevenues',
        targetId: revenueId,
        summary: `Autre recette ${reference} (${input.amount} FCFA) : ${input.category}`,
      });

      return { revenue: revObj, queuedOffline: false };
    },
    [
      user,
      deviceId,
      otherRevenues,
      cashClosings,
      isOnline,
      pinCryptoKey,
      refreshOfflineQueue,
      verifyExpressGate,
      writeAuditLog,
    ]
  );

  const createFinancialAdjustment = useCallback(
    async (input: {
      targetCollection: 'payments' | 'expenses' | 'otherRevenues';
      targetId: string;
      reason: string;
      postClosingConfirmed?: boolean;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const trimmedReason = input.reason.trim();
      if (!trimmedReason || trimmedReason.length < 3) {
        throw new Error('Le motif de l’écriture corrective est obligatoire (au moins 3 caractères).');
      }
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour enregistrer une écriture corrective.');
      }
      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const isOwnerAccount =
        userRole === 'owner' || (user.email || '').toLowerCase() === OWNER_EMAIL;

      const adjustmentId = makeId('adj');
      const year = getCurrentAbidjanDate().slice(0, 4);
      const reference = computeNextSequentialCode({
        existingCodes: financialAdjustments.map((a) => a.reference),
        prefix: `CORR-${year}-`,
        padLength: 4,
      });

      let linkedAllocsForTx: PaymentAllocation[] = [];
      let candidateCreditIds = new Set<string>();
      if (input.targetCollection === 'payments') {
        const paySnap = await getDoc(doc(db, 'payments', input.targetId));
        if (!paySnap.exists()) throw new Error('Paiement introuvable ou déjà annulé.');
        const payData = paySnap.data() as Payment;

        const allocSnap = await getDocs(
          query(
            collection(db, 'paymentAllocations'),
            where('tenantId', '==', TENANT_ID),
            where('paymentId', '==', input.targetId)
          )
        );
        linkedAllocsForTx = allocSnap.docs.map((d) => ({
          ...(d.data() as PaymentAllocation),
          id: d.id,
        }));
        if (linkedAllocsForTx.length === 0) {
          linkedAllocsForTx = paymentAllocations.filter((a) => a.paymentId === input.targetId);
        }

        const credSnap = await getDocs(
          query(
            collection(db, 'studentCredits'),
            where('tenantId', '==', TENANT_ID),
            where('studentId', '==', payData.studentId)
          )
        );
        credSnap.forEach((d) => candidateCreditIds.add(d.id));
        for (const c of studentCredits) {
          if (c.studentId === payData.studentId) candidateCreditIds.add(c.id);
        }
      }

      const resolvePostClosingGuard = async (
        tx: Parameters<Parameters<typeof runTransaction>[1]>[0],
        entryDate: string
      ): Promise<CashClosing | null> => {
        let closed = findClosedTreasuryPeriodForDate(entryDate, cashClosings);
        if (!closed && entryDate >= '2026-09-01') {
          const period = resolveTreasuryPeriodForDate(entryDate);
          const snap = await tx.get(doc(db, 'cashClosings', buildTreasuryClosingDocId(period.key)));
          if (snap.exists()) {
            closed = { ...(snap.data() as CashClosing), id: snap.id };
          }
        }
        if (closed) {
          if (!isOwnerAccount) {
            throw new Error(
              `Cette écriture appartient à une période de trésorerie clôturée (${closed.reference}). Seul le propriétaire peut autoriser une correction exceptionnelle documentée.`
            );
          }
          if (!input.postClosingConfirmed) {
            throw new Error(
              `Cette écriture appartient à la période clôturée ${closed.reference}. Confirmez explicitement la correction exceptionnelle post-clôture.`
            );
          }
          if (trimmedReason.length < 10) {
            throw new Error(
              'Une correction exceptionnelle post-clôture exige une justification détaillée (au moins 10 caractères).'
            );
          }
        }
        return closed;
      };

      const txOutcome = await runTransaction(db, async (tx) => {
        const targetRef = doc(db, input.targetCollection, input.targetId);
        const targetSnap = await tx.get(targetRef);
        if (!targetSnap.exists()) {
          throw new Error('Écriture cible introuvable.');
        }

        if (input.targetCollection === 'expenses') {
          const exp = targetSnap.data() as Expense;
          if (exp.status === 'annulee') {
            throw new Error('Dépense introuvable ou déjà annulée.');
          }
          const closed = await resolvePostClosingGuard(tx, exp.expenseDate);
          const finalReason = closed
            ? `[POST-CLÔTURE ${closed.reference}] ${trimmedReason}`.slice(0, 300)
            : trimmedReason.slice(0, 300);
          tx.set(doc(db, 'financialAdjustments', adjustmentId), {
            tenantId: TENANT_ID,
            reference,
            targetCollection: input.targetCollection,
            targetId: input.targetId,
            adjustmentType: 'annulation_depense',
            amountDelta: exp.amount,
            reason: finalReason,
            authorEmail: user.email!.toLowerCase(),
            deviceId,
            createdAt: serverTimestamp(),
          });
          tx.update(targetRef, {
            status: 'annulee',
            correctionRefId: adjustmentId,
            deviceId,
            updatedAt: serverTimestamp(),
          });
          return {
            cancelledStudentId: null as string | null,
            updatedInvoicesForStudent: [] as Invoice[],
            postClosingRef: closed?.reference || null,
            finalReason,
          };
        }

        if (input.targetCollection === 'otherRevenues') {
          const rev = targetSnap.data() as OtherRevenue;
          if (rev.status === 'annulee') {
            throw new Error('Recette introuvable ou déjà annulée.');
          }
          const closed = await resolvePostClosingGuard(tx, rev.revenueDate);
          const finalReason = closed
            ? `[POST-CLÔTURE ${closed.reference}] ${trimmedReason}`.slice(0, 300)
            : trimmedReason.slice(0, 300);
          tx.set(doc(db, 'financialAdjustments', adjustmentId), {
            tenantId: TENANT_ID,
            reference,
            targetCollection: input.targetCollection,
            targetId: input.targetId,
            adjustmentType: 'annulation_recette',
            amountDelta: -rev.amount,
            reason: finalReason,
            authorEmail: user.email!.toLowerCase(),
            deviceId,
            createdAt: serverTimestamp(),
          });
          tx.update(targetRef, {
            status: 'annulee',
            correctionRefId: adjustmentId,
            deviceId,
            updatedAt: serverTimestamp(),
          });
          return {
            cancelledStudentId: null as string | null,
            updatedInvoicesForStudent: [] as Invoice[],
            postClosingRef: closed?.reference || null,
            finalReason,
          };
        }

        // Paiement : lectures fraîches des échéances, crédits et clôture avant toute écriture
        const freshPay: Payment = { ...(targetSnap.data() as Payment), id: targetSnap.id };
        const closed = await resolvePostClosingGuard(tx, freshPay.paymentDate);
        const freshInvoiceSnaps = new Map<string, Invoice>();
        for (const alloc of linkedAllocsForTx) {
          if (!freshInvoiceSnaps.has(alloc.invoiceId)) {
            const invSnap = await tx.get(doc(db, 'invoices', alloc.invoiceId));
            if (invSnap.exists()) {
              freshInvoiceSnaps.set(alloc.invoiceId, { ...(invSnap.data() as Invoice), id: invSnap.id });
            }
          }
        }
        const freshCredits: StudentCredit[] = [];
        for (const credId of candidateCreditIds) {
          const cSnap = await tx.get(doc(db, 'studentCredits', credId));
          if (cSnap.exists()) {
            freshCredits.push({ ...(cSnap.data() as StudentCredit), id: cSnap.id });
          }
        }

        const paymentCancelPlan = computePaymentCancellationPlan({
          payment: freshPay,
          studentCredits: freshCredits,
        });

        const finalReason = closed
          ? `[POST-CLÔTURE ${closed.reference}] ${trimmedReason}`.slice(0, 300)
          : trimmedReason.slice(0, 300);

        tx.set(doc(db, 'financialAdjustments', adjustmentId), {
          tenantId: TENANT_ID,
          reference,
          targetCollection: input.targetCollection,
          targetId: input.targetId,
          adjustmentType: 'annulation_paiement',
          amountDelta: -freshPay.amountCashReceived,
          reason: finalReason,
          authorEmail: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
        });

        tx.update(targetRef, {
          status: 'annule',
          correctionRefId: adjustmentId,
          deviceId,
          updatedAt: serverTimestamp(),
        });

        const accumulatedReversedByInv = new Map<string, number>();
        for (const alloc of linkedAllocsForTx) {
          accumulatedReversedByInv.set(
            alloc.invoiceId,
            (accumulatedReversedByInv.get(alloc.invoiceId) || 0) + alloc.amountAllocated
          );
        }

        const updatedInvoicesForStudent: Invoice[] = [];
        for (const [invId, reverseAmount] of accumulatedReversedByInv.entries()) {
          const inv = freshInvoiceSnaps.get(invId);
          if (!inv) continue;
          const newPaid = Math.max(0, inv.amountPaid - reverseAmount);
          const newRem = inv.amountDue - newPaid;
          const nextStatus = (newPaid === 0 ? 'non_payee' : 'partielle') as Invoice['status'];
          tx.update(doc(db, 'invoices', inv.id), {
            amountPaid: newPaid,
            remainingAmount: newRem,
            status: nextStatus,
            deviceId,
            updatedAt: serverTimestamp(),
          });
          updatedInvoicesForStudent.push({
            ...inv,
            amountPaid: newPaid,
            remainingAmount: newRem,
            status: nextStatus,
          });
        }

        for (const credId of paymentCancelPlan.creditsToVoidIds) {
          tx.update(doc(db, 'studentCredits', credId), {
            remainingAmount: 0,
            status: 'epuise',
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }

        if (paymentCancelPlan.creditAmountToRestore > 0) {
          const restoredCredId = makeId('cred');
          tx.set(doc(db, 'studentCredits', restoredCredId), {
            tenantId: TENANT_ID,
            studentId: freshPay.studentId,
            sourcePaymentId: freshPay.id,
            initialAmount: paymentCancelPlan.creditAmountToRestore,
            remainingAmount: paymentCancelPlan.creditAmountToRestore,
            status: 'disponible',
            deviceId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        return {
          cancelledStudentId: freshPay.studentId,
          updatedInvoicesForStudent,
          postClosingRef: closed?.reference || null,
          finalReason,
        };
      });

      if (txOutcome.cancelledStudentId) {
        const stu = students.find((s) => s.id === txOutcome.cancelledStudentId);
        if (stu) {
          const mergedStudentInvoices = invoices
            .filter((i) => i.studentId === stu.id)
            .map((i) => txOutcome.updatedInvoicesForStudent.find((u) => u.id === i.id) || i);
          await syncStudentStandingFromInvoices(stu, mergedStudentInvoices).catch(() => {});
        }
      }

      await writeAuditLog({
        actionType: txOutcome.postClosingRef ? 'POST_CLOSING_ADJUSTMENT' : 'FINANCIAL_ADJUSTMENT',
        targetCollection: input.targetCollection,
        targetId: input.targetId,
        summary: `Écriture corrective ${reference} : ${txOutcome.finalReason}`.slice(0, 240),
      });
    },
    [
      user,
      userRole,
      deviceId,
      isOnline,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      cashClosings,
      financialAdjustments,
      studentCredits,
      paymentAllocations,
      invoices,
      students,
      syncStudentStandingFromInvoices,
      writeAuditLog,
    ]
  );

  const createCashClosing = useCallback(
    async (input: {
      closingDate: string;
      closingScope?: ClosingScope;
      periodKey?: string;
      periodStartDate?: string;
      periodEndDate?: string;
      totalInflows?: number;
      totalOutflows?: number;
      openingCashBalance: number;
      cashInflows: number;
      cashOutflows: number;
      theoreticalCashBalance: number;
      countedCashBalance: number;
      varianceJustification?: string;
      waveTotal: number;
      orangeTotal: number;
      mtnTotal: number;
      moovTotal?: number;
      transferTotal: number;
      checkTotal: number;
    }): Promise<CashClosing> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour enregistrer une clôture définitive.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.closingDate || '').trim())) {
        throw new Error('Date de clôture invalide (format AAAA-MM-JJ requis).');
      }

      const numericFields = [
        input.openingCashBalance,
        input.cashInflows,
        input.cashOutflows,
        input.theoreticalCashBalance,
        input.countedCashBalance,
        input.waveTotal,
        input.orangeTotal,
        input.mtnTotal,
        input.moovTotal ?? 0,
        input.transferTotal,
        input.checkTotal,
      ];
      if (!numericFields.every((n) => typeof n === 'number' && Number.isFinite(n))) {
        throw new Error('Tous les montants de clôture doivent être numériques et finis.');
      }
      if (input.cashInflows < 0 || input.cashOutflows < 0 || input.countedCashBalance < 0) {
        throw new Error('Les entrées, sorties et le montant compté ne peuvent pas être négatifs.');
      }
      const expectedTheoretical =
        input.openingCashBalance + input.cashInflows - input.cashOutflows;
      if (input.theoreticalCashBalance !== expectedTheoretical) {
        throw new Error(
          `Incohérence arithmétique : solde théorique (${input.theoreticalCashBalance}) ≠ ouverture + entrées − sorties (${expectedTheoretical}).`
        );
      }

      const variance = input.countedCashBalance - expectedTheoretical;
      const trimmedJustif = input.varianceJustification?.trim() || '';
      if (variance !== 0 && trimmedJustif.length < 3) {
        throw new Error(
          'Un écart de trésorerie ou de caisse existe : une justification écrite (au moins 3 caractères) est obligatoire avant clôture.'
        );
      }

      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const isGlobalTreasury = input.closingScope === 'tresorerie_globale';
      if (isGlobalTreasury) {
        if (!input.periodKey || !input.periodStartDate || !input.periodEndDate) {
          throw new Error('Les bornes de la période fixe sont obligatoires pour une clôture globale.');
        }
        if (input.periodKey !== `${input.periodStartDate}__${input.periodEndDate}`) {
          throw new Error('Clé de période incohérente avec les dates de début et de fin.');
        }
        if (input.closingDate !== input.periodEndDate) {
          throw new Error('La date de clôture globale doit correspondre à la date de fin de période.');
        }
        const duplicate = cashClosings.find(
          (c) => c.closingScope === 'tresorerie_globale' && c.periodKey === input.periodKey
        );
        if (duplicate) {
          throw new Error(
            `Cette période de trésorerie est déjà clôturée (${duplicate.reference}).`
          );
        }
        const overlapping = cashClosings.find(
          (c) =>
            c.closingScope === 'tresorerie_globale' &&
            c.periodStartDate &&
            c.periodEndDate &&
            !(c.periodEndDate < input.periodStartDate! || c.periodStartDate > input.periodEndDate!)
        );
        if (overlapping) {
          throw new Error(
            `Chevauchement détecté avec la clôture périodique existante ${overlapping.reference}.`
          );
        }
      }

      // Identifiant déterministe pour tresorerie_globale (verrou anti-concurrence atomique) ;
      // identifiant historique clot_* préservé pour caisse_especes.
      const closingId = isGlobalTreasury
        ? buildTreasuryClosingDocId(input.periodKey!)
        : makeId('clot');
      const compactDate = input.closingDate.replace(/-/g, '');
      const prefix = isGlobalTreasury ? `TRES-${compactDate}-` : `CLOT-${compactDate}-`;
      const reference = computeNextSequentialCode({
        existingCodes: cashClosings.map((c) => c.reference),
        prefix,
        padLength: 2,
      });

      const closingObj: CashClosing = {
        id: closingId,
        tenantId: TENANT_ID,
        reference,
        closingDate: input.closingDate,
        closingScope: input.closingScope,
        periodKey: input.periodKey,
        periodStartDate: input.periodStartDate,
        periodEndDate: input.periodEndDate,
        totalInflows: isGlobalTreasury ? input.cashInflows : input.totalInflows,
        totalOutflows: isGlobalTreasury ? input.cashOutflows : input.totalOutflows,
        openingCashBalance: input.openingCashBalance,
        cashInflows: input.cashInflows,
        cashOutflows: input.cashOutflows,
        theoreticalCashBalance: expectedTheoretical,
        countedCashBalance: input.countedCashBalance,
        variance,
        varianceJustification: variance !== 0 ? trimmedJustif.slice(0, 300) : undefined,
        waveTotal: input.waveTotal,
        orangeTotal: input.orangeTotal,
        mtnTotal: input.mtnTotal,
        moovTotal: input.moovTotal ?? 0,
        transferTotal: input.transferTotal,
        checkTotal: input.checkTotal,
        closedBy: user.email!.toLowerCase(),
        deviceId,
      };

      const closingRef = doc(db, 'cashClosings', closingId);
      await runTransaction(db, async (tx) => {
        const existingSnap = await tx.get(closingRef);
        if (existingSnap.exists()) {
          const existingClosing = existingSnap.data() as CashClosing;
          throw new Error(
            isGlobalTreasury
              ? `Cette période de trésorerie a déjà été clôturée simultanément (${existingClosing.reference}).`
              : `Une clôture identique existe déjà (${existingClosing.reference}).`
          );
        }
        tx.set(
          closingRef,
          stripUndefined({
            ...closingObj,
            id: undefined,
            createdAt: serverTimestamp(),
          })
        );
      });

      await writeAuditLog({
        actionType: 'CASH_CLOSING',
        targetCollection: 'cashClosings',
        targetId: closingId,
        summary: isGlobalTreasury
          ? `Clôture trésorerie périodique ${reference} (${input.periodStartDate} → ${input.periodEndDate}) — Disponible ${input.countedCashBalance} FCFA (écart ${variance} FCFA)`
          : `Clôture de caisse ${reference} — Compté ${input.countedCashBalance} FCFA (écart ${variance} FCFA)`,
      });

      return closingObj;
    },
    [
      user,
      deviceId,
      isOnline,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      cashClosings,
      writeAuditLog,
    ]
  );

  // Journal des relances parents (immuable, compatible hors-ligne)
  const recordParentReminder = useCallback(
    async (input: {
      studentId: string;
      invoiceIds?: string[];
      channel: ReminderChannel;
      kind: ReminderKind;
      summary: string;
    }): Promise<ParentReminder> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const trimmedSummary = input.summary.trim();
      if (!trimmedSummary) {
        throw new Error('Veuillez saisir un résumé court de la relance.');
      }

      const reminderId = makeId('rem');
      const operationId = makeId('oprem');
      const today = getCurrentAbidjanDate();
      const nowAbidjan = getCurrentAbidjanDateTime();
      const cleanInvoiceIds =
        input.invoiceIds && input.invoiceIds.length > 0 ? input.invoiceIds.slice(0, 20) : undefined;

      const reminderObj: ParentReminder = {
        id: reminderId,
        tenantId: TENANT_ID,
        studentId: input.studentId,
        invoiceIds: cleanInvoiceIds,
        reminderDate: today,
        reminderDateTimeAbidjan: nowAbidjan,
        channel: input.channel,
        kind: input.kind,
        summary: trimmedSummary.slice(0, 380),
        sentBy: user.email!.toLowerCase(),
        deviceId,
      };

      if (!isOnline) {
        await enqueueOfflineOperation(
          {
            operationId,
            kind: 'reminder_create',
            payload: reminderObj as unknown as Record<string, unknown>,
            createdAtAbidjan: nowAbidjan,
            status: 'pending_server',
            attempts: 0,
          },
          pinCryptoKey
        );
        await refreshOfflineQueue();
        return { ...reminderObj, pendingServer: true };
      }

      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      await runTransaction(db, async (tx) => {
        const opRef = doc(db, 'operations', operationId);
        if ((await tx.get(opRef)).exists()) return;
        tx.set(
          doc(db, 'parentReminders', reminderId),
          stripUndefined({
            ...reminderObj,
            id: undefined,
            createdAt: serverTimestamp(),
          })
        );
        tx.set(opRef, {
          tenantId: TENANT_ID,
          operationId,
          operationType: 'reminder_create',
          targetCollection: 'parentReminders',
          targetId: reminderId,
          deviceId,
          actorUid: user.uid,
          clientTimestamp: nowAbidjan,
          createdAt: serverTimestamp(),
        });
      });

      await writeAuditLog({
        actionType: 'RECORD_PARENT_REMINDER',
        targetCollection: 'parentReminders',
        targetId: reminderId,
        summary: `Relance parent (${input.channel} · ${input.kind}) pour élève ${input.studentId}`,
      });

      return reminderObj;
    },
    [
      user,
      deviceId,
      isOnline,
      pinCryptoKey,
      refreshOfflineQueue,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      writeAuditLog,
    ]
  );

  // Suivi des promesses de paiement (avec historique immuable des modifications)
  const createPaymentPromise = useCallback(
    async (input: {
      studentId: string;
      invoiceId?: string;
      promisedAmount: number;
      promisedDate: string;
      note?: string;
    }): Promise<PaymentPromise> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour enregistrer une promesse de paiement.');
      }
      const validated = validatePaymentPromiseInput({
        promisedAmount: input.promisedAmount,
        promisedDate: input.promisedDate,
        note: input.note,
      });

      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const actorEmail = user.email!.toLowerCase();
      const promiseId = makeId('prom');
      const histId = makeId('promh');

      const promiseObj: PaymentPromise = {
        id: promiseId,
        tenantId: TENANT_ID,
        studentId: input.studentId,
        invoiceId: input.invoiceId?.trim() || undefined,
        promisedAmount: validated.promisedAmount,
        promisedDate: validated.promisedDate,
        note: validated.note,
        status: 'a_venir',
        createdBy: actorEmail,
        updatedBy: actorEmail,
        deviceId,
      };

      const batch = writeBatch(db);
      batch.set(
        doc(db, 'paymentPromises', promiseId),
        stripUndefined({
          ...promiseObj,
          id: undefined,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      batch.set(
        doc(db, 'paymentPromiseHistory', histId),
        stripUndefined({
          tenantId: TENANT_ID,
          promiseId,
          studentId: input.studentId,
          action: 'creation',
          newStatus: 'a_venir',
          newDate: validated.promisedDate,
          newAmount: validated.promisedAmount,
          note: validated.note,
          changedBy: actorEmail,
          deviceId,
          createdAt: serverTimestamp(),
        })
      );
      await batch.commit();

      await writeAuditLog({
        actionType: 'CREATE_PAYMENT_PROMISE',
        targetCollection: 'paymentPromises',
        targetId: promiseId,
        summary: `Promesse de paiement (${validated.promisedAmount} FCFA le ${validated.promisedDate}) pour élève ${input.studentId}`,
      });

      return promiseObj;
    },
    [user, deviceId, isOnline, ensureDeviceRegisteredForWrite, verifyExpressGate, writeAuditLog]
  );

  const updatePaymentPromise = useCallback(
    async (input: {
      promiseId: string;
      status?: PaymentPromiseStatus;
      promisedDate?: string;
      promisedAmount?: number;
      note?: string;
      statusNote?: string;
    }): Promise<PaymentPromise> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour modifier une promesse de paiement.');
      }

      const existing = paymentPromises.find((p) => p.id === input.promiseId);
      if (!existing) {
        throw new Error('Promesse de paiement introuvable.');
      }

      const nextAmountInput =
        input.promisedAmount !== undefined ? input.promisedAmount : existing.promisedAmount;
      const nextDateInput =
        input.promisedDate !== undefined ? input.promisedDate : existing.promisedDate;
      const nextNoteInput = input.note !== undefined ? input.note : existing.note;

      const validated = validatePaymentPromiseInput({
        promisedAmount: nextAmountInput,
        promisedDate: nextDateInput,
        note: nextNoteInput,
        statusNote: input.statusNote,
      });

      const nextStatus: PaymentPromiseStatus = input.status || existing.status;
      if (
        nextStatus === existing.status &&
        validated.promisedDate === existing.promisedDate &&
        validated.promisedAmount === existing.promisedAmount &&
        (validated.note || '') === (existing.note || '') &&
        (validated.statusNote || '') === (existing.statusNote || '')
      ) {
        return existing;
      }

      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const actorEmail = user.email!.toLowerCase();
      const action: PaymentPromiseHistory['action'] =
        nextStatus !== existing.status ? 'statut' : 'modification';

      const updatedObj: PaymentPromise = {
        ...existing,
        promisedAmount: validated.promisedAmount,
        promisedDate: validated.promisedDate,
        note: validated.note,
        status: nextStatus,
        statusNote: validated.statusNote !== undefined ? validated.statusNote : existing.statusNote,
        updatedBy: actorEmail,
        deviceId,
      };

      const histId = makeId('promh');
      const batch = writeBatch(db);
      batch.update(
        doc(db, 'paymentPromises', existing.id),
        stripUndefined({
          promisedAmount: updatedObj.promisedAmount,
          promisedDate: updatedObj.promisedDate,
          note: updatedObj.note || '',
          status: updatedObj.status,
          statusNote: updatedObj.statusNote || '',
          updatedBy: actorEmail,
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );
      batch.set(
        doc(db, 'paymentPromiseHistory', histId),
        stripUndefined({
          tenantId: TENANT_ID,
          promiseId: existing.id,
          studentId: existing.studentId,
          action,
          previousStatus: existing.status,
          newStatus: nextStatus,
          previousDate: existing.promisedDate,
          newDate: validated.promisedDate,
          previousAmount: existing.promisedAmount,
          newAmount: validated.promisedAmount,
          note: validated.statusNote || validated.note,
          changedBy: actorEmail,
          deviceId,
          createdAt: serverTimestamp(),
        })
      );
      await batch.commit();

      await writeAuditLog({
        actionType: 'UPDATE_PAYMENT_PROMISE',
        targetCollection: 'paymentPromises',
        targetId: existing.id,
        summary: `Promesse ${existing.id} -> ${nextStatus} (${validated.promisedAmount} FCFA le ${validated.promisedDate})`,
      });

      return updatedObj;
    },
    [
      user,
      deviceId,
      isOnline,
      paymentPromises,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      writeAuditLog,
    ]
  );

  // Remises individuelles par élève (strictement non rétroactives : uniquement futures échéances non générées)
  const saveStudentDiscount = useCallback(
    async (input: {
      studentId: string;
      discountType: DiscountType;
      value: number;
      isActive: boolean;
      effectiveFromDate: string;
      reason: string;
    }): Promise<StudentDiscount> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const actorEmail = (user.email || '').toLowerCase();
      if (userRole !== 'owner' && actorEmail !== OWNER_EMAIL) {
        throw new Error('Action réservée au propriétaire.');
      }
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour configurer une remise individuelle.');
      }

      const student = students.find((s) => s.id === input.studentId);
      if (!student) {
        throw new Error('Élève introuvable.');
      }

      const referenceBaseAmount = resolveRateForDate(
        student.level,
        input.effectiveFromDate,
        tuitionRates,
        rateHistory
      );
      const validated = validateStudentDiscountInput({
        discountType: input.discountType,
        value: input.value,
        isActive: input.isActive,
        effectiveFromDate: input.effectiveFromDate,
        reason: input.reason,
        referenceBaseAmount,
      });

      await ensureDeviceRegisteredForWrite();
      await verifyExpressGate();

      const discountId = `disc_${student.id}`;
      const existing = studentDiscounts.find(
        (d) => d.id === discountId || d.studentId === student.id
      );

      let action: StudentDiscountHistory['action'] = 'creation';
      if (existing) {
        if (existing.isActive && !input.isActive) {
          action = 'desactivation';
        } else if (!existing.isActive && input.isActive) {
          action = 'reactivation';
        } else {
          action = 'modification';
        }
      }

      const discountObj: StudentDiscount = {
        id: existing?.id || discountId,
        tenantId: TENANT_ID,
        studentId: student.id,
        discountType: validated.discountType,
        value: validated.value,
        isActive: Boolean(input.isActive),
        effectiveFromDate: validated.effectiveFromDate,
        reason: validated.reason,
        updatedBy: actorEmail,
        deviceId,
      };

      const histId = makeId('disch');
      const batch = writeBatch(db);
      const discRef = doc(db, 'studentDiscounts', discountObj.id);
      if (existing) {
        batch.update(
          discRef,
          stripUndefined({
            discountType: discountObj.discountType,
            value: discountObj.value,
            isActive: discountObj.isActive,
            effectiveFromDate: discountObj.effectiveFromDate,
            reason: discountObj.reason,
            updatedBy: actorEmail,
            deviceId,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        batch.set(
          discRef,
          stripUndefined({
            ...discountObj,
            id: undefined,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      batch.set(
        doc(db, 'studentDiscountHistory', histId),
        stripUndefined({
          tenantId: TENANT_ID,
          discountId: discountObj.id,
          studentId: student.id,
          action,
          discountType: discountObj.discountType,
          previousValue: existing?.value,
          newValue: discountObj.value,
          isActive: discountObj.isActive,
          effectiveFromDate: discountObj.effectiveFromDate,
          reason: discountObj.reason,
          changedBy: actorEmail,
          deviceId,
          createdAt: serverTimestamp(),
        })
      );
      await batch.commit();

      await writeAuditLog({
        actionType: 'SAVE_STUDENT_DISCOUNT',
        targetCollection: 'studentDiscounts',
        targetId: discountObj.id,
        summary: `Remise ${discountObj.isActive ? 'active' : 'inactive'} (${
          discountObj.discountType === 'pourcentage'
            ? `${discountObj.value}%`
            : `${discountObj.value} FCFA`
        }) dès ${discountObj.effectiveFromDate} pour ${student.firstName} ${student.lastName}`,
        details: validated.reason,
      });

      return discountObj;
    },
    [
      user,
      userRole,
      deviceId,
      isOnline,
      students,
      tuitionRates,
      rateHistory,
      studentDiscounts,
      ensureDeviceRegisteredForWrite,
      verifyExpressGate,
      writeAuditLog,
    ]
  );

  // Prospects
  const createProspect = useCallback(
    async (input: {
      firstName: string;
      lastName: string;
      phone: string;
      neighborhood?: string;
      targetLevel: AcademicLevel;
      acquisitionChannel: string;
      nextFollowUpDate?: string;
      notes?: string;
      forceAllowDuplicate?: boolean;
    }): Promise<Prospect> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const cleanPhone = normalizePhone(input.phone);
      const normName = normalizeName(input.firstName, input.lastName);

      if (!input.forceAllowDuplicate) {
        const dupProspect = prospects.find(
          (p) => normalizePhone(p.phone) === cleanPhone && normalizeName(p.firstName, p.lastName) === normName
        );
        if (dupProspect) {
          throw new Error(
            `Prospect déjà enregistré : ${dupProspect.firstName} ${dupProspect.lastName} (${dupProspect.phone}).`
          );
        }
        const dupStudent = students.find(
          (s) => normalizePhone(s.guardianPhone) === cleanPhone && s.fullNameNormalized === normName
        );
        if (dupStudent) {
          throw new Error(
            `Cet élève est déjà inscrit sous le matricule ${dupStudent.matricule}.`
          );
        }
      }

      const prospectId = makeId('pros');
      const pros: Prospect = {
        id: prospectId,
        tenantId: TENANT_ID,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        phone: input.phone.trim(),
        neighborhood: input.neighborhood?.trim() || undefined,
        targetLevel: input.targetLevel,
        acquisitionChannel: input.acquisitionChannel.trim(),
        stage: 'nouveau',
        nextFollowUpDate: input.nextFollowUpDate || undefined,
        notes: input.notes?.trim() || undefined,
        deviceId,
      };

      await setDoc(
        doc(db, 'prospects', prospectId),
        stripUndefined({
          ...pros,
          id: undefined,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      await writeAuditLog({
        actionType: 'CREATE_PROSPECT',
        targetCollection: 'prospects',
        targetId: prospectId,
        summary: `Nouveau prospect ${pros.firstName} ${pros.lastName} (${pros.targetLevel})`,
      });
      return pros;
    },
    [user, deviceId, ensureDeviceRegisteredForWrite, prospects, students, writeAuditLog]
  );

  const updateProspectStage = useCallback(
    async (input: {
      prospectId: string;
      stage: ProspectStage;
      lossReason?: string;
      nextFollowUpDate?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const existing = prospects.find((p) => p.id === input.prospectId);
      if (!existing) throw new Error('Prospect introuvable.');

      const transition = validateProspectStageTransition({
        nextStage: input.stage,
        lossReason: input.lossReason,
      });
      if (!transition.ok) {
        throw new Error(transition.message);
      }

      await updateDoc(
        doc(db, 'prospects', input.prospectId),
        stripUndefined({
          stage: input.stage,
          lossReason: transition.cleanedLossReason || existing.lossReason,
          nextFollowUpDate: input.nextFollowUpDate || existing.nextFollowUpDate,
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );

      if (isAbandonedProspectStage(input.stage)) {
        await writeAuditLog({
          actionType: 'ABANDON_PROSPECT',
          targetCollection: 'prospects',
          targetId: input.prospectId,
          summary: `Clôture prospect ${existing.firstName} ${existing.lastName} (${input.stage})`,
          details: `Motif : ${transition.cleanedLossReason}`,
        });
      }
    },
    [user, deviceId, ensureDeviceRegisteredForWrite, prospects, writeAuditLog]
  );

  const addProspectFollowUp = useCallback(
    async (input: {
      prospectId: string;
      contactDate: string;
      channel: string;
      summary: string;
      nextFollowUpDate?: string;
    }) => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      await ensureDeviceRegisteredForWrite();
      const existing = prospects.find((p) => p.id === input.prospectId);
      if (!existing) throw new Error('Prospect introuvable.');

      const batch = writeBatch(db);
      const fuId = makeId('pfu');
      batch.set(
        doc(db, 'prospectFollowUps', fuId),
        stripUndefined({
          tenantId: TENANT_ID,
          prospectId: input.prospectId,
          contactDate: input.contactDate,
          channel: input.channel.trim(),
          summary: input.summary.trim(),
          nextFollowUpDate: input.nextFollowUpDate || undefined,
          createdBy: user.email!.toLowerCase(),
          deviceId,
          createdAt: serverTimestamp(),
        })
      );

      batch.update(
        doc(db, 'prospects', input.prospectId),
        stripUndefined({
          stage: existing.stage === 'nouveau' ? 'contacte' : existing.stage,
          nextFollowUpDate: input.nextFollowUpDate || existing.nextFollowUpDate,
          deviceId,
          updatedAt: serverTimestamp(),
        })
      );
      await batch.commit();
    },
    [user, deviceId, ensureDeviceRegisteredForWrite, prospects]
  );

  const convertProspectToStudent = useCallback(
    async (input: {
      prospectId: string;
      groupId: string;
      enrollmentDate: string;
      courseStartDate: string;
      guardianName: string;
      guardianPhone: string;
      guardianRelation?: string;
      status: StudentStatus;
      confirmHomonym?: boolean;
      homonymReason?: string;
      levelOverride?: boolean;
      capacityOverride?: boolean;
      overrideReason?: string;
    }): Promise<Student> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      if (!input.groupId) {
        throw new Error('Veuillez sélectionner un groupe compatible avec le niveau du prospect.');
      }
      await ensureDeviceRegisteredForWrite();

      const freshStudentsSnap = await getDocs(
        query(collection(db, 'students'), where('tenantId', '==', TENANT_ID))
      );
      const freshStudents = freshStudentsSnap.docs.map((d) => ({
        ...(d.data() as Student),
        id: d.id,
      }));
      const knownStudents = freshStudents.length > 0 ? freshStudents : students;

      const deterministicStudentId = `stu_p_${input.prospectId.slice(0, 110)}`;
      const existingBySourceProspect = knownStudents.find(
        (s) => s.sourceProspectId === input.prospectId
      );

      const prosRef = doc(db, 'prospects', input.prospectId);
      const grpRef = doc(db, 'groups', input.groupId);
      const detStuRef = doc(db, 'students', deterministicStudentId);
      const linkedStuRef =
        existingBySourceProspect && existingBySourceProspect.id !== deterministicStudentId
          ? doc(db, 'students', existingBySourceProspect.id)
          : null;

      const actorEmail = user.email!.toLowerCase();
      const occupiesSeat = studentOccupiesGroupSeat(input.status);

      const txResult = await reserveGroupSeatOptimistic({
        runAttempt: async () => {
          let latestSeats: GroupSeat[] = [];
          if (occupiesSeat) {
            try {
              const seatsSnap = await getDocs(
                query(
                  collection(db, 'groupSeats'),
                  where('tenantId', '==', TENANT_ID),
                  where('groupId', '==', input.groupId)
                )
              );
              latestSeats = seatsSnap.docs.map((d) => ({ ...(d.data() as GroupSeat), id: d.id }));
            } catch {
              latestSeats = groupSeats.filter((s) => s.groupId === input.groupId);
            }
          }

          return runTransaction(db, async (tx) => {
            // Toutes les lectures tx.get() avant toute écriture
            const prosSnap = await tx.get(prosRef);
            const grpSnap = await tx.get(grpRef);
            const detStuSnap = await tx.get(detStuRef);
            const linkedStuSnap = linkedStuRef ? await tx.get(linkedStuRef) : null;

            if (!prosSnap.exists()) {
              throw new Error('Prospect introuvable.');
            }
            const livePros = { ...(prosSnap.data() as Prospect), id: prosSnap.id };
            if (livePros.stage === 'converti' && livePros.convertedStudentId) {
              throw new Error('Ce prospect a déjà été converti en élève.');
            }

            // Reprise idempotente si une conversion antérieure s'était arrêtée après création de l'élève
            const alreadyCreatedSnap = detStuSnap.exists()
              ? detStuSnap
              : linkedStuSnap && linkedStuSnap.exists()
                ? linkedStuSnap
                : null;
            if (alreadyCreatedSnap) {
              const existingStu = {
                ...(alreadyCreatedSnap.data() as Student),
                id: alreadyCreatedSnap.id,
              };
              tx.update(prosRef, {
                stage: 'converti',
                convertedStudentId: existingStu.id,
                deviceId,
                updatedAt: serverTimestamp(),
              });
              tx.set(doc(db, 'auditLogs', makeId('log')), {
                tenantId: TENANT_ID,
                actionType: 'PROSPECT_CONVERSION_RESUMED',
                actorEmail,
                deviceId,
                targetCollection: 'prospects',
                targetId: livePros.id,
                summary: `Reprise idempotente conversion prospect -> ${existingStu.firstName} ${existingStu.lastName} (${existingStu.matricule})`,
                createdAt: serverTimestamp(),
              });
              return { student: existingStu, resumed: true };
            }

            if (!grpSnap.exists()) {
              throw new Error('Le groupe sélectionné est introuvable.');
            }
            const liveGroup = { ...(grpSnap.data() as Group), id: grpSnap.id };

            const effectiveGuardianPhone = (input.guardianPhone || livePros.phone).trim();
            const duplicate = findPotentialDuplicateStudent(knownStudents, {
              firstName: livePros.firstName,
              lastName: livePros.lastName,
              guardianPhone: effectiveGuardianPhone,
            });

            const cleanedHomonymReason = (input.homonymReason || '').trim();
            if (duplicate) {
              if (!input.confirmHomonym) {
                throw new Error(
                  `Doublon détecté : ${duplicate.firstName} ${duplicate.lastName} (${duplicate.matricule}) existe déjà avec ce numéro tuteur. Veuillez confirmer explicitement qu’il s’agit d’un homonyme avant de convertir.`
                );
              }
              if (cleanedHomonymReason.length < 3) {
                throw new Error(
                  'Veuillez saisir une justification (minimum 3 caractères) pour confirmer la création de cet homonyme.'
                );
              }
            }

            const fallbackGroupCount = countActiveStudentsInGroup(
              knownStudents,
              input.groupId,
              deterministicStudentId
            );
            const currentCount =
              typeof liveGroup.activeStudentCount === 'number'
                ? liveGroup.activeStudentCount
                : fallbackGroupCount;
            const seatCount = latestSeats.filter((s) => s.occupied).length;
            const effectiveMemberCount = Math.max(currentCount, seatCount);

            const placement = validateGroupPlacement({
              level: livePros.targetLevel,
              group: liveGroup,
              activeMemberCount: effectiveMemberCount,
              occupiesSeat,
              alreadyOccupiesSeatInGroup: false,
              allowLevelOverride: input.levelOverride,
              allowCapacityOverride: input.capacityOverride,
              overrideReason: input.overrideReason,
              userRole,
            });
            if (!placement.ok) {
              throw new Error(placement.message);
            }

            let targetSeatId = '';
            let targetSeatNumber = 0;
            let isOverrideSeat = false;
            let seatRef: ReturnType<typeof doc> | null = null;
            let seatSnap: Awaited<ReturnType<typeof tx.get>> | null = null;

            if (occupiesSeat) {
              const candidate = selectFreeSeatNumber({
                groupId: input.groupId,
                capacity: placement.effectiveCapacity,
                existingSeats: latestSeats,
                allowCapacityOverride: placement.usedCapacityOverride,
                preferredStudentId: deterministicStudentId,
              });
              if (!candidate) {
                throw new Error(
                  `Capacité maximale atteinte (${effectiveMemberCount}/${placement.effectiveCapacity}) dans le groupe ${liveGroup.code}.`
                );
              }
              targetSeatId = candidate.seatId;
              targetSeatNumber = candidate.seatNumber;
              isOverrideSeat = candidate.isOverrideSeat;
              seatRef = doc(db, 'groupSeats', targetSeatId);
              seatSnap = await tx.get(seatRef);
              if (seatSnap.exists() && (seatSnap.data() as GroupSeat).occupied) {
                throw new Error(
                  `ATOMIC_CONFLICT: La place n°${targetSeatNumber} vient d’être attribuée à un autre élève.`
                );
              }
            }

            const year =
              input.enrollmentDate.slice(0, 4) || getCurrentAbidjanDate().slice(0, 4);
            const matricule = computeNextSequentialCode({
              existingCodes: knownStudents.map((s) => s.matricule),
              prefix: `CS-${year}-`,
              padLength: 3,
            });

            const studentObj: Student = {
              id: deterministicStudentId,
              tenantId: TENANT_ID,
              matricule,
              firstName: livePros.firstName.trim(),
              lastName: livePros.lastName.trim(),
              fullNameNormalized: normalizeName(livePros.firstName, livePros.lastName),
              neighborhood: livePros.neighborhood?.trim() || undefined,
              phone: livePros.phone?.trim() || undefined,
              level: livePros.targetLevel,
              status: input.status,
              groupId: input.groupId,
              seatId: targetSeatId,
              seatNumber: targetSeatNumber,
              enrollmentDate: input.enrollmentDate,
              courseStartDate: input.courseStartDate,
              guardianName: input.guardianName.trim(),
              guardianPhone: effectiveGuardianPhone,
              guardianRelation: input.guardianRelation?.trim() || undefined,
              sourceProspectId: livePros.id,
              notes: livePros.notes?.trim() || undefined,
              deviceId,
            };

            if (occupiesSeat && seatRef) {
              tx.set(
                seatRef,
                stripUndefined({
                  tenantId: TENANT_ID,
                  groupId: input.groupId,
                  seatNumber: targetSeatNumber,
                  occupied: true,
                  studentId: deterministicStudentId,
                  isOverrideSeat,
                  capacityOverrideReason: isOverrideSeat
                    ? placement.cleanedOverrideReason
                    : undefined,
                  overrideAuthorizedBy: isOverrideSeat ? actorEmail : undefined,
                  deviceId,
                  createdAt: seatSnap?.exists()
                    ? (seatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                    : serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );

              tx.update(grpRef, {
                activeStudentCount: currentCount + 1,
                lastSeatMutationId: targetSeatId,
                deviceId,
                updatedAt: serverTimestamp(),
              });
            }

            tx.set(
              detStuRef,
              stripUndefined({
                ...studentObj,
                id: undefined,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );

            const assignId = makeId('ga');
            tx.set(
              doc(db, 'groupAssignments', assignId),
              stripUndefined({
                tenantId: TENANT_ID,
                studentId: deterministicStudentId,
                groupId: input.groupId,
                groupCode: liveGroup.code || input.groupId,
                startDate: input.courseStartDate,
                reason:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? `Conversion prospect avec dérogation (${placement.cleanedOverrideReason})`
                    : 'Affectation initiale à la conversion du prospect',
                levelOverride: placement.usedLevelOverride ? true : undefined,
                capacityOverride: placement.usedCapacityOverride ? true : undefined,
                studentLevelAtAssignment: placement.usedLevelOverride
                  ? livePros.targetLevel
                  : undefined,
                overrideReason:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? placement.cleanedOverrideReason
                    : undefined,
                overrideAuthorizedBy:
                  placement.usedLevelOverride || placement.usedCapacityOverride
                    ? actorEmail
                    : undefined,
                changedBy: actorEmail,
                deviceId,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );

            tx.update(prosRef, {
              stage: 'converti',
              convertedStudentId: deterministicStudentId,
              deviceId,
              updatedAt: serverTimestamp(),
            });

            tx.set(doc(db, 'auditLogs', makeId('log')), {
              tenantId: TENANT_ID,
              actionType: 'CONVERT_PROSPECT',
              actorEmail,
              deviceId,
              targetCollection: 'students',
              targetId: deterministicStudentId,
              summary: `Conversion prospect -> élève ${studentObj.firstName} ${studentObj.lastName} (${matricule})`.slice(
                0,
                235
              ),
              createdAt: serverTimestamp(),
            });

            if (placement.usedLevelOverride || placement.usedCapacityOverride) {
              const overrideKinds = [
                placement.usedLevelOverride
                  ? `niveau (${livePros.targetLevel} -> ${liveGroup.code})`
                  : null,
                placement.usedCapacityOverride
                  ? `capacité (${effectiveMemberCount + 1}/${placement.effectiveCapacity})`
                  : null,
              ]
                .filter(Boolean)
                .join(' + ');

              tx.set(
                doc(db, 'auditLogs', makeId('log')),
                stripUndefined({
                  tenantId: TENANT_ID,
                  actionType: 'GROUP_PLACEMENT_OVERRIDE',
                  actorEmail,
                  deviceId,
                  targetCollection: 'groupAssignments',
                  targetId: assignId,
                  summary: `Dérogation ${overrideKinds} pour ${studentObj.firstName} ${studentObj.lastName} (${matricule})`,
                  details: `Motif : ${placement.cleanedOverrideReason}`,
                  createdAt: serverTimestamp(),
                })
              );
            }

            if (duplicate && input.confirmHomonym) {
              tx.set(
                doc(db, 'auditLogs', makeId('log')),
                stripUndefined({
                  tenantId: TENANT_ID,
                  actionType: 'PROSPECT_CONVERT_HOMONYM_CONFIRMED',
                  actorEmail,
                  deviceId,
                  targetCollection: 'students',
                  targetId: deterministicStudentId,
                  summary: `Conversion prospect avec confirmation homonyme (${matricule} vs ${duplicate.matricule})`,
                  details: `Prospect ${livePros.id} -> Élève ${deterministicStudentId}. Motif : ${cleanedHomonymReason}`,
                  createdAt: serverTimestamp(),
                })
              );
            }

            return { student: studentObj, resumed: false };
          });
        },
      });

      await runBillingGenerationForStudentList([txResult.student], invoices);
      return txResult.student;
    },
    [
      user,
      userRole,
      deviceId,
      students,
      groupSeats,
      invoices,
      ensureDeviceRegisteredForWrite,
      runBillingGenerationForStudentList,
    ]
  );

  // Google Drive Backup & Verified Restore
  const buildAllCollectionsPayload = useCallback((): Record<string, Array<Record<string, unknown>>> => {
    const cleanList = <T extends object>(arr: T[]) =>
      arr.map((item) => ({ ...item } as Record<string, unknown>));

    return {
      centerSettings: centerSettings ? [{ ...centerSettings }] : [],
      authorizedUsers: cleanList(authorizedUsers),
      devices: cleanList(devices),
      tuitionRates: cleanList(tuitionRates),
      rateHistory: cleanList(rateHistory),
      students: cleanList(students),
      groups: cleanList(groups),
      groupSeats: cleanList(groupSeats),
      groupScheduleHistory: cleanList(groupScheduleHistory),
      groupAssignments: cleanList(groupAssignments),
      sessions: cleanList(sessions),
      attendances: cleanList(attendances),
      attendanceCorrections: cleanList(attendanceCorrections),
      invoices: cleanList(invoices),
      payments: cleanList(payments),
      paymentAllocations: cleanList(paymentAllocations),
      studentCredits: cleanList(studentCredits),
      refunds: cleanList(refunds),
      expenses: cleanList(expenses),
      otherRevenues: cleanList(otherRevenues),
      financialAdjustments: cleanList(financialAdjustments),
      cashClosings: cleanList(cashClosings),
      prospects: cleanList(prospects),
      prospectFollowUps: cleanList(prospectFollowUps),
      parentReminders: cleanList(parentReminders),
      absenceNotifications: cleanList(absenceNotifications),
      paymentPromises: cleanList(paymentPromises),
      paymentPromiseHistory: cleanList(paymentPromiseHistory),
      studentDiscounts: cleanList(studentDiscounts),
      studentDiscountHistory: cleanList(studentDiscountHistory),
    };
  }, [
    centerSettings,
    authorizedUsers,
    devices,
    tuitionRates,
    rateHistory,
    students,
    groups,
    groupSeats,
    groupScheduleHistory,
    groupAssignments,
    sessions,
    attendances,
    attendanceCorrections,
    invoices,
    payments,
    paymentAllocations,
    studentCredits,
    refunds,
    expenses,
    otherRevenues,
    financialAdjustments,
    cashClosings,
    prospects,
    prospectFollowUps,
    parentReminders,
    absenceNotifications,
    paymentPromises,
    paymentPromiseHistory,
    studentDiscounts,
    studentDiscountHistory,
  ]);

  const executeDriveBackupWithToken = useCallback(
    async (token: string): Promise<BackupRecord> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      setBackupInProgress(true);
      const today = getCurrentAbidjanDate();
      const nowAbidjan = getCurrentAbidjanDateTime();
      try {
        const envelope = await createSignedBackupEnvelope(buildAllCollectionsPayload());
        const uploaded = await uploadBackupToGoogleDrive(token, envelope, 30);

        const recId = makeId('bkp');
        const record: BackupRecord = {
          id: recId,
          tenantId: TENANT_ID,
          backupDate: today,
          timestampAbidjan: nowAbidjan,
          destination: 'google_drive',
          driveFileId: uploaded.driveFileId,
          fileName: uploaded.fileName,
          sha256: envelope.sha256,
          sizeBytes: uploaded.sizeBytes,
          recordCount: envelope.recordCount,
          status: 'success',
          createdBy: user.email!.toLowerCase(),
          deviceId,
        };

        await setDoc(
          doc(db, 'backupRecords', recId),
          stripUndefined({
            ...record,
            id: undefined,
            createdAt: serverTimestamp(),
          })
        );

        if (centerSettings) {
          await updateDoc(doc(db, 'settings', 'center'), {
            lastSuccessfulBackupAt: nowAbidjan,
            lastSuccessfulBackupDate: today,
            deviceId,
            updatedAt: serverTimestamp(),
          });
        }

        const list = await listDriveBackups(token);
        setDriveBackups(list);
        setDriveTokenActive(true);
        return record;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg === 'DRIVE_TOKEN_EXPIRED') {
          setDriveTokenActive(false);
        }
        const failId = makeId('bkpf');
        await setDoc(
          doc(db, 'backupRecords', failId),
          stripUndefined({
            tenantId: TENANT_ID,
            backupDate: today,
            timestampAbidjan: nowAbidjan,
            destination: 'google_drive',
            fileName: `echec_${today}.json`,
            sha256: '',
            sizeBytes: 0,
            recordCount: 0,
            status: 'failed',
            errorMessage: msg.slice(0, 280),
            createdBy: user.email!.toLowerCase(),
            deviceId,
            createdAt: serverTimestamp(),
          })
        ).catch(() => {});
        throw err;
      } finally {
        setBackupInProgress(false);
      }
    },
    [user, deviceId, buildAllCollectionsPayload, centerSettings]
  );

  const connectDriveAndRefresh = useCallback(async () => {
    const token = await authorizeGoogleDriveForBackups();
    setDriveTokenActive(true);
    const list = await listDriveBackups(token);
    setDriveBackups(list);
  }, []);

  const runManualDriveBackup = useCallback(async (): Promise<BackupRecord> => {
    let token = getCachedDriveToken();
    if (!token) {
      token = await authorizeGoogleDriveForBackups();
      setDriveTokenActive(true);
    }
    return executeDriveBackupWithToken(token);
  }, [executeDriveBackupWithToken]);

  const downloadFullJsonBackup = useCallback(async () => {
    if (!user || !deviceId) throw new Error('Non authentifié.');
    await ensureDeviceRegisteredForWrite();
    const envelope = await createSignedBackupEnvelope(buildAllCollectionsPayload());
    const fileName = `cap_savoir_export_complet_${envelope.backupDate}.json`;
    triggerFileDownload(fileName, JSON.stringify(envelope, null, 2), 'application/json');

    const recId = makeId('bkpl');
    await setDoc(
      doc(db, 'backupRecords', recId),
      stripUndefined({
        tenantId: TENANT_ID,
        backupDate: envelope.backupDate,
        timestampAbidjan: envelope.exportedAtAbidjan,
        destination: 'local_download',
        fileName,
        sha256: envelope.sha256,
        sizeBytes: JSON.stringify(envelope).length,
        recordCount: envelope.recordCount,
        status: 'success',
        createdBy: user.email!.toLowerCase(),
        deviceId,
        createdAt: serverTimestamp(),
      })
    );

    if (centerSettings && userRole === 'owner') {
      await updateDoc(doc(db, 'settings', 'center'), {
        lastSuccessfulBackupAt: envelope.exportedAtAbidjan,
        lastSuccessfulBackupDate: envelope.backupDate,
        deviceId,
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [user, deviceId, userRole, centerSettings, ensureDeviceRegisteredForWrite, buildAllCollectionsPayload]);

  // Automatic daily Drive backup on first connected opening if Drive session token is active
  useEffect(() => {
    if (!user || !deviceId || !isOnline || !centerSettings?.initialSetupDone) return;
    const today = getCurrentAbidjanDate();
    if (centerSettings.lastSuccessfulBackupDate === today) return;
    if (autoBackupAttemptedTodayRef.current === today) return;
    const token = getCachedDriveToken();
    if (!token) return;

    autoBackupAttemptedTodayRef.current = today;
    executeDriveBackupWithToken(token).catch(() => {});
  }, [user, deviceId, isOnline, centerSettings, executeDriveBackupWithToken]);

  const backupAlertMessage = useMemo(() => {
    if (!centerSettings?.initialSetupDone) return null;
    const today = getCurrentAbidjanDate();
    const latestTodayDrive = [...backupRecords]
      .filter((b) => b.backupDate === today && b.destination === 'google_drive')
      .sort((a, b) => b.timestampAbidjan.localeCompare(a.timestampAbidjan))[0];
    if (latestTodayDrive?.status === 'failed' && centerSettings.lastSuccessfulBackupDate !== today) {
      return `Échec de la tentative Google Drive (${latestTodayDrive.errorMessage || 'service non activé'}). Vous pouvez effectuer une sauvegarde JSON locale gratuite dans Paramètres.`;
    }
    if (centerSettings.lastSuccessfulBackupDate) {
      const lastMs = Date.parse(`${centerSettings.lastSuccessfulBackupDate}T00:00:00Z`);
      const todayMs = Date.parse(`${today}T00:00:00Z`);
      const ageDays = Math.floor((todayMs - lastMs) / 86_400_000);
      if (ageDays >= 7) {
        return `Dernière sauvegarde complète effectuée il y a ${ageDays} jours (${centerSettings.lastSuccessfulBackupDate}). Pensez à exporter un fichier JSON de sauvegarde dans Paramètres (0 FCFA).`;
      }
    }
    return null;
  }, [centerSettings, backupRecords]);

  const previewRestoreFromJson = useCallback(async (rawJson: string): Promise<BackupEnvelope> => {
    return verifyBackupEnvelopeIntegrity(rawJson);
  }, []);

  const previewRestoreFromDriveFile = useCallback(async (fileId: string): Promise<BackupEnvelope> => {
    let token = getCachedDriveToken();
    if (!token) {
      token = await authorizeGoogleDriveForBackups();
      setDriveTokenActive(true);
    }
    const raw = await downloadDriveBackup(token, fileId);
    return verifyBackupEnvelopeIntegrity(raw);
  }, []);

  // Verified restore: owner-only, pre-validated, safety backup first, immutable preserved, student<->seat paired
  const executeVerifiedRestore = useCallback(
    async (envelope: BackupEnvelope): Promise<RestoreComparisonSummary> => {
      if (!user || !deviceId) throw new Error('Non authentifié.');
      const isOwnerAccount =
        userRole === 'owner' || (user.email || '').toLowerCase() === OWNER_EMAIL;
      if (!isOwnerAccount) {
        throw new Error(
          'La restauration d’une sauvegarde est strictement réservée au propriétaire (owner).'
        );
      }

      const validation = validateAndNormalizeRestoreEnvelope(envelope);
      if (!validation.ok) {
        throw new Error(
          `Sauvegarde invalide : ${validation.errors.slice(0, 3).join(' | ')}`
        );
      }

      await ensureDeviceRegisteredForWrite();

      // 1. Pre-restore safety snapshot (local download or Drive if active)
      const safetyEnvelope = await createSignedBackupEnvelope(buildAllCollectionsPayload());
      let preRestoreBackupId: string | undefined;
      const token = getCachedDriveToken();
      if (token) {
        try {
          const uploaded = await uploadBackupToGoogleDrive(token, safetyEnvelope, 30);
          preRestoreBackupId = uploaded.driveFileId;
        } catch {
          triggerFileDownload(
            `cap_savoir_avant_restauration_${safetyEnvelope.backupDate}.json`,
            JSON.stringify(safetyEnvelope, null, 2),
            'application/json'
          );
        }
      } else {
        triggerFileDownload(
          `cap_savoir_avant_restauration_${safetyEnvelope.backupDate}.json`,
          JSON.stringify(safetyEnvelope, null, 2),
          'application/json'
        );
      }

      const normData = validation.normalizedData;
      const actorEmail = user.email!.toLowerCase();

      const immutableCollections = new Set([
        'rateHistory',
        'groupScheduleHistory',
        'attendanceCorrections',
        'paymentAllocations',
        'refunds',
        'financialAdjustments',
        'cashClosings',
        'prospectFollowUps',
        'parentReminders',
        'paymentPromiseHistory',
        'studentDiscountHistory',
      ]);

      const mutableCollectionsMap: Record<string, string> = {
        tuitionRates: 'tuitionRates',
        groups: 'groups',
        groupAssignments: 'groupAssignments',
        sessions: 'sessions',
        attendances: 'attendances',
        invoices: 'invoices',
        payments: 'payments',
        studentCredits: 'studentCredits',
        expenses: 'expenses',
        otherRevenues: 'otherRevenues',
        prospects: 'prospects',
        absenceNotifications: 'absenceNotifications',
        paymentPromises: 'paymentPromises',
        studentDiscounts: 'studentDiscounts',
      };

      let insertedCount = 0;
      let updatedCount = 0;
      let skippedImmutableCount = 0;

      // 2. Restore center settings if present
      const csList = normData.centerSettings || [];
      if (csList.length > 0) {
        const cs = csList[0];
        const csRef = doc(db, 'settings', 'center');
        const csSnap = await getDoc(csRef);
        const csPayload = stripUndefined({
          ...cs,
          id: undefined,
          tenantId: TENANT_ID,
          deviceId,
          createdAt: csSnap.exists() ? csSnap.data().createdAt : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (!csSnap.exists()) {
          await setDoc(csRef, csPayload);
        } else {
          await updateDoc(csRef, csPayload);
        }
        updatedCount += 1;
      }

      // 3. Restore tuitionRates & rateHistory
      for (const key of ['tuitionRates', 'rateHistory'] as const) {
        const docs = normData[key] || [];
        for (const rawDoc of docs) {
          const docId = String(rawDoc.id || '');
          if (!docId) continue;
          const ref = doc(db, key, docId);
          const snap = await getDoc(ref);
          if (key === 'rateHistory' && snap.exists()) {
            skippedImmutableCount += 1;
            continue;
          }
          if (!snap.exists()) {
            await setDoc(
              ref,
              stripUndefined({
                ...rawDoc,
                id: undefined,
                tenantId: TENANT_ID,
                deviceId,
                createdAt: serverTimestamp(),
                updatedAt: key === 'tuitionRates' ? serverTimestamp() : undefined,
              })
            );
            insertedCount += 1;
          } else {
            await setDoc(
              ref,
              stripUndefined({
                ...rawDoc,
                id: undefined,
                tenantId: TENANT_ID,
                deviceId,
                createdAt: snap.data().createdAt,
                updatedAt: serverTimestamp(),
              }),
              { merge: true }
            );
            updatedCount += 1;
          }
        }
      }

      // 4. Plan student<->groupSeats pairing BEFORE writing groups/students
      const restoredGroupsInput = (normData.groups || []).map((g) => ({
        ...(g as unknown as Group),
        id: String(g.id),
      }));
      const restoredStudentsInput = (normData.students || []).map((s) => ({
        ...(s as unknown as Student),
        id: String(s.id),
      }));
      const restoredSeatsInput = (normData.groupSeats || []).map((gs) => ({
        ...(gs as unknown as GroupSeat),
        id: String(gs.id),
      }));

      const migrationPlan = planGroupSeatsMigration({
        groups: restoredGroupsInput,
        students: restoredStudentsInput,
        existingSeats: restoredSeatsInput,
        overrideAuthorizedBy: actorEmail,
      });
      const plannedStuUpd = new Map(migrationPlan.studentUpdates.map((u) => [u.studentId, u]));
      const plannedSeatByStu = new Map<string, (typeof migrationPlan.seatsToWrite)[number]>();
      for (const sw of migrationPlan.seatsToWrite) {
        if (sw.occupied && sw.studentId) plannedSeatByStu.set(sw.studentId, sw);
      }
      const existingSeatByStu = new Map<string, GroupSeat>();
      for (const gs of restoredSeatsInput) {
        if (gs.occupied && gs.studentId) existingSeatByStu.set(gs.studentId, gs);
      }

      // 5. Restore groups FIRST: if an existing group's live activeStudentCount > restored capacity,
      // lower activeStudentCount first while keeping prev.capacity, then apply restored group capacity.
      const finalCountByGroupId = new Map<string, number>();
      for (const g of restoredGroupsInput) {
        finalCountByGroupId.set(
          g.id,
          countActiveStudentsInGroup(restoredStudentsInput, g.id)
        );
      }

      for (const rawGrp of normData.groups || []) {
        const docId = String(rawGrp.id || '');
        if (!docId) continue;
        const grpRef = doc(db, 'groups', docId);
        const grpSnap = await getDoc(grpRef);
        const targetCount = finalCountByGroupId.get(docId) ?? 0;
        const targetCapacity = Number(rawGrp.capacity || 20);

        if (!grpSnap.exists()) {
          await setDoc(
            grpRef,
            stripUndefined({
              ...rawGrp,
              id: undefined,
              activeStudentCount: targetCount,
              tenantId: TENANT_ID,
              deviceId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
          insertedCount += 1;
        } else {
          const existingData = grpSnap.data();
          const prevActive =
            typeof existingData.activeStudentCount === 'number'
              ? existingData.activeStudentCount
              : 0;
          if (targetCapacity < prevActive) {
            await updateDoc(grpRef, {
              activeStudentCount: Math.min(targetCount, targetCapacity),
              deviceId,
              updatedAt: serverTimestamp(),
            });
          }
          await setDoc(
            grpRef,
            stripUndefined({
              ...rawGrp,
              id: undefined,
              activeStudentCount: targetCount,
              tenantId: TENANT_ID,
              deviceId,
              createdAt: existingData.createdAt,
              updatedAt: serverTimestamp(),
            }),
            { merge: true }
          );
          updatedCount += 1;
        }
      }

      // 6. Restore students paired atomically with their groupSeats (satisfies bidirectional existsAfter rules)
      for (const rawStu of normData.students || []) {
        const stuId = String(rawStu.id || '');
        if (!stuId) continue;
        const status = String(rawStu.status || '') as StudentStatus;
        const occupies = studentOccupiesGroupSeat(status);
        const stuUpd = plannedStuUpd.get(stuId);
        const seatSpec = plannedSeatByStu.get(stuId) || existingSeatByStu.get(stuId);
        const seatSpecId = seatSpec
          ? 'seatId' in seatSpec
            ? seatSpec.seatId
            : seatSpec.id
          : '';
        const targetSeatId = occupies
          ? stuUpd?.seatId || seatSpecId || String(rawStu.seatId || '')
          : '';
        const targetSeatNumber = occupies
          ? stuUpd?.seatNumber ?? seatSpec?.seatNumber ?? Number(rawStu.seatNumber || 0)
          : 0;

        await runTransaction(db, async (tx) => {
          const stuRef = doc(db, 'students', stuId);
          const stuSnap = await tx.get(stuRef);
          const livePrevStu = stuSnap.exists() ? (stuSnap.data() as Student) : null;

          const oldSeatRef =
            livePrevStu?.seatId && livePrevStu.seatId !== targetSeatId
              ? doc(db, 'groupSeats', livePrevStu.seatId)
              : null;
          const oldSeatSnap = oldSeatRef ? await tx.get(oldSeatRef) : null;

          const targetSeatRef = occupies && targetSeatId ? doc(db, 'groupSeats', targetSeatId) : null;
          const targetSeatSnap = targetSeatRef ? await tx.get(targetSeatRef) : null;

          if (oldSeatRef && oldSeatSnap?.exists()) {
            const oldData = oldSeatSnap.data() as GroupSeat & { createdAt?: unknown };
            if (oldData.occupied && oldData.studentId === stuId) {
              tx.set(oldSeatRef, {
                tenantId: TENANT_ID,
                groupId: oldData.groupId,
                seatNumber: oldData.seatNumber,
                occupied: false,
                studentId: '',
                isOverrideSeat: false,
                deviceId,
                createdAt: oldData.createdAt || serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }

          if (occupies && targetSeatRef && targetSeatNumber >= 1) {
            const targetGroupId = String(rawStu.groupId || '');
            const targetGrpObj = restoredGroupsInput.find((g) => g.id === targetGroupId);
            const cap = getEffectiveGroupCapacity(targetGrpObj);
            const isOver = targetSeatNumber > cap || Boolean((seatSpec as GroupSeat | undefined)?.isOverrideSeat);
            tx.set(
              targetSeatRef,
              stripUndefined({
                tenantId: TENANT_ID,
                groupId: targetGroupId,
                seatNumber: targetSeatNumber,
                occupied: true,
                studentId: stuId,
                isOverrideSeat: isOver,
                capacityOverrideReason: isOver
                  ? (seatSpec as GroupSeat | undefined)?.capacityOverrideReason ||
                    'Restauration sauvegarde historique'
                  : undefined,
                overrideAuthorizedBy: isOver ? actorEmail : undefined,
                deviceId,
                createdAt: targetSeatSnap?.exists()
                  ? (targetSeatSnap.data() as { createdAt?: unknown }).createdAt || serverTimestamp()
                  : serverTimestamp(),
                updatedAt: serverTimestamp(),
              })
            );
          }

          const stuPayload = stripUndefined({
            ...rawStu,
            id: undefined,
            seatId: targetSeatId,
            seatNumber: targetSeatNumber,
            tenantId: TENANT_ID,
            deviceId,
            createdAt: stuSnap.exists() ? stuSnap.data().createdAt : serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          if (!stuSnap.exists()) {
            tx.set(stuRef, stuPayload);
            insertedCount += 1;
          } else {
            tx.set(stuRef, stuPayload, { merge: true });
            updatedCount += 1;
          }
        });
      }

      // 6b. Release any orphan occupied groupSeats in Firestore whose seat/student pairing no longer matches
      const expectedSeatHolder = new Map<string, string>();
      for (const rawStu of normData.students || []) {
        const stuId = String(rawStu.id || '');
        const status = String(rawStu.status || '') as StudentStatus;
        if (!stuId || !studentOccupiesGroupSeat(status)) continue;
        const stuUpd = plannedStuUpd.get(stuId);
        const seatSpec = plannedSeatByStu.get(stuId) || existingSeatByStu.get(stuId);
        const seatSpecId = seatSpec
          ? 'seatId' in seatSpec
            ? seatSpec.seatId
            : seatSpec.id
          : '';
        const targetSeatId = stuUpd?.seatId || seatSpecId || String(rawStu.seatId || '');
        if (targetSeatId) expectedSeatHolder.set(targetSeatId, stuId);
      }
      const liveSeatsSnap = await getDocs(
        query(collection(db, 'groupSeats'), where('tenantId', '==', TENANT_ID))
      );
      for (const seatDoc of liveSeatsSnap.docs) {
        const seatData = seatDoc.data() as GroupSeat & { createdAt?: unknown };
        if (!seatData.occupied) continue;
        const expectedHolder = expectedSeatHolder.get(seatDoc.id);
        if (expectedHolder && expectedHolder === seatData.studentId) continue;

        await runTransaction(db, async (tx) => {
          const sSnap = await tx.get(seatDoc.ref);
          if (!sSnap.exists()) return;
          const liveSeat = sSnap.data() as GroupSeat & { createdAt?: unknown };
          if (!liveSeat.occupied) return;
          const holderRef = liveSeat.studentId ? doc(db, 'students', liveSeat.studentId) : null;
          const holderSnap = holderRef ? await tx.get(holderRef) : null;
          const holderStillOccupies =
            holderSnap?.exists() &&
            studentOccupiesGroupSeat((holderSnap.data() as Student).status) &&
            (holderSnap.data() as Student).seatId === seatDoc.id;
          if (!holderStillOccupies) {
            tx.set(seatDoc.ref, {
              tenantId: TENANT_ID,
              groupId: liveSeat.groupId,
              seatNumber: liveSeat.seatNumber,
              occupied: false,
              studentId: '',
              isOverrideSeat: false,
              deviceId,
              createdAt: liveSeat.createdAt || serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        });
      }

      // 7. Restore remaining collections in deterministic dependency order
      const remainingRestoreKeys = [
        'groupScheduleHistory',
        'groupAssignments',
        'sessions',
        'attendances',
        'attendanceCorrections',
        'invoices',
        'payments',
        'paymentAllocations',
        'studentCredits',
        'refunds',
        'expenses',
        'otherRevenues',
        'financialAdjustments',
        'cashClosings',
        'prospects',
        'prospectFollowUps',
        'parentReminders',
        'paymentPromises',
        'paymentPromiseHistory',
        'studentDiscounts',
        'studentDiscountHistory',
      ] as const;

      const restoredSessionsStatus = new Map<string, string>(
        (normData.sessions || []).map((s) => [String(s.id), String(s.status)])
      );

      for (const key of remainingRestoreKeys) {
        const docs = normData[key];
        if (!Array.isArray(docs)) continue;
        const colName = mutableCollectionsMap[key] || (immutableCollections.has(key) ? key : null);
        if (!colName) continue;
        const hasUpdatedAt = !immutableCollections.has(colName);

        for (const rawDoc of docs) {
          const docId = String(rawDoc.id || '');
          if (!docId) continue;

          if (colName === 'attendances') {
            const sessStatus = restoredSessionsStatus.get(String(rawDoc.sessionId || ''));
            if (sessStatus === 'annulee' || sessStatus === 'reportee') {
              skippedImmutableCount += 1;
              continue;
            }
          }

          const ref = doc(db, colName, docId);
          const snap = await getDoc(ref);

          if (immutableCollections.has(colName) || colName === 'payments') {
            if (snap.exists()) {
              skippedImmutableCount += 1;
              continue;
            }
          }

          if (snap.exists() && (colName === 'expenses' || colName === 'otherRevenues')) {
            const existingData = snap.data();
            if (existingData.status === rawDoc.status) {
              skippedImmutableCount += 1;
              continue;
            }
            if (
              existingData.status === 'validee' &&
              rawDoc.status === 'annulee' &&
              rawDoc.correctionRefId
            ) {
              await updateDoc(ref, {
                status: 'annulee',
                correctionRefId: rawDoc.correctionRefId,
                deviceId,
                updatedAt: serverTimestamp(),
              });
              updatedCount += 1;
            } else {
              skippedImmutableCount += 1;
            }
            continue;
          }

          if (!snap.exists()) {
            const cleaned = stripUndefined({
              ...rawDoc,
              id: undefined,
              tenantId: TENANT_ID,
              deviceId,
              createdAt: serverTimestamp(),
              updatedAt: hasUpdatedAt ? serverTimestamp() : undefined,
            });
            await setDoc(ref, cleaned);
            insertedCount += 1;
            continue;
          }

          // Existing mutable docs: honor strict Firestore rule update constraints per collection
          if (colName === 'groupAssignments') {
            await updateDoc(
              ref,
              stripUndefined({
                endDate: rawDoc.endDate,
                reason: rawDoc.reason,
                changedBy: rawDoc.changedBy,
                deviceId,
                updatedAt: serverTimestamp(),
              })
            );
            updatedCount += 1;
            continue;
          }

          if (colName === 'invoices') {
            await updateDoc(ref, {
              amountPaid: rawDoc.amountPaid,
              remainingAmount: rawDoc.remainingAmount,
              status: rawDoc.status,
              deviceId,
              updatedAt: serverTimestamp(),
            });
            updatedCount += 1;
            continue;
          }

          if (colName === 'studentCredits') {
            await updateDoc(ref, {
              remainingAmount: rawDoc.remainingAmount,
              status: rawDoc.status,
              deviceId,
              updatedAt: serverTimestamp(),
            });
            updatedCount += 1;
            continue;
          }

          if (colName === 'paymentPromises') {
            await updateDoc(
              ref,
              stripUndefined({
                promisedAmount: rawDoc.promisedAmount,
                promisedDate: rawDoc.promisedDate,
                note: rawDoc.note,
                status: rawDoc.status,
                statusNote: rawDoc.statusNote,
                updatedBy: (user.email || '').toLowerCase(),
                deviceId,
                updatedAt: serverTimestamp(),
              })
            );
            updatedCount += 1;
            continue;
          }

          const existingData = snap.data();
          const cleaned = stripUndefined({
            ...rawDoc,
            id: undefined,
            tenantId: TENANT_ID,
            deviceId,
            version:
              colName === 'attendances'
                ? Number(existingData.version || 1) + 1
                : rawDoc.version,
            createdAt: existingData.createdAt,
            updatedAt: hasUpdatedAt ? serverTimestamp() : undefined,
          });
          await setDoc(ref, cleaned, { merge: true });
          updatedCount += 1;
        }
      }

      await reconcileGroupCountersFromFirestore({ logAudit: true });

      await writeAuditLog({
        actionType: 'RESTORE_BACKUP',
        targetCollection: 'backupRecords',
        targetId: envelope.sha256.slice(0, 24),
        summary: `Restauration vérifiée SHA-256 : +${insertedCount} créés, ${updatedCount} restaurés, ${skippedImmutableCount} immuables préservés`,
      });

      const restoredStudents = normData.students || [];
      const restoredPayments = (normData.payments || []) as Array<Record<string, unknown>>;
      const totalPaymentsCashAfter = restoredPayments
        .filter((p) => p.status === 'valide')
        .reduce((acc, p) => acc + Number(p.amountCashReceived || 0), 0);

      return {
        envelope,
        preRestoreBackupId,
        insertedCount,
        updatedCount,
        skippedImmutableCount,
        totalStudentsAfter: restoredStudents.length,
        totalPaymentsCashAfter,
      };
    },
    [
      user,
      userRole,
      deviceId,
      ensureDeviceRegisteredForWrite,
      buildAllCollectionsPayload,
      reconcileGroupCountersFromFirestore,
      writeAuditLog,
    ]
  );

  // Merge offline pending & optimistic online payment operations with live financial collections
  const mergedFinancialState = useMemo(() => {
    const invoiceMap = new Map<string, Invoice>(invoices.map((inv) => [inv.id, { ...inv }]));
    const creditMap = new Map<string, StudentCredit>(
      studentCredits.map((c) => [c.id, { ...c }])
    );
    const livePaymentIds = new Set(payments.map((p) => p.id));
    const liveAllocPaymentIds = new Set(paymentAllocations.map((a) => a.paymentId));

    const extraPayments: Payment[] = [];
    const extraAllocations: PaymentAllocation[] = [];

    // 1. Optimistic online payments waiting for Firestore allocations/invoices snapshot
    for (const [payId, snap] of Object.entries(optimisticPaymentSnapshots)) {
      const syncedAllocs = liveAllocPaymentIds.has(payId);
      const syncedPay = livePaymentIds.has(payId);
      if (syncedAllocs && syncedPay) continue;

      if (!syncedPay) {
        extraPayments.push(snap.payment);
      }
      if (!syncedAllocs) {
        for (const alloc of snap.allocations) {
          extraAllocations.push(alloc);
        }
        for (const [invId, upd] of Object.entries(snap.invoiceUpdates)) {
          const cur = invoiceMap.get(invId);
          if (cur) {
            invoiceMap.set(invId, {
              ...cur,
              amountPaid: Math.max(cur.amountPaid, upd.amountPaid),
              remainingAmount: Math.min(cur.remainingAmount, upd.remainingAmount),
              status: upd.status,
            });
          }
        }
      }
    }

    // 2. Offline queued payments (calculate exact paymentType, primaryInvoiceId, allocations & invoice balances)
    for (const o of offlineQueue) {
      if (o.kind !== 'payment_create') continue;
      const p = o.payload as {
        paymentId: string;
        receiptNumber: string;
        studentId: string;
        cashReceived: number;
        creditToUse: number;
        allocations: AllocationSelection[];
        method: PaymentMethod;
        externalRef?: string;
        paperReceipt?: string;
        paymentDate: string;
        paymentDateTimeAbidjan: string;
        notes?: string;
      };
      if (livePaymentIds.has(p.paymentId)) continue;

      let paymentType: Payment['paymentType'] = 'initial';
      let primaryInvoiceId = p.allocations[0]?.invoiceId || '';
      let overpaymentCreditGenerated = 0;

      try {
        const stuInvs = Array.from(invoiceMap.values()).filter(
          (i) => i.studentId === p.studentId
        );
        const stuCreds = Array.from(creditMap.values()).filter(
          (c) => c.studentId === p.studentId && c.status === 'disponible' && c.remainingAmount > 0
        );
        const plan = buildValidatedPaymentPlan({
          studentId: p.studentId,
          studentInvoices: stuInvs,
          availableCredits: stuCreds,
          cashReceived: p.cashReceived,
          creditToUse: p.creditToUse,
          allocations: p.allocations,
        });
        paymentType = plan.paymentType;
        primaryInvoiceId = plan.primaryInvoiceId;
        overpaymentCreditGenerated = plan.overpaymentCreditGenerated;

        for (const alloc of plan.normalizedAllocations) {
          const curInv = invoiceMap.get(alloc.invoiceId);
          if (curInv) {
            invoiceMap.set(alloc.invoiceId, {
              ...curInv,
              amountPaid: alloc.newPaid,
              remainingAmount: alloc.newRemaining,
              status: alloc.newStatus,
            });
          }
          extraAllocations.push({
            id: `off_pal_${p.paymentId}_${alloc.invoiceId}`,
            tenantId: TENANT_ID,
            paymentId: p.paymentId,
            invoiceId: alloc.invoiceId,
            studentId: p.studentId,
            amountAllocated: alloc.amountAllocated,
            allocationSource: 'payment',
            deviceId: deviceId || 'local',
          });
        }
        for (const ded of plan.creditDeductions) {
          const curCred = creditMap.get(ded.creditId);
          if (curCred) {
            creditMap.set(ded.creditId, {
              ...curCred,
              remainingAmount: ded.newRemaining,
              status: ded.newStatus,
            });
          }
        }
        if (plan.overpaymentCreditGenerated > 0) {
          const offCredId = `off_cred_${p.paymentId}`;
          creditMap.set(offCredId, {
            id: offCredId,
            tenantId: TENANT_ID,
            studentId: p.studentId,
            sourcePaymentId: p.paymentId,
            initialAmount: plan.overpaymentCreditGenerated,
            remainingAmount: plan.overpaymentCreditGenerated,
            status: 'disponible',
            deviceId: deviceId || 'local',
          });
        }
      } catch {
        // Fallback minimal pour rendu si échéance modifiée avant synchro
        for (const sel of p.allocations) {
          if (sel.amount > 0) {
            extraAllocations.push({
              id: `off_pal_${p.paymentId}_${sel.invoiceId}`,
              tenantId: TENANT_ID,
              paymentId: p.paymentId,
              invoiceId: sel.invoiceId,
              studentId: p.studentId,
              amountAllocated: sel.amount,
              allocationSource: 'payment',
              deviceId: deviceId || 'local',
            });
          }
        }
      }

      extraPayments.push({
        id: p.paymentId,
        tenantId: TENANT_ID,
        receiptNumber: p.receiptNumber,
        studentId: p.studentId,
        paymentType,
        primaryInvoiceId,
        amountCashReceived: p.cashReceived,
        creditApplied: p.creditToUse,
        totalSettled: p.cashReceived + p.creditToUse,
        overpaymentCreditGenerated,
        refundedAmount: 0,
        method: p.method,
        externalRef: p.externalRef,
        paperReceipt: p.paperReceipt?.trim().slice(0, 60) || undefined,
        paymentDate: p.paymentDate,
        paymentDateTimeAbidjan: p.paymentDateTimeAbidjan,
        printCount: 1,
        status: 'valide',
        notes: p.notes,
        operationId: o.operationId,
        deviceId: deviceId || 'local',
        createdBy: user?.email || OWNER_EMAIL,
        pendingServer: true,
      });
    }

    return {
      invoices: Array.from(invoiceMap.values()),
      studentCredits: Array.from(creditMap.values()),
      payments: [
        ...extraPayments,
        ...payments.map((p) => ({
          ...p,
          pendingServer: pendingServerIds.has(p.id),
        })),
      ],
      paymentAllocations: [...extraAllocations, ...paymentAllocations],
    };
  }, [
    invoices,
    studentCredits,
    payments,
    paymentAllocations,
    optimisticPaymentSnapshots,
    offlineQueue,
    pendingServerIds,
    deviceId,
    user,
  ]);

  const mergedAttendances = useMemo(() => {
    const liveVersionById = new Map(attendances.map((a) => [a.id, a.version]));
    const queuedCountById = new Map<string, number>();
    const offlineMap = new Map<string, AttendanceRecord>();
    for (const op of offlineQueue) {
      if (op.kind !== 'attendance_mark') continue;
      const p = op.payload as {
        attendanceId: string;
        sessionId: string;
        groupId: string;
        studentId: string;
        date: string;
        status: AttendanceStatus;
        note?: string;
      };
      const prevCount = queuedCountById.get(p.attendanceId) || 0;
      const nextCount = op.status !== 'conflict' ? prevCount + 1 : prevCount;
      queuedCountById.set(p.attendanceId, nextCount);
      offlineMap.set(p.attendanceId, {
        id: p.attendanceId,
        tenantId: TENANT_ID,
        sessionId: p.sessionId,
        groupId: p.groupId,
        studentId: p.studentId,
        date: p.date,
        status: p.status,
        note: p.note,
        version: computeNextExpectedAttendanceVersion(
          liveVersionById.get(p.attendanceId),
          nextCount
        ),
        operationId: op.operationId,
        deviceId: deviceId || 'local',
        pendingServer: true,
      });
    }
    const base = attendances.map((a) =>
      offlineMap.has(a.id)
        ? offlineMap.get(a.id)!
        : { ...a, pendingServer: pendingServerIds.has(a.id) }
    );
    for (const [id, rec] of offlineMap.entries()) {
      if (!attendances.some((a) => a.id === id)) base.push(rec);
    }
    return base;
  }, [offlineQueue, attendances, pendingServerIds, deviceId]);

  const mergedExpenses = useMemo(() => {
    const off = offlineQueue
      .filter((o) => o.kind === 'expense_create')
      .map((o) => ({ ...(o.payload as unknown as Expense), pendingServer: true }))
      .filter((e) => !expenses.some((live) => live.id === e.id));
    return [...off, ...expenses.map((e) => ({ ...e, pendingServer: pendingServerIds.has(e.id) }))];
  }, [offlineQueue, expenses, pendingServerIds]);

  const mergedOtherRevenues = useMemo(() => {
    const off = offlineQueue
      .filter((o) => o.kind === 'revenue_create')
      .map((o) => ({ ...(o.payload as unknown as OtherRevenue), pendingServer: true }))
      .filter((r) => !otherRevenues.some((live) => live.id === r.id));
    return [
      ...off,
      ...otherRevenues.map((r) => ({ ...r, pendingServer: pendingServerIds.has(r.id) })),
    ];
  }, [offlineQueue, otherRevenues, pendingServerIds]);

  const mergedParentReminders = useMemo(() => {
    const off = offlineQueue
      .filter((o) => o.kind === 'reminder_create')
      .map((o) => ({ ...(o.payload as unknown as ParentReminder), pendingServer: true }))
      .filter((r) => !parentReminders.some((live) => live.id === r.id));
    return [
      ...off,
      ...parentReminders.map((r) => ({ ...r, pendingServer: pendingServerIds.has(r.id) })),
    ];
  }, [offlineQueue, parentReminders, pendingServerIds]);

  const purgeAllOwnerWrittenData = useCallback(
    async (): Promise<{ deletedCount: number; preservedImmutableCount: number }> => {
      if (!user || (user.email || '').toLowerCase() !== OWNER_EMAIL) {
        throw new Error('Action strictement réservée au propriétaire principal.');
      }
      if (!deviceId) {
        throw new Error('Appareil courant non identifié.');
      }
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour nettoyer la base Firestore.');
      }

      await ensureDeviceRegisteredForWrite();

      // Politique d'immutabilité stricte : les écritures financières, historiques et journaux d'audit
      // ne sont JAMAIS supprimés par l'application (allow delete: if false côté serveur).
      const immutableCollections = [
        'payments',
        'paymentAllocations',
        'refunds',
        'expenses',
        'otherRevenues',
        'cashClosings',
        'financialAdjustments',
        'operations',
        'rateHistory',
        'groupScheduleHistory',
        'attendanceCorrections',
        'prospectFollowUps',
        'paymentPromiseHistory',
        'studentDiscountHistory',
        'auditLogs',
      ] as const;

      const protectedStudentIds = new Set<string>();
      const protectedInvoiceIds = new Set<string>();
      let preservedImmutableCount = 0;

      for (const colName of immutableCollections) {
        try {
          const snap = await getDocs(
            query(collection(db, colName), where('tenantId', '==', TENANT_ID))
          );
          preservedImmutableCount += snap.size;
          snap.forEach((d) => {
            const data = d.data() as { studentId?: string; invoiceId?: string };
            if (data.studentId) protectedStudentIds.add(data.studentId);
            if (data.invoiceId) protectedInvoiceIds.add(data.invoiceId);
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      }

      const mutableCollectionsToPurge = [
        'attendances',
        'sessions',
        'invoices',
        'studentCredits',
        'prospects',
        'parentReminders',
        'absenceNotifications',
        'paymentPromises',
        'studentDiscounts',
        'groupAssignments',
        'students',
        'groupSeats',
        'groups',
        'tuitionRates',
        'backupRecords',
      ] as const;

      const refsToDelete: Array<ReturnType<typeof doc>> = [];
      const protectedGroupIds = new Set<string>();

      for (const colName of mutableCollectionsToPurge) {
        try {
          const snap = await getDocs(
            query(collection(db, colName), where('tenantId', '==', TENANT_ID))
          );
          snap.forEach((d) => {
            const data = d.data() as { studentId?: string; groupId?: string };
            if (colName === 'students' && protectedStudentIds.has(d.id)) {
              if (data.groupId) protectedGroupIds.add(data.groupId);
              return;
            }
            if (
              colName === 'invoices' &&
              (protectedInvoiceIds.has(d.id) ||
                (data.studentId && protectedStudentIds.has(data.studentId)))
            ) {
              return;
            }
            if (
              (colName === 'studentCredits' ||
                colName === 'groupAssignments' ||
                colName === 'parentReminders' ||
                colName === 'absenceNotifications' ||
                colName === 'paymentPromises' ||
                colName === 'studentDiscounts' ||
                colName === 'attendances') &&
              data.studentId &&
              protectedStudentIds.has(data.studentId)
            ) {
              return;
            }
            if (
              colName === 'groupSeats' &&
              data.studentId &&
              protectedStudentIds.has(data.studentId)
            ) {
              if (data.groupId) protectedGroupIds.add(data.groupId);
              return;
            }
            if (colName === 'groups' && protectedGroupIds.has(d.id)) {
              return;
            }
            refsToDelete.push(d.ref);
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      }

      try {
        const authUsersSnap = await getDocs(
          query(collection(db, 'authorizedUsers'), where('tenantId', '==', TENANT_ID))
        );
        authUsersSnap.forEach((d) => {
          if (d.id !== OWNER_EMAIL) {
            refsToDelete.push(d.ref);
          }
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'authorizedUsers');
      }

      try {
        const devicesSnap = await getDocs(
          query(collection(db, 'devices'), where('tenantId', '==', TENANT_ID))
        );
        devicesSnap.forEach((d) => {
          if (d.id !== deviceId) {
            refsToDelete.push(d.ref);
          }
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'devices');
      }

      if (preservedImmutableCount === 0) {
        try {
          const centerSnap = await getDoc(doc(db, 'settings', 'center'));
          if (centerSnap.exists()) {
            refsToDelete.push(centerSnap.ref);
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, 'settings/center');
        }
      }

      // Commit deletes in safe chunks of 400 operations
      for (let i = 0; i < refsToDelete.length; i += 400) {
        const chunk = refsToDelete.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const ref of chunk) {
          batch.delete(ref);
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, 'purgeAllOwnerWrittenData');
        }
      }

      await clearLocalQueueAndPin();
      clearCachedDriveToken();
      setDriveTokenActive(false);
      setDriveBackups([]);
      setPinConfig(null);
      setIsPinLocked(false);
      setPinCryptoKey(null);
      setOfflineQueue([]);

      lastBillingRunSignatureRef.current = null;
      initialBootstrapDoneRef.current = false;
      await ensureInitialBootstrap();

      await writeAuditLog({
        actionType: 'PURGE_MUTABLE_DATA',
        targetCollection: 'settings',
        targetId: 'center',
        summary: `Nettoyage sélectif : ${refsToDelete.length} document(s) mutable(s) supprimé(s), ${preservedImmutableCount} archive(s) immuable(s) préservée(s).`,
      }).catch(() => {});

      return { deletedCount: refsToDelete.length, preservedImmutableCount };
    },
    [user, deviceId, isOnline, ensureDeviceRegisteredForWrite, ensureInitialBootstrap, writeAuditLog]
  );

  const deleteTestStudentCascade = useCallback(
    async (studentId: string): Promise<{ deletedCount: number }> => {
      if (!user || (user.email || '').toLowerCase() !== OWNER_EMAIL) {
        throw new Error('Action réservée au propriétaire principal.');
      }
      if (!deviceId) {
        throw new Error('Appareil courant non identifié.');
      }
      if (!isOnline) {
        throw new Error('Connexion Internet requise pour supprimer cet élève.');
      }
      await ensureDeviceRegisteredForWrite();

      // Vérifier strictement l'absence de toute écriture financière ou historique immuable
      const immutableStudentCols = [
        'payments',
        'paymentAllocations',
        'refunds',
        'invoices',
        'attendanceCorrections',
        'paymentPromiseHistory',
        'studentDiscountHistory',
      ] as const;
      for (const colName of immutableStudentCols) {
        const snap = await getDocs(
          query(collection(db, colName), where('tenantId', '==', TENANT_ID))
        );
        const hasLinked = snap.docs.some(
          (d) => (d.data() as { studentId?: string }).studentId === studentId
        );
        if (hasLinked) {
          throw new Error(
            'Suppression définitive refusée : cet élève possède des écritures financières, factures ou historiques immuables. Utilisez « Archiver » ou déclarez un départ effectif.'
          );
        }
      }

      const stuRef = doc(db, 'students', studentId);
      let initialStuData: Student | null = null;
      try {
        const stuSnap = await getDoc(stuRef);
        if (stuSnap.exists()) {
          initialStuData = { ...(stuSnap.data() as Student), id: stuSnap.id };
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `students/${studentId}`);
      }

      const mutableStudentCols = [
        'attendances',
        'studentCredits',
        'groupAssignments',
        'parentReminders',
        'absenceNotifications',
        'paymentPromises',
        'studentDiscounts',
      ] as const;

      const childRefsToDelete: Array<ReturnType<typeof doc>> = [];
      for (const colName of mutableStudentCols) {
        try {
          const snap = await getDocs(
            query(collection(db, colName), where('tenantId', '==', TENANT_ID))
          );
          snap.forEach((d) => {
            if ((d.data() as { studentId?: string }).studentId === studentId) {
              childRefsToDelete.push(d.ref);
            }
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      }

      // 1. Supprimer d'abord les collections enfants en lots de 400 pendant que students/{studentId} existe encore
      for (let i = 0; i < childRefsToDelete.length; i += 400) {
        const chunk = childRefsToDelete.slice(i, i + 400);
        const batch = writeBatch(db);
        for (const ref of chunk) {
          batch.delete(ref);
        }
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `students/${studentId}`);
        }
      }

      // 2. Compter l'effectif réel restant dans le groupe avant la transaction finale
      let fallbackRemainingCount = 0;
      if (initialStuData?.groupId) {
        try {
          const grpStudentsSnap = await getDocs(
            query(
              collection(db, 'students'),
              where('tenantId', '==', TENANT_ID),
              where('groupId', '==', initialStuData.groupId)
            )
          );
          const freshGroupStudents = grpStudentsSnap.docs.map((d) => ({
            ...(d.data() as Student),
            id: d.id,
          }));
          fallbackRemainingCount = countActiveStudentsInGroup(
            freshGroupStudents,
            initialStuData.groupId,
            studentId
          );
        } catch {
          fallbackRemainingCount = countActiveStudentsInGroup(
            students,
            initialStuData.groupId,
            studentId
          );
        }
      }

      // 3. Transaction atomique unique : libération groupSeats + suppression de students/{studentId} + décrémentation de groups/{groupId}
      let studentDeletedInTx = false;
      try {
        await runTransaction(db, async (tx) => {
          const liveStuSnap = await tx.get(stuRef);
          if (!liveStuSnap.exists()) return;
          const liveStu = { ...(liveStuSnap.data() as Student), id: liveStuSnap.id };

          const grpRef = liveStu.groupId ? doc(db, 'groups', liveStu.groupId) : null;
          const grpSnap = grpRef ? await tx.get(grpRef) : null;
          const seatRef = liveStu.seatId ? doc(db, 'groupSeats', liveStu.seatId) : null;
          const seatSnap = seatRef ? await tx.get(seatRef) : null;

          let releasedSeatId: string | undefined;
          if (seatRef && seatSnap?.exists()) {
            const seatData = seatSnap.data() as GroupSeat & { createdAt?: unknown };
            if (seatData.occupied && seatData.studentId === studentId) {
              tx.set(seatRef, {
                tenantId: TENANT_ID,
                groupId: seatData.groupId,
                seatNumber: seatData.seatNumber,
                occupied: false,
                studentId: '',
                isOverrideSeat: false,
                deviceId,
                createdAt: seatData.createdAt || serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              releasedSeatId = seatRef.id;
            }
          }

          if (grpRef && grpSnap?.exists() && studentOccupiesGroupSeat(liveStu.status)) {
            const liveGrp = grpSnap.data() as Group;
            const nextCount =
              typeof liveGrp.activeStudentCount === 'number'
                ? Math.max(0, liveGrp.activeStudentCount - 1)
                : fallbackRemainingCount;
            tx.update(
              grpRef,
              stripUndefined({
                activeStudentCount: nextCount,
                lastSeatMutationId: releasedSeatId || liveStu.seatId || undefined,
                deviceId,
                updatedAt: serverTimestamp(),
              })
            );
          }

          tx.delete(stuRef);
          studentDeletedInTx = true;
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `students/${studentId}`);
      }

      if (studentDeletedInTx || childRefsToDelete.length > 0) {
        await writeAuditLog({
          actionType: 'DELETE_TEST_STUDENT',
          targetCollection: 'students',
          targetId: studentId,
          summary: `Suppression test en cascade ${initialStuData ? `${initialStuData.firstName} ${initialStuData.lastName} (${initialStuData.matricule})` : studentId}`,
        }).catch(() => {});
      }

      return { deletedCount: childRefsToDelete.length + (studentDeletedInTx ? 1 : 0) };
    },
    [user, deviceId, students, isOnline, ensureDeviceRegisteredForWrite, writeAuditLog]
  );

  const value: CapSavoirContextValue = {
    user,
    userRole,
    authLoading,
    authError,
    accessDeniedReason,
    deviceId,
    deviceSessionToken,
    deviceRevoked,
    deviceEnrollmentError,
    isOnline,
    firestoreReady,
    pinConfig,
    isPinLocked,
    unlockWithPin,
    configurePin,
    removePin,
    lockAppNow,
    signInWithGoogle,
    signOutUser,
    enrollCurrentDevice,
    revokeDevice,
    cutAllSessionsGlobally,
    addAuthorizedUser,
    toggleAuthorizedUserStatus,
    centerSettings,
    securityPolicy,
    authorizedUsers,
    devices,
    tuitionRates,
    rateHistory,
    students,
    groups,
    groupSeats,
    groupScheduleHistory,
    groupAssignments,
    sessions,
    attendances: mergedAttendances,
    attendanceCorrections,
    invoices: mergedFinancialState.invoices,
    payments: mergedFinancialState.payments,
    paymentAllocations: mergedFinancialState.paymentAllocations,
    studentCredits: mergedFinancialState.studentCredits,
    refunds,
    expenses: mergedExpenses,
    otherRevenues: mergedOtherRevenues,
    financialAdjustments,
    cashClosings,
    prospects,
    prospectFollowUps,
    parentReminders: mergedParentReminders,
    absenceNotifications,
    paymentPromises,
    paymentPromiseHistory,
    studentDiscounts,
    studentDiscountHistory,
    auditLogs,
    backupRecords,
    offlineQueue,
    isSyncingQueue,
    pendingServerIds,
    syncOfflineQueue,
    discardOfflineOperation,
    resolveConflictWithOverwrite,
    completeInitialSetup,
    updateCenterSettings,
    updateTuitionRate,
    createStudent,
    updateStudent,
    recordStudentDeparture,
    toggleStudentArchive,
    lastBillingSignal,
    dismissBillingSignal,
    runBillingGenerationForAll,
    createGroup,
    updateGroupSchedule,
    ensureSessionsForRange,
    ensureSessionForDate,
    updateSessionStatus,
    recordCenterClosure,
    markAttendance,
    markAllPresentForSession,
    approveAbsenceNotification,
    markAbsenceNotificationSent,
    markAbsenceNotificationError,
    retryAbsenceNotification,
    cancelAbsenceNotification,
    recordPayment,
    recordFamilyGroupedPayment,
    recordParentReminder,
    createPaymentPromise,
    updatePaymentPromise,
    saveStudentDiscount,
    incrementPaymentPrintCount,
    recordRefund,
    recordExpense,
    recordOtherRevenue,
    createFinancialAdjustment,
    createCashClosing,
    createProspect,
    updateProspectStage,
    addProspectFollowUp,
    convertProspectToStudent,
    driveTokenActive,
    driveBackups,
    backupInProgress,
    backupAlertMessage,
    connectDriveAndRefresh,
    runManualDriveBackup,
    downloadFullJsonBackup,
    previewRestoreFromJson,
    previewRestoreFromDriveFile,
    executeVerifiedRestore,
    purgeAllOwnerWrittenData,
    deleteTestStudentCascade,
    migrateGroupSeatsFromLegacy,
    verifyGroupSeatsIntegrity,
  };

  return <CapSavoirContext.Provider value={value}>{children}</CapSavoirContext.Provider>;
};

export function useCapSavoir(): CapSavoirContextValue {
  const ctx = useContext(CapSavoirContext);
  if (!ctx) throw new Error('useCapSavoir doit être utilisé dans CapSavoirProvider.');
  return ctx;
}
