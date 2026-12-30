export type AcademicLevel =
  | 'CP1'
  | 'CP2'
  | 'CE1'
  | 'CE2'
  | 'CM1'
  | 'CM2'
  | '6e'
  | '5e'
  | '4e';

export const ACADEMIC_LEVELS: AcademicLevel[] = [
  'CP1',
  'CP2',
  'CE1',
  'CE2',
  'CM1',
  'CM2',
  '6e',
  '5e',
  '4e',
];

export type StudentStatus =
  | 'preinscrit'
  | 'inscrit'
  | 'actif'
  | 'suspendu'
  | 'en_pause'
  | 'parti'
  | 'archive';

export type AttendanceStatus =
  | 'present'
  | 'en_retard'
  | 'absent_justifie'
  | 'absent_non_justifie'
  | 'non_pointe';

export type SessionStatus = 'prevue' | 'realisee' | 'annulee' | 'reportee' | 'deplacee';

export type PaymentMethod =
  | 'especes'
  | 'wave'
  | 'orange_money'
  | 'mtn_momo'
  | 'moov_money'
  | 'virement'
  | 'cheque';

export type InvoiceStatus = 'non_payee' | 'partielle' | 'payee' | 'annulee';

export type ProspectStage =
  | 'nouveau'
  | 'a_contacter'
  | 'contacte'
  | 'en_discussion'
  | 'essai'
  | 'inscription_envisagee'
  | 'converti'
  | 'abandonne'
  | 'sans_suite';

export interface CenterSettings {
  id: string;
  tenantId: string;
  centerName: string;
  tagline?: string;
  address?: string;
  phone?: string;
  email?: string;
  timezone: 'Africa/Abidjan';
  currency: 'XOF';
  preBillingLeadDays?: number;
  lateDays: number;
  suspensionDays: number;
  schemaVersion: number;
  initialSetupDone: boolean;
  lastSuccessfulBackupAt?: string;
  lastSuccessfulBackupDate?: string;
  absenceNotifValidationRequired?: boolean;
  absenceNotifAutoSendEnabled?: boolean;
  absenceNotifAlertThreshold?: number;
  absenceNotifFollowUpCooldownDays?: number;
  absenceNotifTemplate?: string;
  absenceNotifRepeatTemplate?: string;
  deviceId: string;
}

export interface SecurityPolicy {
  id: string;
  tenantId: string;
  ownerEmail: string;
  minAuthTimeSeconds: number;
  updatedBy: string;
  deviceId: string;
}

export interface AuthorizedUser {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  role: 'owner' | 'staff';
  status: 'active' | 'revoked';
  addedBy: string;
}

export interface DeviceRecord {
  id: string;
  tenantId: string;
  deviceId: string;
  label: string;
  userAgent?: string;
  ownerUid: string;
  ownerEmail: string;
  status: 'active' | 'revoked';
  sessionEpoch: number;
  lastSeenAt: string;
  revokedAt?: string;
}

export interface TuitionRate {
  id: string;
  tenantId: string;
  level: AcademicLevel;
  monthlyAmount: number;
  effectiveFromDate: string;
  updatedBy: string;
  deviceId: string;
}

export interface RateHistory {
  id: string;
  tenantId: string;
  level: AcademicLevel;
  previousAmount: number;
  newAmount: number;
  effectiveFromDate: string;
  reason?: string;
  changedBy: string;
  deviceId: string;
}

export interface Student {
  id: string;
  tenantId: string;
  matricule: string;
  firstName: string;
  lastName: string;
  fullNameNormalized: string;
  neighborhood?: string;
  phone?: string;
  level: AcademicLevel;
  status: StudentStatus;
  preArchiveStatus?: StudentStatus;
  groupId: string;
  seatId?: string;
  seatNumber?: number;
  enrollmentDate: string;
  courseStartDate: string;
  effectiveDepartureDate?: string;
  departureReason?: string;
  guardianName: string;
  guardianPhone: string;
  guardianRelation?: string;
  guardianEmail?: string;
  familyCode?: string;
  sourceProspectId?: string;
  notes?: string;
  deviceId: string;
}

export interface Group {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  levels: AcademicLevel[];
  capacity: number;
  activeStudentCount?: number;
  lastSeatMutationId?: string;
  room?: string;
  teacherName?: string;
  activeDays: number[]; // 0 = Dimanche ... 6 = Samedi
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  effectiveFromDate: string;
  isArchived: boolean;
  deviceId: string;
}

export interface GroupSeat {
  id: string;
  tenantId: string;
  groupId: string;
  seatNumber: number;
  occupied: boolean;
  studentId: string;
  isOverrideSeat: boolean;
  capacityOverrideReason?: string;
  overrideAuthorizedBy?: string;
  deviceId: string;
}

export interface GroupScheduleHistory {
  id: string;
  tenantId: string;
  groupId: string;
  groupCode: string;
  days: number[];
  startTime: string;
  endTime: string;
  capacity: number;
  room?: string;
  effectiveFromDate: string;
  reason?: string;
  changedBy: string;
  deviceId: string;
}

export interface GroupAssignment {
  id: string;
  tenantId: string;
  studentId: string;
  groupId: string;
  groupCode: string;
  startDate: string;
  endDate?: string;
  reason?: string;
  levelOverride?: boolean;
  capacityOverride?: boolean;
  studentLevelAtAssignment?: AcademicLevel;
  overrideReason?: string;
  overrideAuthorizedBy?: string;
  changedBy: string;
  deviceId: string;
}

export interface CourseSession {
  id: string;
  tenantId: string;
  groupId: string;
  groupCode: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string;
  status: SessionStatus;
  rescheduledToDate?: string;
  rescheduledFromSessionId?: string;
  isCenterClosure?: boolean;
  reason?: string;
  modifiedBy?: string;
  deviceId: string;
}

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  sessionId: string;
  groupId: string;
  studentId: string;
  date: string;
  status: AttendanceStatus;
  note?: string;
  version: number;
  operationId: string;
  deviceId: string;
  pendingServer?: boolean;
}

export interface AttendanceCorrection {
  id: string;
  tenantId: string;
  attendanceId: string;
  sessionId: string;
  studentId: string;
  previousStatus: AttendanceStatus;
  newStatus: AttendanceStatus;
  reason: string;
  correctedBy: string;
  deviceId: string;
}

export interface Invoice {
  id: string;
  tenantId: string;
  invoiceNumber: string;
  studentId: string;
  levelAtGeneration: AcademicLevel;
  cycleStartDate: string;
  cycleEndDate: string;
  generatedDate: string;
  anchorDay: number;
  amountDue: number;
  amountPaid: number;
  remainingAmount: number;
  status: InvoiceStatus;
  deviceId: string;
}

export interface Payment {
  id: string;
  tenantId: string;
  receiptNumber: string;
  studentId: string;
  paymentType: 'initial' | 'complementaire';
  primaryInvoiceId: string;
  amountCashReceived: number;
  creditApplied: number;
  totalSettled: number;
  overpaymentCreditGenerated: number;
  refundedAmount: number;
  method: PaymentMethod;
  externalRef?: string;
  paperReceipt?: string;
  paymentDate: string;
  paymentDateTimeAbidjan: string;
  printCount: number;
  status: 'valide' | 'annule';
  correctionRefId?: string;
  notes?: string;
  operationId: string;
  deviceId: string;
  createdBy: string;
  pendingServer?: boolean;
}

export interface PaymentAllocation {
  id: string;
  tenantId: string;
  paymentId: string;
  invoiceId: string;
  studentId: string;
  amountAllocated: number;
  allocationSource: 'payment' | 'credit';
  deviceId: string;
}

export interface StudentCredit {
  id: string;
  tenantId: string;
  studentId: string;
  sourcePaymentId: string;
  initialAmount: number;
  remainingAmount: number;
  status: 'disponible' | 'epuise' | 'rembourse';
  deviceId: string;
}

export interface Refund {
  id: string;
  tenantId: string;
  refundReceiptNumber: string;
  studentId: string;
  paymentId: string;
  amount: number;
  method: PaymentMethod;
  externalRef?: string;
  reason: string;
  refundDate: string;
  operationId: string;
  deviceId: string;
  createdBy: string;
}

export interface Expense {
  id: string;
  tenantId: string;
  reference: string;
  category: string;
  description: string;
  amount: number;
  method: PaymentMethod;
  externalRef?: string;
  expenseDate: string;
  status: 'validee' | 'annulee';
  correctionRefId?: string;
  operationId: string;
  deviceId: string;
  createdBy: string;
  pendingServer?: boolean;
}

export interface OtherRevenue {
  id: string;
  tenantId: string;
  reference: string;
  category: string;
  description: string;
  amount: number;
  method: PaymentMethod;
  externalRef?: string;
  revenueDate: string;
  status: 'validee' | 'annulee';
  correctionRefId?: string;
  operationId: string;
  deviceId: string;
  createdBy: string;
  pendingServer?: boolean;
}

export interface FinancialAdjustment {
  id: string;
  tenantId: string;
  reference: string;
  targetCollection: string;
  targetId: string;
  adjustmentType:
    | 'annulation_paiement'
    | 'annulation_depense'
    | 'annulation_recette'
    | 'rectification_cloture';
  amountDelta: number;
  reason: string;
  authorEmail: string;
  deviceId: string;
}

export type ClosingScope = 'caisse_especes' | 'tresorerie_globale';

export interface CashClosing {
  id: string;
  tenantId: string;
  reference: string;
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
  variance: number;
  varianceJustification?: string;
  waveTotal: number;
  orangeTotal: number;
  mtnTotal: number;
  moovTotal?: number;
  transferTotal: number;
  checkTotal: number;
  closedBy: string;
  deviceId: string;
}

export interface Prospect {
  id: string;
  tenantId: string;
  firstName: string;
  lastName: string;
  phone: string;
  neighborhood?: string;
  targetLevel: AcademicLevel;
  acquisitionChannel: string;
  stage: ProspectStage;
  nextFollowUpDate?: string;
  lossReason?: string;
  convertedStudentId?: string;
  notes?: string;
  deviceId: string;
}

export interface ProspectFollowUp {
  id: string;
  tenantId: string;
  prospectId: string;
  contactDate: string;
  channel: string;
  summary: string;
  nextFollowUpDate?: string;
  createdBy: string;
  deviceId: string;
}

export type ReminderChannel = 'appel' | 'sms' | 'whatsapp' | 'en_personne';
export type ReminderKind = 'pre_echeance' | 'retard' | 'suspension' | 'fratrie' | 'autre';

export type PaymentPromiseStatus = 'a_venir' | 'respectee' | 'echue' | 'annulee';

export interface PaymentPromise {
  id: string;
  tenantId: string;
  studentId: string;
  invoiceId?: string;
  promisedAmount: number;
  promisedDate: string;
  note?: string;
  status: PaymentPromiseStatus;
  statusNote?: string;
  createdBy: string;
  updatedBy: string;
  deviceId: string;
}

export interface PaymentPromiseHistory {
  id: string;
  tenantId: string;
  promiseId: string;
  studentId: string;
  action: 'creation' | 'modification' | 'statut';
  previousStatus?: PaymentPromiseStatus;
  newStatus: PaymentPromiseStatus;
  previousDate?: string;
  newDate: string;
  previousAmount?: number;
  newAmount: number;
  note?: string;
  changedBy: string;
  deviceId: string;
  createdAt?: unknown;
}

export type DiscountType = 'pourcentage' | 'montant_fixe';

export interface StudentDiscount {
  id: string;
  tenantId: string;
  studentId: string;
  discountType: DiscountType;
  value: number;
  isActive: boolean;
  effectiveFromDate: string;
  reason: string;
  updatedBy: string;
  deviceId: string;
}

export interface StudentDiscountHistory {
  id: string;
  tenantId: string;
  discountId: string;
  studentId: string;
  action: 'creation' | 'modification' | 'desactivation' | 'reactivation';
  discountType: DiscountType;
  previousValue?: number;
  newValue: number;
  isActive: boolean;
  effectiveFromDate: string;
  reason: string;
  changedBy: string;
  deviceId: string;
  createdAt?: unknown;
}

export interface ParentReminder {
  id: string;
  tenantId: string;
  studentId: string;
  invoiceIds?: string[];
  reminderDate: string;
  reminderDateTimeAbidjan: string;
  channel: ReminderChannel;
  kind: ReminderKind;
  summary: string;
  sentBy: string;
  deviceId: string;
  pendingServer?: boolean;
}

export type AbsenceNotificationStatus =
  | 'en_attente_validation'
  | 'approuvee'
  | 'prete_envoi_auto'
  | 'envoyee'
  | 'erreur_envoi'
  | 'annulee';

export type AbsenceNotificationKind = 'absence_injustifiee' | 'alerte_seuil';

export interface AbsenceNotificationConfig {
  validationRequired: boolean;
  autoSendEnabled: boolean;
  alertThreshold: number;
  followUpCooldownDays: number;
  absenceTemplate: string;
  repeatTemplate: string;
}

export interface AbsenceNotification {
  id: string;
  tenantId: string;
  sessionId: string;
  groupId: string;
  groupCode: string;
  studentId: string;
  studentName: string;
  absenceDate: string;
  startTime: string;
  endTime: string;
  nextSessionDate?: string;
  nextSessionTime?: string;
  recipientName: string;
  recipientPhone?: string;
  attendanceStatus: AttendanceStatus;
  attendanceVersion: number;
  absenceCount: number;
  kind: AbsenceNotificationKind;
  status: AbsenceNotificationStatus;
  messageBody: string;
  missingFields?: string[];
  followUpSuppressed?: boolean;
  followUpSuppressedReason?: string;
  createdBy: string;
  createdAtAbidjan: string;
  approvedBy?: string;
  approvedAtAbidjan?: string;
  sentBy?: string;
  sentAtAbidjan?: string;
  cancelledBy?: string;
  cancelledAtAbidjan?: string;
  cancelReason?: string;
  lastError?: string;
  reminderId?: string;
  deviceId: string;
  pendingServer?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actionType: string;
  actorEmail: string;
  deviceId: string;
  targetCollection: string;
  targetId: string;
  summary: string;
  details?: string;
  createdAt?: unknown;
}

export interface BackupRecord {
  id: string;
  tenantId: string;
  backupDate: string;
  timestampAbidjan: string;
  destination: 'google_drive' | 'local_download';
  driveFileId?: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  recordCount: number;
  status: 'success' | 'failed';
  errorMessage?: string;
  createdBy: string;
  deviceId: string;
}

export type OfflineQueueStatus = 'pending_server' | 'syncing' | 'conflict' | 'failed';

export interface OfflineOperation {
  operationId: string;
  kind:
    | 'payment_create'
    | 'attendance_mark'
    | 'expense_create'
    | 'revenue_create'
    | 'refund_create'
    | 'reminder_create'
    | 'student_create'
    | 'student_update'
    | 'prospect_create';
  payload: Record<string, unknown>;
  createdAtAbidjan: string;
  status: OfflineQueueStatus;
  errorMessage?: string;
  conflictDetails?: string;
  attempts: number;
}
