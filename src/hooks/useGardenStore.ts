import {useCallback, useEffect, useRef, useState} from 'react';
import {onAuthStateChanged, type User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {INITIAL_GARDEN_STATE} from '../data/seedData';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from '../lib/firebase';
import {
  clearSyncQueue,
  enqueueSyncMutation,
  markIdDeleted,
  readDeletedIds,
  readOfflineState,
  readSyncQueue,
  writeOfflineState,
} from '../lib/offlineDb';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  canApplyServerMutation,
  DEFAULT_STUDENT_GROUP,
  getPermissionsForRole,
  isValidGardenGroup,
  isValidUserRole,
  normalizeGardenGroup,
  type RolePermissions,
} from '../lib/rbac';
import {
  hasMissingUserRecords,
  isDummyRecordId,
  mergeGardenStates,
  stripDummyRecords,
} from '../lib/stateMerge';
import type {
  AuditLogEntry,
  AuthMode,
  AuthStatus,
  CareTaskReminder,
  CycleReflection,
  DailyJournalEntry,
  FinanceRecord,
  GardenGroup,
  GardenState,
  HarvestRecord,
  LocalAccountSummary,
  LocalAuthUser,
  NotificationSettings,
  PhotoDocRecord,
  PlantProfile,
  RoleInviteRecord,
  StudentGroupDirectoryEntry,
  SupervisorNote,
  SupervisorNoteType,
  SyncMutation,
  UserRole,
  UserRoleRecord,
  WeeklyReportLog,
} from '../types/garden';
import {useOnlineStatus} from './usePWAInstall';

const VALID_STAGES = new Set([
  'Persiapan',
  'Semai',
  'Pindah tanam',
  'Pemeliharaan',
  'Panen',
  'Pengolahan/Pemasaran',
]);

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

function toIsoString(val: unknown, fallback: string): string {
  if (typeof val === 'string' && val.length > 0) return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  return fallback;
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function buildPlantDoc(p: PlantProfile, uid: string, withServerTimestamps = true) {
  const safeSlug =
    p.slug
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 128) || 'tanaman-irma';

  return {
    id: sanitizeId(p.id, 'plant'),
    slug: safeSlug,
    name: (p.name || 'Sayuran Kebun').trim().slice(0, 100),
    latinName: (p.latinName || 'Species sp.').trim().slice(0, 120),
    variety: (p.variety || 'Organik Kebun IRMA').trim().slice(0, 120),
    plotName: (p.plotName || 'Bedengan Kebun').trim().slice(0, 80),
    imageUrl: (p.imageUrl || '/src/assets/images/crop_selada_hijau_1796099022565.jpg').slice(0, 195000),
    plantedDate: (p.plantedDate || new Date().toISOString().slice(0, 10)).slice(0, 20),
    cycleNumber: clampInt(p.cycleNumber, 1, 100, 1),
    stage: VALID_STAGES.has(p.stage) ? p.stage : 'Pemeliharaan',
    origin: (p.origin || '').slice(0, 1500),
    cultivationProcess: Array.isArray(p.cultivationProcess) ? p.cultivationProcess.slice(0, 20) : [],
    utilization: Array.isArray(p.utilization)
      ? p.utilization.slice(0, 20).map((u) => String(u).slice(0, 400))
      : [],
    harvestCycleDays: clampInt(p.harvestCycleDays, 1, 365, 35),
    germinationDays: (p.germinationDays || '3-7 hari').slice(0, 60),
    transplantDays: (p.transplantDays || '10-14 HSS').slice(0, 60),
    nutritionNeeds: p.nutritionNeeds || {
      phRange: '6.0 - 6.8',
      fertilizer: 'POC organik',
      wateringFrequency: '2x sehari',
      sunlight: '5-6 jam/hari',
      spacing: '20 x 20 cm',
      specialNotes: '',
    },
    isPublic: true,
    authorUid: uid,
    ...(withServerTimestamps ? {createdAt: serverTimestamp(), updatedAt: serverTimestamp()} : {}),
  };
}

function buildJournalDoc(j: DailyJournalEntry, uid: string) {
  const recorder = (j.recorderName || '').trim().slice(0, 120);
  const photoId = j.photoId ? sanitizeId(j.photoId, 'p') : '';
  return {
    id: sanitizeId(j.id, 'j'),
    date: (j.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
    dayName: (j.dayName && j.dayName.length >= 3 ? j.dayName : 'Senin').slice(0, 20),
    weekNumber: clampInt(j.weekNumber, 1, 52, 1),
    stage: VALID_STAGES.has(j.stage) ? j.stage : 'Pemeliharaan',
    plantId: (j.plantId || 'plant-selada').slice(0, 128),
    petugas: Array.isArray(j.petugas)
      ? j.petugas.slice(0, 20).map((m) => String(m).slice(0, 80))
      : [],
    weather: j.weather === 'Berawan' || j.weather === 'Hujan' ? j.weather : 'Cerah',
    activities: {
      siramPagi: Boolean(j.activities?.siramPagi),
      siramSore: Boolean(j.activities?.siramSore),
      gulma: Boolean(j.activities?.gulma),
      pupuk: Boolean(j.activities?.pupuk),
      hama: Boolean(j.activities?.hama),
    },
    sample1Cm: clampNum(j.sample1Cm, 0, 500, 0),
    sample2Cm: clampNum(j.sample2Cm, 0, 500, 0),
    sample3Cm: clampNum(j.sample3Cm, 0, 500, 0),
    leafCount: clampInt(j.leafCount, 0, 500, 0),
    condition: (j.condition || 'Segar, baik').trim().slice(0, 240) || 'Segar, baik',
    issueAndAction: (j.issueAndAction || '').slice(0, 600),
    documented: Boolean(j.documented),
    ...(photoId ? {photoId} : {}),
    supervisorInitials: (j.supervisorInitials || '').slice(0, 16),
    ...(recorder ? {recorderName: recorder} : {}),
    ...(isValidGardenGroup(j.groupId) ? {groupId: j.groupId} : {}),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildCareReminderDoc(r: CareTaskReminder, uid: string) {
  return {
    id: sanitizeId(r.id, 'rem'),
    type: r.type,
    plantId: (r.plantId || 'plant-selada').slice(0, 128),
    plantName: (r.plantName || 'Tanaman Kebun').slice(0, 120),
    plotName: (r.plotName || 'Bedengan A1-C1').slice(0, 120),
    dueTime: (r.dueTime || '06:30').slice(0, 10),
    dueDate: (r.dueDate || new Date().toISOString().slice(0, 10)).slice(0, 20),
    frequencyLabel: (r.frequencyLabel || 'Harian').slice(0, 120),
    completedToday: Boolean(r.completedToday),
    ...(r.lastCompletedAt ? {lastCompletedAt: r.lastCompletedAt.slice(0, 40)} : {}),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildHarvestDoc(h: HarvestRecord, uid: string) {
  return {
    id: sanitizeId(h.id, 'h'),
    date: (h.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
    monthKey: (h.monthKey || new Date().toISOString().slice(0, 7)).slice(0, 10),
    cycle: clampInt(h.cycle, 1, 100, 1),
    plantId: (h.plantId || 'plant-selada').slice(0, 128),
    plantName: (h.plantName || 'Sayuran').slice(0, 120),
    quantityPlants: clampInt(h.quantityPlants, 0, 10000, 0),
    weightGrams: clampInt(h.weightGrams, 0, 1000000, 0),
    quality: h.quality === 'Sedang' || h.quality === 'Kurang' ? h.quality : 'Baik',
    utilization:
      h.utilization === 'Dibagikan' || h.utilization === 'Diolah' ? h.utilization : 'Dijual',
    officer: (h.officer || 'Anggota IRMA').trim().slice(0, 120) || 'Anggota IRMA',
    notes: (h.notes || '').slice(0, 400),
    ...(isValidGardenGroup(h.groupId) ? {groupId: h.groupId} : {}),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildFinanceDoc(f: FinanceRecord, uid: string) {
  return {
    id: sanitizeId(f.id, 'f'),
    date: (f.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
    description: (f.description || 'Transaksi Kebun').trim().slice(0, 240) || 'Transaksi Kebun',
    quantity: clampInt(f.quantity, 0, 100000, 0),
    unitPrice: clampInt(f.unitPrice, 0, 100000000, 0),
    income: clampInt(f.income, 0, 1000000000, 0),
    expense: clampInt(f.expense, 0, 1000000000, 0),
    treasurerInitials: (f.treasurerInitials || 'BD').slice(0, 16),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildPhotoDoc(p: PhotoDocRecord, uid: string) {
  return {
    id: sanitizeId(p.id, 'p'),
    weekNumber: clampInt(p.weekNumber, 1, 52, 1),
    date: (p.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
    stage: VALID_STAGES.has(p.stage) ? p.stage : 'Pemeliharaan',
    contentType: p.contentType === 'Video' || p.contentType === 'Reels' ? p.contentType : 'Foto',
    officer: (p.officer || 'IT IRMA').trim().slice(0, 120) || 'IT IRMA',
    caption: (p.caption || 'Dokumentasi kebun IRMA').trim().slice(0, 500) || 'Dokumentasi kebun IRMA',
    imageUrl: (p.imageUrl || '/src/assets/images/hero_garden_irma_1796099022338.jpg').slice(0, 195000),
    instagramUrl: (p.instagramUrl || 'https://instagram.com/irma.sman2ciamis').slice(0, 300),
    verifiedByAdvisor: Boolean(p.verifiedByAdvisor),
    ...(isValidGardenGroup(p.groupId) ? {groupId: p.groupId} : {}),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildWeeklyReportDoc(w: WeeklyReportLog, uid: string) {
  return {
    id: sanitizeId(w.id, 'wr'),
    weekNumber: clampInt(w.weekNumber, 1, 52, 1),
    dateRange: (w.dateRange || 'Minggu Berjalan').trim().slice(0, 80) || 'Minggu Berjalan',
    recorderName: (w.recorderName || 'Tim Kebun IRMA').trim().slice(0, 120) || 'Tim Kebun IRMA',
    pancaWaluyaReflection: (w.pancaWaluyaReflection || '').slice(0, 800),
    instagramLink: (w.instagramLink || '').slice(0, 300),
    summaryText: (w.summaryText || '').slice(0, 1200),
    sentVia: (w.sentVia || 'Aplikasi Kebun IRMA').slice(0, 100),
    sentAt: (w.sentAt || new Date().toISOString()).slice(0, 40),
    ...(isValidGardenGroup(w.groupId) ? {groupId: w.groupId} : {}),
    isClubShared: true,
    authorUid: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeNotificationSettings(s: NotificationSettings): NotificationSettings {
  return {
    morningWateringTime: (s.morningWateringTime || '06:30').slice(0, 10),
    eveningWateringTime: (s.eveningWateringTime || '16:15').slice(0, 10),
    fertilizerIntervalDays: clampInt(s.fertilizerIntervalDays, 1, 60, 7),
    weeklyHealthPushDay: s.weeklyHealthPushDay || 'Jumat',
    pushEnabled: Boolean(s.pushEnabled),
    ...(s.lastHealthPushSentAt ? {lastHealthPushSentAt: s.lastHealthPushSentAt.slice(0, 40)} : {}),
  };
}

export function useGardenStore() {
  const isOnline = useOnlineStatus();
  const [state, setState] = useState<GardenState>(INITIAL_GARDEN_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [localUser, setLocalUser] = useState<LocalAuthUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [authStatusReady, setAuthStatusReady] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    hasAccountsConfigured: false,
    configuredUsernames: [],
    envConfiguredRoles: [],
    backendAvailable: false,
  });
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<GardenGroup | undefined>(undefined);
  const [roleResolvedUid, setRoleResolvedUid] = useState<string | null>(null);
  const [roleLoading, setRoleLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [userRolesList, setUserRolesList] = useState<UserRoleRecord[]>([]);
  const [roleInvitesList, setRoleInvitesList] = useState<RoleInviteRecord[]>([]);
  const [localAccountsList, setLocalAccountsList] = useState<LocalAccountSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [supervisorNotes, setSupervisorNotes] = useState<SupervisorNote[]>([]);
  const [studentGroupsList, setStudentGroupsList] = useState<StudentGroupDirectoryEntry[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);

  const stateRef = useRef<GardenState>(INITIAL_GARDEN_STATE);
  const userRef = useRef<User | null>(null);
  const localUserRef = useRef<LocalAuthUser | null>(null);
  const customTokenRef = useRef<string | null>(null);
  const userRoleRef = useRef<UserRole | null>(null);
  const activeGroupIdRef = useRef<GardenGroup | undefined>(undefined);
  const syncingRef = useRef(false);
  const seededUidRef = useRef<string | null>(null);
  const seedPromiseRef = useRef<Promise<void> | null>(null);

  const authLoading = !firebaseAuthReady || !authStatusReady;
  const authMode: AuthMode | null = localUser ? 'password' : user ? 'google' : null;
  const isAuthenticated = Boolean(localUser || (user && user.emailVerified));
  const activeUid = localUser?.uid ?? user?.uid ?? null;
  const activeUsername = localUser?.username ?? null;
  const activeDisplayName = localUser?.displayName || user?.displayName || user?.email || '';

  const permissions: RolePermissions = getPermissionsForRole(userRole);

  const getActiveBearerToken = useCallback(async (): Promise<string | null> => {
    if (customTokenRef.current) return customTokenRef.current;
    if (userRef.current && userRef.current.emailVerified) {
      return userRef.current.getIdToken();
    }
    return null;
  }, []);

  const updateLocalState = useCallback(async (updater: (prev: GardenState) => GardenState) => {
    const next = updater(stateRef.current);
    next.updatedAt = new Date().toISOString();
    stateRef.current = next;
    setState(next);
    await writeOfflineState(next);
  }, []);

  const ensureFirestoreSeeded = useCallback(async (currentUser: User, role: UserRole) => {
    if (!currentUser.emailVerified || !navigator.onLine) return;
    if (seededUidRef.current === currentUser.uid) return;
    if (seedPromiseRef.current) {
      await seedPromiseRef.current;
      return;
    }

    const runSeed = async () => {
      const configRef = doc(db, 'clubConfig', 'main');
      let configSnap;
      try {
        configSnap = await getDoc(configRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'clubConfig/main');
      }

      if (configSnap.exists()) {
        seededUidRef.current = currentUser.uid;
        return;
      }

      // Strict separation: ONLY Pembina initializes baseline operational garden docs
      if (role !== 'pembina') {
        seededUidRef.current = currentUser.uid;
        return;
      }

      // Only seed structural reference data (plant encyclopedia, care reminders, clubConfig).
      // Never seed dummy journals, harvests, finances, photos, or weeklyReports.
      const [plantsSnap, remSnap] = await Promise.all([
        getDocs(query(collection(db, 'plants'), where('isPublic', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'plants'),
        ),
        getDocs(query(collection(db, 'careReminders'), where('isClubShared', '==', true))).catch(
          (err) => handleFirestoreError(err, OperationType.LIST, 'careReminders'),
        ),
      ]);

      const deleted = readDeletedIds();
      const deletedPlantSet = new Set(deleted.plants ?? []);
      const batch = writeBatch(db);
      const existingPlantIds = new Set(plantsSnap.docs.map((d) => d.id));
      for (const p of INITIAL_GARDEN_STATE.plants) {
        if (!existingPlantIds.has(p.id) && !deletedPlantSet.has(p.id)) {
          batch.set(doc(db, 'plants', p.id), buildPlantDoc(p, currentUser.uid));
        }
      }

      const existingRemIds = new Set(remSnap.docs.map((d) => d.id));
      for (const r of INITIAL_GARDEN_STATE.careReminders) {
        if (!existingRemIds.has(r.id)) {
          batch.set(doc(db, 'careReminders', r.id), buildCareReminderDoc(r, currentUser.uid));
        }
      }

      batch.set(configRef, {
        id: 'main',
        cycleReflection: INITIAL_GARDEN_STATE.cycleReflection,
        notificationSettings: sanitizeNotificationSettings(INITIAL_GARDEN_STATE.notificationSettings),
        isClubShared: true,
        authorUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'initial_seed_batch');
      }
      seededUidRef.current = currentUser.uid;
    };

    seedPromiseRef.current = runSeed().finally(() => {
      seedPromiseRef.current = null;
    });

    await seedPromiseRef.current;
  }, []);

  const reconcileLocalWithFirestore = useCallback(
    async (currentUser: User, role: UserRole): Promise<number> => {
      const deleted = readDeletedIds();
      const isPembinaUser = role === 'pembina';
      const canWriteOps = role === 'pembina' || role === 'siswa';
      const canCreateJournalOrPhoto = role === 'siswa';
      const canVerifyOps = role === 'pembina';
      const studentGroup = role === 'siswa' ? normalizeGardenGroup(activeGroupIdRef.current) : null;

      const isVisibleToCurrentStudent = (data: Record<string, unknown>): boolean => {
        if (!studentGroup) return true;
        if (typeof data.groupId === 'string' && data.groupId.length > 0) {
          return data.groupId === studentGroup;
        }
        if (typeof data.authorUid === 'string' && data.authorUid !== currentUser.uid) {
          return false;
        }
        return true;
      };

      const [plantsSnap, journalsSnap, harvestsSnap, finSnap, photosSnap, reportsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'plants'), where('isPublic', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'plants'),
        ),
        getDocs(query(collection(db, 'journals'), where('isClubShared', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'journals'),
        ),
        getDocs(query(collection(db, 'harvests'), where('isClubShared', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'harvests'),
        ),
        getDocs(query(collection(db, 'finances'), where('isClubShared', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'finances'),
        ),
        getDocs(query(collection(db, 'photos'), where('isClubShared', '==', true))).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'photos'),
        ),
        getDocs(query(collection(db, 'weeklyReports'), where('isClubShared', '==', true))).catch(
          (err) => handleFirestoreError(err, OperationType.LIST, 'weeklyReports'),
        ),
      ]);

    const ops: Array<
      | {kind: 'set'; path: [string, string]; data: Record<string, unknown>}
      | {kind: 'delete'; path: [string, string]}
    > = [];

    const remotePlantIds = new Set(plantsSnap.docs.map((d) => d.id));
    const remoteJournalIds = new Set<string>();
    const remoteHarvestIds = new Set<string>();
    const remoteFinIds = new Set<string>();
    const remotePhotoIds = new Set<string>();
    const remoteReportIds = new Set<string>();

    const remoteJournals: DailyJournalEntry[] = [];
    for (const d of journalsSnap.docs) {
      const data = d.data();
      const id = String(data.id || d.id);
      remoteJournalIds.add(id);
      if (isDummyRecordId('journals', id)) {
        if (data.authorUid === currentUser.uid || isPembinaUser) {
          ops.push({kind: 'delete', path: ['journals', d.id]});
        }
        continue;
      }
      if (deleted.journals.includes(id)) continue;
      if (!isVisibleToCurrentStudent(data)) continue;
      remoteJournals.push({
        id,
        date: String(data.date || ''),
        dayName: String(data.dayName || 'Senin'),
        weekNumber: Number(data.weekNumber || 1),
        stage: data.stage,
        plantId: String(data.plantId || 'plant-selada'),
        petugas: Array.isArray(data.petugas) ? data.petugas : [],
        weather: data.weather || 'Cerah',
        activities: data.activities || {
          siramPagi: false,
          siramSore: false,
          gulma: false,
          pupuk: false,
          hama: false,
        },
        sample1Cm: Number(data.sample1Cm || 0),
        sample2Cm: Number(data.sample2Cm || 0),
        sample3Cm: Number(data.sample3Cm || 0),
        leafCount: Number(data.leafCount || 0),
        condition: String(data.condition || ''),
        issueAndAction: String(data.issueAndAction || ''),
        documented: Boolean(data.documented),
        ...(data.photoId ? {photoId: String(data.photoId)} : {}),
        supervisorInitials: String(data.supervisorInitials || ''),
        ...(data.recorderName ? {recorderName: String(data.recorderName)} : {}),
        ...(data.groupId ? {groupId: String(data.groupId)} : {}),
        ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
        createdAt: toIsoString(data.createdAt, new Date().toISOString()),
      } as DailyJournalEntry);
    }

    const remoteHarvests: HarvestRecord[] = [];
    for (const d of harvestsSnap.docs) {
      const data = d.data();
      const id = String(data.id || d.id);
      remoteHarvestIds.add(id);
      if (isDummyRecordId('harvests', id)) {
        if (data.authorUid === currentUser.uid || isPembinaUser) {
          ops.push({kind: 'delete', path: ['harvests', d.id]});
        }
        continue;
      }
      if (deleted.harvests.includes(id)) continue;
      if (!isVisibleToCurrentStudent(data)) continue;
      remoteHarvests.push({
        id,
        date: String(data.date || ''),
        monthKey: String(data.monthKey || ''),
        cycle: Number(data.cycle || 1),
        plantId: String(data.plantId || ''),
        plantName: String(data.plantName || ''),
        quantityPlants: Number(data.quantityPlants || 0),
        weightGrams: Number(data.weightGrams || 0),
        quality: data.quality || 'Baik',
        utilization: data.utilization || 'Dijual',
        officer: String(data.officer || ''),
        notes: String(data.notes || ''),
        ...(data.groupId ? {groupId: String(data.groupId)} : {}),
        ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
      } as HarvestRecord);
    }

    const remoteFinances: FinanceRecord[] = [];
    for (const d of finSnap.docs) {
      const data = d.data();
      const id = String(data.id || d.id);
      remoteFinIds.add(id);
      if (isDummyRecordId('finances', id)) {
        if (data.authorUid === currentUser.uid || isPembinaUser) {
          ops.push({kind: 'delete', path: ['finances', d.id]});
        }
        continue;
      }
      if (deleted.finances.includes(id)) continue;
      remoteFinances.push({
        id,
        date: String(data.date || ''),
        description: String(data.description || ''),
        quantity: Number(data.quantity || 0),
        unitPrice: Number(data.unitPrice || 0),
        income: Number(data.income || 0),
        expense: Number(data.expense || 0),
        treasurerInitials: String(data.treasurerInitials || ''),
        ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
      } as FinanceRecord);
    }

    const remotePhotos: PhotoDocRecord[] = [];
    for (const d of photosSnap.docs) {
      const data = d.data();
      const id = String(data.id || d.id);
      remotePhotoIds.add(id);
      if (isDummyRecordId('photos', id)) {
        if (data.authorUid === currentUser.uid || isPembinaUser) {
          ops.push({kind: 'delete', path: ['photos', d.id]});
        }
        continue;
      }
      if (deleted.photos.includes(id)) continue;
      if (!isVisibleToCurrentStudent(data)) continue;
      remotePhotos.push({
        id,
        weekNumber: Number(data.weekNumber || 1),
        date: String(data.date || ''),
        stage: data.stage,
        contentType: data.contentType || 'Foto',
        officer: String(data.officer || ''),
        caption: String(data.caption || ''),
        imageUrl: String(data.imageUrl || ''),
        instagramUrl: String(data.instagramUrl || ''),
        verifiedByAdvisor: Boolean(data.verifiedByAdvisor),
        ...(data.groupId ? {groupId: String(data.groupId)} : {}),
        ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
      } as PhotoDocRecord);
    }

    const remoteReports: WeeklyReportLog[] = [];
    for (const d of reportsSnap.docs) {
      const data = d.data();
      const id = String(data.id || d.id);
      remoteReportIds.add(id);
      if (isDummyRecordId('weeklyReports', id)) {
        if (data.authorUid === currentUser.uid || isPembinaUser) {
          ops.push({kind: 'delete', path: ['weeklyReports', d.id]});
        }
        continue;
      }
      if (deleted.weeklyReports.includes(id)) continue;
      if (!isVisibleToCurrentStudent(data)) continue;
      remoteReports.push({
        id,
        weekNumber: Number(data.weekNumber || 1),
        dateRange: String(data.dateRange || ''),
        recorderName: String(data.recorderName || 'Tim Kebun IRMA'),
        pancaWaluyaReflection: String(data.pancaWaluyaReflection || ''),
        instagramLink: String(data.instagramLink || ''),
        summaryText: String(data.summaryText || ''),
        sentVia: String(data.sentVia || ''),
        sentAt: String(data.sentAt || ''),
        ...(data.groupId ? {groupId: String(data.groupId)} : {}),
        ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
      } as WeeklyReportLog);
    }

    const deletedPlantSet = new Set(deleted.plants ?? []);
    const remotePlants: PlantProfile[] = plantsSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          slug: String(data.slug || ''),
          name: String(data.name || ''),
          latinName: String(data.latinName || ''),
          variety: String(data.variety || 'Organik Kebun IRMA'),
          plotName: String(data.plotName || ''),
          imageUrl: String(data.imageUrl || '/src/assets/images/crop_selada_hijau_1796099022565.jpg'),
          plantedDate: String(data.plantedDate || ''),
          cycleNumber: Number(data.cycleNumber || 1),
          stage: data.stage,
          origin: String(data.origin || ''),
          cultivationProcess: Array.isArray(data.cultivationProcess) ? data.cultivationProcess : [],
          utilization: Array.isArray(data.utilization) ? data.utilization : [],
          harvestCycleDays: Number(data.harvestCycleDays || 35),
          germinationDays: String(data.germinationDays || ''),
          transplantDays: String(data.transplantDays || ''),
          nutritionNeeds: data.nutritionNeeds || INITIAL_GARDEN_STATE.plants[0].nutritionNeeds,
        } as PlantProfile;
      })
      .filter((p) => !deletedPlantSet.has(p.id));

    // Push any local user-managed records missing from Firestore (e.g., after redeploy or offline work)
    // Admin (technical), Wakasek, and Kepsek NEVER push routine operational garden writes.
    let uploadedUserRecords = 0;
    const localClean = stripDummyRecords(stateRef.current, deleted);

    if (canWriteOps) {
      if (isPembinaUser) {
        for (const p of localClean.plants) {
          const safeId = sanitizeId(p.id, 'plant');
          if (!remotePlantIds.has(p.id) && !remotePlantIds.has(safeId)) {
            ops.push({
              kind: 'set',
              path: ['plants', safeId],
              data: buildPlantDoc(p, currentUser.uid),
            });
            uploadedUserRecords += 1;
          }
        }
      }
      if (canCreateJournalOrPhoto) {
        for (const j of localClean.journals) {
          const safeId = sanitizeId(j.id, 'j');
          if (!remoteJournalIds.has(j.id) && !remoteJournalIds.has(safeId)) {
            const safeJournal = canVerifyOps ? j : {...j, supervisorInitials: ''};
            ops.push({
              kind: 'set',
              path: ['journals', safeId],
              data: buildJournalDoc(safeJournal, currentUser.uid),
            });
            uploadedUserRecords += 1;
          }
        }
      }
      for (const h of localClean.harvests) {
        const safeId = sanitizeId(h.id, 'h');
        if (!remoteHarvestIds.has(h.id) && !remoteHarvestIds.has(safeId)) {
          ops.push({
            kind: 'set',
            path: ['harvests', safeId],
            data: buildHarvestDoc(h, currentUser.uid),
          });
          uploadedUserRecords += 1;
        }
      }
      for (const f of localClean.finances) {
        const safeId = sanitizeId(f.id, 'f');
        if (!remoteFinIds.has(f.id) && !remoteFinIds.has(safeId)) {
          ops.push({
            kind: 'set',
            path: ['finances', safeId],
            data: buildFinanceDoc(f, currentUser.uid),
          });
          uploadedUserRecords += 1;
        }
      }
      if (canCreateJournalOrPhoto) {
        for (const ph of localClean.photos) {
          const safeId = sanitizeId(ph.id, 'p');
          if (!remotePhotoIds.has(ph.id) && !remotePhotoIds.has(safeId)) {
            const safePhoto = canVerifyOps ? ph : {...ph, verifiedByAdvisor: false};
            ops.push({
              kind: 'set',
              path: ['photos', safeId],
              data: buildPhotoDoc(safePhoto, currentUser.uid),
            });
            uploadedUserRecords += 1;
          }
        }
      }
      for (const wr of localClean.weeklyReports) {
        const safeId = sanitizeId(wr.id, 'wr');
        if (!remoteReportIds.has(wr.id) && !remoteReportIds.has(safeId)) {
          ops.push({
            kind: 'set',
            path: ['weeklyReports', safeId],
            data: buildWeeklyReportDoc(wr, currentUser.uid),
          });
          uploadedUserRecords += 1;
        }
      }
    }

    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const ref = doc(db, op.path[0], op.path[1]);
        if (op.kind === 'set') {
          batch.set(ref, op.data);
        } else {
          batch.delete(ref);
        }
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'reconcile_firestore_batch');
      }
    }

    const remoteSnapshot: GardenState = {
      ...stateRef.current,
      plants:
        remotePlants.length > 0 || (deleted.plants?.length ?? 0) > 0
          ? remotePlants
          : stateRef.current.plants,
      journals: remoteJournals,
      harvests: remoteHarvests,
      finances: remoteFinances,
      photos: remotePhotos,
      weeklyReports: remoteReports,
      updatedAt: new Date().toISOString(),
    };

    const merged = mergeGardenStates(
      localClean,
      remoteSnapshot,
      deleted,
      INITIAL_GARDEN_STATE.picketSchedule,
    );
    stateRef.current = merged;
    setState(merged);
    await writeOfflineState(merged);
    return uploadedUserRecords;
  }, []);

  const syncViaServerApi = useCallback(
    async (interactive: boolean, currentUser?: User | null, role?: UserRole | null): Promise<boolean> => {
      try {
        const deletedIds = readDeletedIds();
        const activeRole = role ?? userRoleRef.current;
        if (!activeRole) {
          return false;
        }
        let token = customTokenRef.current;
        if (!token) {
          const activeUser = currentUser ?? userRef.current;
          if (!activeUser || !activeUser.emailVerified) {
            return false;
          }
          token = await activeUser.getIdToken();
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const queue = await readSyncQueue();
        const allowedQueue = queue.filter((m) => canApplyServerMutation(activeRole, m.action, m.payload).allowed);
        if (allowedQueue.length > 0) {
          const res = await fetch('/api/sync', {
            method: 'POST',
            headers,
            body: JSON.stringify({mutations: allowedQueue}),
          });
          const contentType = res.headers.get('content-type') || '';
          if (!res.ok || !contentType.includes('application/json')) {
            return false;
          }
          const data = (await res.json()) as {syncedCount?: number; state?: GardenState};
          if (data?.state && Array.isArray(data.state.plants)) {
            const mergedAfterQueue = mergeGardenStates(
              stateRef.current,
              data.state,
              deletedIds,
              INITIAL_GARDEN_STATE.picketSchedule,
            );
            stateRef.current = mergedAfterQueue;
            setState(mergedAfterQueue);
            await writeOfflineState(mergedAfterQueue);
          }
          await clearSyncQueue();
          setPendingCount(0);
          setLastSyncMessage(`${data.syncedCount ?? allowedQueue.length} data tersinkron ke server`);
          setTimeout(() => setLastSyncMessage(null), 4000);
        }

        const res = await fetch('/api/state', {headers: {Authorization: `Bearer ${token}`}});
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          return false;
        }
        const rawServerState = (await res.json()) as GardenState;
        if (rawServerState && Array.isArray(rawServerState.plants)) {
          const cleanServer = stripDummyRecords(rawServerState, deletedIds);
          const cleanLocal = stripDummyRecords(stateRef.current, deletedIds);
          const merged = mergeGardenStates(
            cleanLocal,
            cleanServer,
            deletedIds,
            INITIAL_GARDEN_STATE.picketSchedule,
          );

          stateRef.current = merged;
          setState(merged);
          await writeOfflineState(merged);

          if (
            hasMissingUserRecords(merged, cleanServer) &&
            canApplyServerMutation(activeRole, 'REPLACE_STATE').allowed
          ) {
            const pushRes = await fetch('/api/sync', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                mutations: [
                  {
                    id: `restore-${Date.now()}`,
                    action: 'REPLACE_STATE',
                    payload: {state: merged, deletedIds},
                    createdAt: new Date().toISOString(),
                  },
                ],
              }),
            });
            if (pushRes.ok) {
              setLastSyncMessage('Data pengguna dipulihkan & disinkronkan ulang otomatis');
              setTimeout(() => setLastSyncMessage(null), 4000);
              return true;
            }
          }
        }
        if (interactive) {
          setLastSyncMessage('Data tersinkron otomatis');
          setTimeout(() => setLastSyncMessage(null), 3000);
        }
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const syncNow = useCallback(
    async (interactive = false) => {
      if (!navigator.onLine || syncingRef.current) return;
      const activeRole = userRoleRef.current;

      // Password-authenticated sessions sync strictly via server API (/api/sync & /api/state)
      if (customTokenRef.current && localUserRef.current && activeRole) {
        syncingRef.current = true;
        setIsSyncing(true);
        try {
          const ok = await syncViaServerApi(interactive, null, activeRole);
          if (!ok && interactive) {
            setLastSyncMessage('Gagal menyinkronkan ke server, data aman tersimpan lokal');
            setTimeout(() => setLastSyncMessage(null), 3500);
          }
        } finally {
          syncingRef.current = false;
          setIsSyncing(false);
        }
        return;
      }

      const currentUser = userRef.current;
      if (!currentUser || !currentUser.emailVerified || !activeRole) {
        if (interactive) {
          setLastSyncMessage('Masuk akun terlebih dahulu untuk menyinkronkan data');
          setTimeout(() => setLastSyncMessage(null), 3500);
        }
        return;
      }

      syncingRef.current = true;
      setIsSyncing(true);
      try {
        await ensureFirestoreSeeded(currentUser, activeRole);
        const queue = await readSyncQueue();
        if (queue.length > 0) {
          for (const item of queue) {
            if (!canApplyServerMutation(activeRole, item.action, item.payload).allowed) {
              continue;
            }
            switch (item.action) {
              case 'ADD_PLANT': {
                const plant = item.payload as PlantProfile;
                const docData = buildPlantDoc(plant, currentUser.uid);
                try {
                  await setDoc(doc(db, 'plants', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `plants/${docData.id}`);
                }
                break;
              }
              case 'DELETE_PLANT': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'plant');
                const docRef = doc(db, 'plants', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `plants/${safeId}`);
                }
                break;
              }
              case 'ADD_JOURNAL': {
                const journal = item.payload as DailyJournalEntry;
                const docData = buildJournalDoc(
                  {
                    ...journal,
                    ...(activeRole === 'siswa'
                      ? {groupId: normalizeGardenGroup(activeGroupIdRef.current)}
                      : {}),
                  },
                  currentUser.uid,
                );
                try {
                  await setDoc(doc(db, 'journals', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `journals/${docData.id}`);
                }
                break;
              }
              case 'UPDATE_JOURNAL': {
                const journal = item.payload as Partial<DailyJournalEntry>;
                if (!journal?.id) break;
                const safeId = sanitizeId(journal.id, 'j');
                const docRef = doc(db, 'journals', safeId);
                try {
                  await updateDoc(docRef, {
                    ...(journal.stage && VALID_STAGES.has(journal.stage)
                      ? {stage: journal.stage}
                      : {}),
                    ...(journal.weather ? {weather: journal.weather} : {}),
                    ...(journal.activities ? {activities: journal.activities} : {}),
                    ...(typeof journal.sample1Cm === 'number'
                      ? {sample1Cm: clampNum(journal.sample1Cm, 0, 500, 0)}
                      : {}),
                    ...(typeof journal.sample2Cm === 'number'
                      ? {sample2Cm: clampNum(journal.sample2Cm, 0, 500, 0)}
                      : {}),
                    ...(typeof journal.sample3Cm === 'number'
                      ? {sample3Cm: clampNum(journal.sample3Cm, 0, 500, 0)}
                      : {}),
                    ...(typeof journal.leafCount === 'number'
                      ? {leafCount: clampInt(journal.leafCount, 0, 500, 0)}
                      : {}),
                    ...(typeof journal.condition === 'string' && journal.condition.trim()
                      ? {condition: journal.condition.trim().slice(0, 240)}
                      : {}),
                    ...(typeof journal.issueAndAction === 'string'
                      ? {issueAndAction: journal.issueAndAction.slice(0, 600)}
                      : {}),
                    ...(typeof journal.documented === 'boolean'
                      ? {documented: journal.documented}
                      : {}),
                    ...(journal.recorderName
                      ? {recorderName: journal.recorderName.trim().slice(0, 120)}
                      : {}),
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  handleFirestoreError(err, OperationType.UPDATE, `journals/${safeId}`);
                }
                break;
              }
              case 'DELETE_JOURNAL': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'j');
                const docRef = doc(db, 'journals', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `journals/${safeId}`);
                }
                break;
              }
              case 'TOGGLE_JOURNAL_PARAF': {
                const {id, supervisorInitials} = item.payload as {
                  id: string;
                  supervisorInitials: string;
                };
                const safeId = sanitizeId(id, 'j');
                const docRef = doc(db, 'journals', safeId);
                try {
                  await updateDoc(docRef, {
                    supervisorInitials: (supervisorInitials || '').slice(0, 16),
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  if (msg.includes('No document to update') || msg.includes('not-found')) {
                    const localJournal = stateRef.current.journals.find((j) => j.id === id);
                    if (localJournal) {
                      try {
                        await setDoc(docRef, buildJournalDoc(localJournal, currentUser.uid));
                      } catch (createErr) {
                        handleFirestoreError(createErr, OperationType.CREATE, `journals/${safeId}`);
                      }
                    }
                  } else {
                    handleFirestoreError(err, OperationType.UPDATE, `journals/${safeId}`);
                  }
                }
                break;
              }
              case 'TOGGLE_REMINDER': {
                const {id, completedToday, lastCompletedAt} = item.payload as {
                  id: string;
                  completedToday: boolean;
                  lastCompletedAt?: string;
                };
                const safeId = sanitizeId(id, 'rem');
                const remRef = doc(db, 'careReminders', safeId);
                try {
                  await updateDoc(remRef, {
                    completedToday: Boolean(completedToday),
                    ...(lastCompletedAt ? {lastCompletedAt: lastCompletedAt.slice(0, 40)} : {}),
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  if (msg.includes('No document to update') || msg.includes('not-found')) {
                    const localRem = stateRef.current.careReminders.find((r) => r.id === id);
                    if (localRem) {
                      try {
                        await setDoc(remRef, buildCareReminderDoc(localRem, currentUser.uid));
                      } catch (createErr) {
                        handleFirestoreError(createErr, OperationType.CREATE, `careReminders/${safeId}`);
                      }
                    }
                  } else {
                    handleFirestoreError(err, OperationType.UPDATE, `careReminders/${safeId}`);
                  }
                }
                break;
              }
              case 'ADD_HARVEST': {
                const harvest = item.payload as HarvestRecord;
                const docData = buildHarvestDoc(harvest, currentUser.uid);
                try {
                  await setDoc(doc(db, 'harvests', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `harvests/${docData.id}`);
                }
                break;
              }
              case 'DELETE_HARVEST': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'h');
                const docRef = doc(db, 'harvests', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `harvests/${safeId}`);
                }
                break;
              }
              case 'ADD_FINANCE': {
                const fin = item.payload as FinanceRecord;
                const docData = buildFinanceDoc(fin, currentUser.uid);
                try {
                  await setDoc(doc(db, 'finances', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `finances/${docData.id}`);
                }
                break;
              }
              case 'DELETE_FINANCE': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'f');
                const docRef = doc(db, 'finances', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `finances/${safeId}`);
                }
                break;
              }
              case 'ADD_PHOTO': {
                const photo = item.payload as PhotoDocRecord;
                const docData = buildPhotoDoc(photo, currentUser.uid);
                try {
                  await setDoc(doc(db, 'photos', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `photos/${docData.id}`);
                }
                break;
              }
              case 'DELETE_PHOTO': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'p');
                const docRef = doc(db, 'photos', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `photos/${safeId}`);
                }
                break;
              }
              case 'TOGGLE_PHOTO_VERIFY': {
                const {id, verifiedByAdvisor} = item.payload as {
                  id: string;
                  verifiedByAdvisor: boolean;
                };
                const safeId = sanitizeId(id, 'p');
                const docRef = doc(db, 'photos', safeId);
                try {
                  await updateDoc(docRef, {
                    verifiedByAdvisor: Boolean(verifiedByAdvisor),
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  const msg = err instanceof Error ? err.message : String(err);
                  if (msg.includes('No document to update') || msg.includes('not-found')) {
                    const localPhoto = stateRef.current.photos.find((p) => p.id === id);
                    if (localPhoto) {
                      try {
                        await setDoc(docRef, buildPhotoDoc(localPhoto, currentUser.uid));
                      } catch (createErr) {
                        handleFirestoreError(createErr, OperationType.CREATE, `photos/${safeId}`);
                      }
                    }
                  } else {
                    handleFirestoreError(err, OperationType.UPDATE, `photos/${safeId}`);
                  }
                }
                break;
              }
              case 'LOG_WEEKLY_REPORT': {
                const report = item.payload as WeeklyReportLog;
                const docData = buildWeeklyReportDoc(report, currentUser.uid);
                try {
                  await setDoc(doc(db, 'weeklyReports', docData.id), docData);
                } catch (err) {
                  handleFirestoreError(err, OperationType.CREATE, `weeklyReports/${docData.id}`);
                }
                break;
              }
              case 'DELETE_WEEKLY_REPORT': {
                const {id} = item.payload as {id: string};
                const safeId = sanitizeId(id, 'wr');
                const docRef = doc(db, 'weeklyReports', safeId);
                try {
                  const existing = await getDoc(docRef);
                  if (existing.exists()) {
                    await deleteDoc(docRef);
                  }
                } catch (err) {
                  handleFirestoreError(err, OperationType.DELETE, `weeklyReports/${safeId}`);
                }
                break;
              }
              case 'UPDATE_REFLECTION': {
                const reflection = item.payload as CycleReflection;
                const cfgRef = doc(db, 'clubConfig', 'main');
                try {
                  await updateDoc(cfgRef, {
                    cycleReflection: reflection,
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  handleFirestoreError(err, OperationType.UPDATE, 'clubConfig/main');
                }
                break;
              }
              case 'UPDATE_NOTIF_SETTINGS': {
                const settings = sanitizeNotificationSettings(item.payload as NotificationSettings);
                const cfgRef = doc(db, 'clubConfig', 'main');
                try {
                  await updateDoc(cfgRef, {
                    notificationSettings: settings,
                    updatedAt: serverTimestamp(),
                  });
                } catch (err) {
                  handleFirestoreError(err, OperationType.UPDATE, 'clubConfig/main');
                }
                break;
              }
              default:
                break;
            }
          }

          await clearSyncQueue();
          setPendingCount(0);
          const restoredCount = await reconcileLocalWithFirestore(currentUser, activeRole);
          void syncViaServerApi(false, currentUser, activeRole);
          setLastSyncMessage(
            restoredCount > 0
              ? `${queue.length + restoredCount} data tersinkron & diamankan ke Cloud`
              : `${queue.length} data tersinkron ke Cloud`,
          );
          setTimeout(() => setLastSyncMessage(null), 4000);
        } else {
          const restoredCount = await reconcileLocalWithFirestore(currentUser, activeRole);
          void syncViaServerApi(false, currentUser, activeRole);
          if (restoredCount > 0) {
            setLastSyncMessage(`${restoredCount} data lokal dipulihkan ke Cloud`);
            setTimeout(() => setLastSyncMessage(null), 4000);
          } else if (interactive) {
            setLastSyncMessage('Data Cloud & lokal sudah mutakhir');
            setTimeout(() => setLastSyncMessage(null), 3000);
          }
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [ensureFirestoreSeeded, reconcileLocalWithFirestore, syncViaServerApi],
  );

  // Hydrate offline IndexedDB & localStorage backup immediately on startup, stripping legacy dummy records
  useEffect(() => {
    let active = true;
    (async () => {
      const cached = await readOfflineState();
      const queue = await readSyncQueue();
      if (!active) return;
      if (cached) {
        const sanitizedCached = stripDummyRecords(
          {
            ...cached,
            picketSchedule: INITIAL_GARDEN_STATE.picketSchedule,
          },
          readDeletedIds(),
        );
        stateRef.current = sanitizedCached;
        setState(sanitizedCached);
        await writeOfflineState(sanitizedCached);
      } else {
        await writeOfflineState(INITIAL_GARDEN_STATE);
      }
      setPendingCount(queue.length);
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as AuthStatus;
        setAuthStatus({...data, backendAvailable: true});
      } else {
        setAuthStatus((prev) => ({...prev, backendAvailable: false}));
      }
    } catch {
      setAuthStatus((prev) => ({...prev, backendAvailable: false}));
    } finally {
      setAuthStatusReady(true);
    }
  }, []);

  const fetchLocalAccounts = useCallback(async () => {
    if (userRoleRef.current !== 'admin') {
      setLocalAccountsList([]);
      return;
    }
    try {
      const token = await getActiveBearerToken();
      if (!token) return;
      const res = await fetch('/api/accounts', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {accounts?: LocalAccountSummary[]};
        if (Array.isArray(data.accounts)) {
          setLocalAccountsList(data.accounts);
        }
      }
    } catch {
      // offline or unavailable
    }
  }, [getActiveBearerToken]);

  const fetchAuditLogs = useCallback(async () => {
    const r = userRoleRef.current;
    if (!r || r === 'siswa') {
      setAuditLogs([]);
      return;
    }
    try {
      const token = await getActiveBearerToken();
      if (!token) return;
      const res = await fetch('/api/audit-logs', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {logs?: AuditLogEntry[]};
        if (Array.isArray(data.logs)) {
          setAuditLogs(data.logs);
        }
      }
    } catch {
      // offline
    }
  }, [getActiveBearerToken]);

  const fetchSupervisorNotes = useCallback(async () => {
    if (!userRoleRef.current) {
      setSupervisorNotes([]);
      return;
    }
    try {
      const token = await getActiveBearerToken();
      if (!token) return;
      const res = await fetch('/api/supervisor-notes', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {notes?: SupervisorNote[]};
        if (Array.isArray(data.notes)) {
          setSupervisorNotes(data.notes);
        }
      }
    } catch {
      // offline
    }
  }, [getActiveBearerToken]);

  const fetchStudentGroups = useCallback(async () => {
    const r = userRoleRef.current;
    if (!r || r === 'siswa') {
      setStudentGroupsList([]);
      return;
    }
    try {
      const token = await getActiveBearerToken();
      if (!token) return;
      const res = await fetch('/api/operational/student-groups', {
        headers: {Authorization: `Bearer ${token}`},
      });
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const data = (await res.json()) as {students?: StudentGroupDirectoryEntry[]};
        if (Array.isArray(data.students)) {
          setStudentGroupsList(data.students);
        }
      }
    } catch {
      // offline
    }
  }, [getActiveBearerToken]);

  useEffect(() => {
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  // Auth listener & RBAC Role Resolution (Google Auth)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      userRef.current = firebaseUser;
      setUser(firebaseUser);
      setFirebaseAuthReady(true);

      if (!firebaseUser || !firebaseUser.emailVerified) {
        if (!localUserRef.current) {
          userRoleRef.current = null;
          setUserRole(null);
          setRoleResolvedUid(null);
          setRoleLoading(false);
          setUserRolesList([]);
          setRoleInvitesList([]);
        }
        return;
      }

      // Google login supersedes any local session
      if (customTokenRef.current) {
        customTokenRef.current = null;
        localUserRef.current = null;
        setLocalUser(null);
      }

      setRoleLoading(true);
      setAuthError(null);
      try {
        const emailLower = (firebaseUser.email || '').trim().toLowerCase();
        const roleDocRef = doc(db, 'userRoles', firebaseUser.uid);
        let roleSnap;
        try {
          roleSnap = await getDoc(roleDocRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `userRoles/${firebaseUser.uid}`);
        }

        let resolved: UserRole = 'siswa';
        let resolvedGroup: GardenGroup | undefined;
        if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
          resolved = 'admin';
          if (!roleSnap.exists() || roleSnap.data().role !== 'admin') {
            try {
              if (roleSnap.exists()) {
                await updateDoc(roleDocRef, {
                  role: 'admin',
                  jabatan: 'Administrator Teknis Aplikasi',
                  assignedByUid: firebaseUser.uid,
                  updatedAt: serverTimestamp(),
                });
              } else {
                await setDoc(roleDocRef, {
                  uid: firebaseUser.uid,
                  displayName: (
                    firebaseUser.displayName ||
                    emailLower.split('@')[0] ||
                    'Admin'
                  ).slice(0, 120),
                  role: 'admin',
                  jabatan: 'Administrator Teknis Aplikasi',
                  assignedByUid: firebaseUser.uid,
                  isClubShared: true,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `userRoles/${firebaseUser.uid}`);
            }
          }
        } else if (roleSnap.exists() && isValidUserRole(roleSnap.data().role)) {
          resolved = roleSnap.data().role;
          if (resolved === 'siswa') {
            resolvedGroup = normalizeGardenGroup(roleSnap.data().groupId);
          }
        } else {
          let inviteData: Partial<RoleInviteRecord> | null = null;
          if (emailLower) {
            try {
              const inviteSnap = await getDoc(doc(db, 'roleInvites', emailLower));
              if (inviteSnap.exists()) {
                inviteData = inviteSnap.data() as Partial<RoleInviteRecord>;
              }
            } catch (err) {
              handleFirestoreError(err, OperationType.GET, `roleInvites/${emailLower}`);
            }
          }
          resolved =
            inviteData && isValidUserRole(inviteData.role) ? inviteData.role : 'siswa';
          if (resolved === 'siswa') {
            resolvedGroup = normalizeGardenGroup(inviteData?.groupId);
          }
          try {
            await setDoc(roleDocRef, {
              uid: firebaseUser.uid,
              displayName: (
                inviteData?.displayName ||
                firebaseUser.displayName ||
                emailLower.split('@')[0] ||
                'Anggota IRMA'
              ).slice(0, 120),
              role: resolved,
              ...(inviteData?.jabatan ? {jabatan: String(inviteData.jabatan).slice(0, 120)} : {}),
              ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
              assignedByUid: inviteData?.assignedByUid || firebaseUser.uid,
              isClubShared: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `userRoles/${firebaseUser.uid}`);
          }
        }

        if (userRef.current?.uid !== firebaseUser.uid) return;
        userRoleRef.current = resolved;
        activeGroupIdRef.current = resolvedGroup;
        setUserRole(resolved);
        setActiveGroupId(resolvedGroup);
        setRoleResolvedUid(firebaseUser.uid);

        // Keep server RBAC directory aligned with verified session
        try {
          const token = await firebaseUser.getIdToken();
          await fetch('/api/roles', {headers: {Authorization: `Bearer ${token}`}});
        } catch {
          // Offline or API optional when running purely static
        }
      } catch (err) {
        console.error('RBAC resolution error:', err);
        setAuthError(
          err instanceof Error
            ? 'Gagal memuat hak akses pengguna. Coba muat ulang atau login kembali.'
            : 'Gagal memuat hak akses pengguna.',
        );
      } finally {
        setRoleLoading(false);
      }
    });
    return () => unsub();
  }, []);

  // Load governance directories (accounts, audit log, supervisor notes, student groups) when authenticated
  useEffect(() => {
    if (!hydrated || authLoading || !userRole || !isOnline) {
      if (!userRole) {
        setLocalAccountsList([]);
        setAuditLogs([]);
        setSupervisorNotes([]);
        setStudentGroupsList([]);
      }
      return;
    }
    void fetchSupervisorNotes();
    if (userRole === 'admin') {
      void fetchLocalAccounts();
    } else {
      setLocalAccountsList([]);
    }
    if (userRole !== 'siswa') {
      void fetchAuditLogs();
      void fetchStudentGroups();
    } else {
      setAuditLogs([]);
      setStudentGroupsList([]);
    }
  }, [
    hydrated,
    authLoading,
    userRole,
    authMode,
    isOnline,
    fetchLocalAccounts,
    fetchAuditLogs,
    fetchSupervisorNotes,
    fetchStudentGroups,
  ]);

  // Public listener for QR plant encyclopedia (allowed without auth by rules)
  useEffect(() => {
    if (!hydrated || !isOnline || localUser) return;
    const plantsQuery = query(collection(db, 'plants'), where('isPublic', '==', true));
    const unsub = onSnapshot(
      plantsQuery,
      (snapshot) => {
        const deleted = readDeletedIds();
        const deletedPlantSet = new Set(deleted.plants ?? []);
        if (snapshot.empty && deletedPlantSet.size === 0) return;
        const plants = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              id: String(data.id || d.id),
              slug: String(data.slug || ''),
              name: String(data.name || ''),
              latinName: String(data.latinName || ''),
              variety: String(data.variety || 'Organik Kebun IRMA'),
              plotName: String(data.plotName || ''),
              imageUrl: String(data.imageUrl || '/src/assets/images/crop_selada_hijau_1796099022565.jpg'),
              plantedDate: String(data.plantedDate || ''),
              cycleNumber: Number(data.cycleNumber || 1),
              stage: data.stage,
              origin: String(data.origin || ''),
              cultivationProcess: Array.isArray(data.cultivationProcess) ? data.cultivationProcess : [],
              utilization: Array.isArray(data.utilization) ? data.utilization : [],
              harvestCycleDays: Number(data.harvestCycleDays || 35),
              germinationDays: String(data.germinationDays || ''),
              transplantDays: String(data.transplantDays || ''),
              nutritionNeeds: data.nutritionNeeds || INITIAL_GARDEN_STATE.plants[0].nutritionNeeds,
            } as PlantProfile;
          })
          .filter((p) => !deletedPlantSet.has(p.id));
        void updateLocalState((prev) => ({...prev, plants}));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'plants');
      },
    );
    return () => unsub();
  }, [hydrated, isOnline, localUser, updateLocalState]);

  // Admin-only listeners for userRoles and roleInvites
  useEffect(() => {
    if (
      !hydrated ||
      authLoading ||
      !user ||
      !user.emailVerified ||
      roleResolvedUid !== user.uid ||
      userRole !== 'admin' ||
      !isOnline
    ) {
      return;
    }

    const unsubUsers = onSnapshot(
      collection(db, 'userRoles'),
      (snap) => {
        const list: UserRoleRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              uid: String(data.uid || d.id),
              displayName: String(data.displayName || 'Pengguna'),
              role: isValidUserRole(data.role) ? data.role : 'siswa',
              ...(data.jabatan ? {jabatan: String(data.jabatan)} : {}),
              assignedByUid: String(data.assignedByUid || ''),
              createdAt: toIsoString(data.createdAt, ''),
              updatedAt: toIsoString(data.updatedAt, new Date().toISOString()),
            } as UserRoleRecord;
          })
          .sort((a, b) => a.displayName.localeCompare(b.displayName));
        setUserRolesList(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'userRoles'),
    );

    const unsubInvites = onSnapshot(
      collection(db, 'roleInvites'),
      (snap) => {
        const list: RoleInviteRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              email: String(data.email || d.id),
              displayName: String(data.displayName || d.id),
              role: isValidUserRole(data.role) ? data.role : 'siswa',
              ...(data.jabatan ? {jabatan: String(data.jabatan)} : {}),
              assignedByUid: String(data.assignedByUid || ''),
              createdAt: toIsoString(data.createdAt, ''),
              updatedAt: toIsoString(data.updatedAt, new Date().toISOString()),
            } as RoleInviteRecord;
          })
          .sort((a, b) => a.email.localeCompare(b.email));
        setRoleInvitesList(list);
      },
      (error) => handleFirestoreError(error, OperationType.LIST, 'roleInvites'),
    );

    return () => {
      unsubUsers();
      unsubInvites();
    };
  }, [hydrated, authLoading, user, roleResolvedUid, userRole, isOnline]);

  // Authenticated Firestore realtime sync + seed + queue flush (runs ONLY after role is resolved)
  useEffect(() => {
    if (
      !hydrated ||
      authLoading ||
      !user ||
      !user.emailVerified ||
      roleResolvedUid !== user.uid ||
      !userRole ||
      !isOnline
    ) {
      return;
    }

    let active = true;
    const unsubs: (() => void)[] = [];

    (async () => {
      await syncNow(false);
      if (!active) return;

      unsubs.push(
        onSnapshot(
          query(collection(db, 'journals'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty && seededUidRef.current !== user.uid) return;
            const deleted = readDeletedIds();
            const journals: DailyJournalEntry[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: String(data.id || d.id),
                  date: String(data.date || ''),
                  dayName: String(data.dayName || 'Senin'),
                  weekNumber: Number(data.weekNumber || 1),
                  stage: data.stage,
                  plantId: String(data.plantId || 'plant-selada'),
                  petugas: Array.isArray(data.petugas) ? data.petugas : [],
                  weather: data.weather || 'Cerah',
                  activities: data.activities || {
                    siramPagi: false,
                    siramSore: false,
                    gulma: false,
                    pupuk: false,
                    hama: false,
                  },
                  sample1Cm: Number(data.sample1Cm || 0),
                  sample2Cm: Number(data.sample2Cm || 0),
                  sample3Cm: Number(data.sample3Cm || 0),
                  leafCount: Number(data.leafCount || 0),
                  condition: String(data.condition || ''),
                  issueAndAction: String(data.issueAndAction || ''),
                  documented: Boolean(data.documented),
                  ...(data.photoId ? {photoId: String(data.photoId)} : {}),
                  supervisorInitials: String(data.supervisorInitials || ''),
                  ...(data.recorderName ? {recorderName: String(data.recorderName)} : {}),
                  ...(data.groupId ? {groupId: String(data.groupId)} : {}),
                  ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
                  createdAt: toIsoString(data.createdAt, new Date().toISOString()),
                } as DailyJournalEntry;
              })
              .filter((j) => {
                if (isDummyRecordId('journals', j.id) || deleted.journals.includes(j.id)) return false;
                if (userRole === 'siswa' && activeGroupIdRef.current) {
                  if (j.groupId) return j.groupId === activeGroupIdRef.current;
                  if (j.authorUid && j.authorUid !== user.uid) return false;
                }
                return true;
              })
              .sort((a, b) => a.date.localeCompare(b.date));
            void updateLocalState((prev) => ({...prev, journals}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'journals'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'careReminders'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty) return;
            const careReminders: CareTaskReminder[] = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: String(data.id || d.id),
                type: data.type,
                plantId: String(data.plantId || ''),
                plantName: String(data.plantName || ''),
                plotName: String(data.plotName || ''),
                dueTime: String(data.dueTime || '06:30'),
                dueDate: String(data.dueDate || ''),
                frequencyLabel: String(data.frequencyLabel || ''),
                completedToday: Boolean(data.completedToday),
                ...(data.lastCompletedAt ? {lastCompletedAt: String(data.lastCompletedAt)} : {}),
              } as CareTaskReminder;
            });
            void updateLocalState((prev) => ({...prev, careReminders}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'careReminders'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'harvests'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty && seededUidRef.current !== user.uid) return;
            const deleted = readDeletedIds();
            const harvests: HarvestRecord[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: String(data.id || d.id),
                  date: String(data.date || ''),
                  monthKey: String(data.monthKey || ''),
                  cycle: Number(data.cycle || 1),
                  plantId: String(data.plantId || ''),
                  plantName: String(data.plantName || ''),
                  quantityPlants: Number(data.quantityPlants || 0),
                  weightGrams: Number(data.weightGrams || 0),
                  quality: data.quality || 'Baik',
                  utilization: data.utilization || 'Dijual',
                  officer: String(data.officer || ''),
                  notes: String(data.notes || ''),
                  ...(data.groupId ? {groupId: String(data.groupId)} : {}),
                  ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
                } as HarvestRecord;
              })
              .filter((h) => {
                if (isDummyRecordId('harvests', h.id) || deleted.harvests.includes(h.id)) return false;
                if (userRole === 'siswa' && activeGroupIdRef.current) {
                  if (h.groupId) return h.groupId === activeGroupIdRef.current;
                  if (h.authorUid && h.authorUid !== user.uid) return false;
                }
                return true;
              })
              .sort((a, b) => b.date.localeCompare(a.date));
            void updateLocalState((prev) => ({...prev, harvests}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'harvests'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'finances'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty && seededUidRef.current !== user.uid) return;
            const deleted = readDeletedIds();
            const finances: FinanceRecord[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: String(data.id || d.id),
                  date: String(data.date || ''),
                  description: String(data.description || ''),
                  quantity: Number(data.quantity || 0),
                  unitPrice: Number(data.unitPrice || 0),
                  income: Number(data.income || 0),
                  expense: Number(data.expense || 0),
                  treasurerInitials: String(data.treasurerInitials || ''),
                } as FinanceRecord;
              })
              .filter((f) => !isDummyRecordId('finances', f.id) && !deleted.finances.includes(f.id))
              .sort((a, b) => a.date.localeCompare(b.date));
            void updateLocalState((prev) => ({...prev, finances}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'finances'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'photos'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty && seededUidRef.current !== user.uid) return;
            const deleted = readDeletedIds();
            const photos: PhotoDocRecord[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: String(data.id || d.id),
                  weekNumber: Number(data.weekNumber || 1),
                  date: String(data.date || ''),
                  stage: data.stage,
                  contentType: data.contentType || 'Foto',
                  officer: String(data.officer || ''),
                  caption: String(data.caption || ''),
                  imageUrl: String(data.imageUrl || ''),
                  instagramUrl: String(data.instagramUrl || ''),
                  verifiedByAdvisor: Boolean(data.verifiedByAdvisor),
                  ...(data.groupId ? {groupId: String(data.groupId)} : {}),
                  ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
                } as PhotoDocRecord;
              })
              .filter((p) => {
                if (isDummyRecordId('photos', p.id) || deleted.photos.includes(p.id)) return false;
                if (userRole === 'siswa' && activeGroupIdRef.current) {
                  if (p.groupId) return p.groupId === activeGroupIdRef.current;
                  if (p.authorUid && p.authorUid !== user.uid) return false;
                }
                return true;
              })
              .sort((a, b) => b.date.localeCompare(a.date));
            void updateLocalState((prev) => ({...prev, photos}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'photos'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'weeklyReports'), where('isClubShared', '==', true)),
          (snap) => {
            if (snap.empty && seededUidRef.current !== user.uid) return;
            const deleted = readDeletedIds();
            const weeklyReports: WeeklyReportLog[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: String(data.id || d.id),
                  weekNumber: Number(data.weekNumber || 1),
                  dateRange: String(data.dateRange || ''),
                  recorderName: String(data.recorderName || 'Tim Kebun IRMA'),
                  pancaWaluyaReflection: String(data.pancaWaluyaReflection || ''),
                  instagramLink: String(data.instagramLink || ''),
                  summaryText: String(data.summaryText || ''),
                  sentVia: String(data.sentVia || ''),
                  sentAt: String(data.sentAt || ''),
                  ...(data.groupId ? {groupId: String(data.groupId)} : {}),
                  ...(data.authorUid ? {authorUid: String(data.authorUid)} : {}),
                } as WeeklyReportLog;
              })
              .filter((w) => {
                if (isDummyRecordId('weeklyReports', w.id) || deleted.weeklyReports.includes(w.id)) {
                  return false;
                }
                if (userRole === 'siswa' && activeGroupIdRef.current) {
                  if (w.groupId) return w.groupId === activeGroupIdRef.current;
                  if (w.authorUid && w.authorUid !== user.uid) return false;
                }
                return true;
              })
              .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
            void updateLocalState((prev) => ({...prev, weeklyReports}));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'weeklyReports'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'clubConfig'), where('isClubShared', '==', true)),
          (snap) => {
            const mainDoc = snap.docs.find((d) => d.id === 'main') ?? snap.docs[0];
            if (!mainDoc) return;
            const data = mainDoc.data();
            void updateLocalState((prev) => ({
              ...prev,
              cycleReflection: (data.cycleReflection as CycleReflection) || prev.cycleReflection,
              notificationSettings:
                (data.notificationSettings as NotificationSettings) || prev.notificationSettings,
            }));
          },
          (error) => handleFirestoreError(error, OperationType.LIST, 'clubConfig'),
        ),
      );
    })();

    return () => {
      active = false;
      unsubs.forEach((u) => u());
    };
  }, [hydrated, authLoading, user, roleResolvedUid, userRole, isOnline, syncNow, updateLocalState]);

  const commitMutation = useCallback(
    async (
      action: SyncMutation['action'],
      payload: unknown,
      updater: (prev: GardenState) => GardenState,
    ) => {
      const currentRole = userRoleRef.current;
      if (!currentRole) {
        setAuthError('Silakan masuk akun terlebih dahulu.');
        return;
      }
      const check = canApplyServerMutation(currentRole, action, payload);
      if (!check.allowed) {
        setAuthError(check.reason || 'Anda tidak memiliki izin untuk aksi ini.');
        return;
      }

      await updateLocalState(updater);

      const mutation: SyncMutation = {
        id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        action,
        payload,
        createdAt: new Date().toISOString(),
      };
      await enqueueSyncMutation(mutation);
      const q = await readSyncQueue();
      setPendingCount(q.length);

      if (navigator.onLine) {
        await syncNow(false);
        if (currentRole !== 'siswa') {
          void fetchAuditLogs();
        }
      }
    },
    [fetchAuditLogs, syncNow, updateLocalState],
  );

  const addJournal = useCallback(
    async (entry: DailyJournalEntry) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canCreateJournal) return;
      const safeEntry: DailyJournalEntry = {
        ...entry,
        supervisorInitials: '',
        groupId: activeGroupIdRef.current || DEFAULT_STUDENT_GROUP,
        authorUid: localUserRef.current?.uid ?? userRef.current?.uid,
      };
      await commitMutation('ADD_JOURNAL', safeEntry, (prev) => ({
        ...prev,
        journals: [...prev.journals, safeEntry].sort((a, b) => a.date.localeCompare(b.date)),
      }));
    },
    [commitMutation],
  );

  const editJournal = useCallback(
    async (updated: DailyJournalEntry) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canEditOwnJournal) {
        setAuthError('Hanya Siswa yang dapat memperbaiki jurnal kelompoknya sebelum diverifikasi Pembina.');
        return;
      }
      const existing = stateRef.current.journals.find((j) => j.id === updated.id);
      if (!existing) return;
      if (existing.supervisorInitials && existing.supervisorInitials.trim().length > 0) {
        setAuthError('Jurnal ini sudah diparaf Pembina sehingga terkunci dan tidak dapat diubah.');
        return;
      }
      const safeUpdated: DailyJournalEntry = {
        ...existing,
        stage: updated.stage,
        weather: updated.weather,
        activities: updated.activities,
        sample1Cm: updated.sample1Cm,
        sample2Cm: updated.sample2Cm,
        sample3Cm: updated.sample3Cm,
        leafCount: updated.leafCount,
        condition: updated.condition,
        issueAndAction: updated.issueAndAction,
        documented: updated.documented,
        recorderName: updated.recorderName,
        supervisorInitials: '',
      };
      await commitMutation('UPDATE_JOURNAL', safeUpdated, (prev) => ({
        ...prev,
        journals: prev.journals.map((j) => (j.id === safeUpdated.id ? safeUpdated : j)),
      }));
    },
    [commitMutation],
  );

  const deleteJournal = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeleteJournalOrPhoto) return;
      markIdDeleted('journals', id);
      await commitMutation('DELETE_JOURNAL', {id}, (prev) => ({
        ...prev,
        journals: prev.journals.filter((j) => j.id !== id),
      }));
    },
    [commitMutation],
  );

  const toggleJournalParaf = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canParafJournal) return;
      const target = stateRef.current.journals.find((j) => j.id === id);
      if (!target) return;
      const nextInitials = target.supervisorInitials ? '' : 'DS';
      await commitMutation(
        'TOGGLE_JOURNAL_PARAF',
        {id, supervisorInitials: nextInitials},
        (prev) => ({
          ...prev,
          journals: prev.journals.map((j) =>
            j.id === id ? {...j, supervisorInitials: nextInitials} : j,
          ),
        }),
      );
    },
    [commitMutation],
  );

  const toggleReminder = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canToggleReminder) return;
      const target = stateRef.current.careReminders.find((r) => r.id === id);
      if (!target) return;
      const completedToday = !target.completedToday;
      const lastCompletedAt = completedToday ? new Date().toISOString() : target.lastCompletedAt;
      await commitMutation('TOGGLE_REMINDER', {id, completedToday, lastCompletedAt}, (prev) => ({
        ...prev,
        careReminders: prev.careReminders.map((r) =>
          r.id === id ? {...r, completedToday, lastCompletedAt} : r,
        ),
      }));
    },
    [commitMutation],
  );

  const completeRemindersByTypes = useCallback(
    async (types: CareTaskReminder['type'][]) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canToggleReminder || types.length === 0) return;
      const targets = stateRef.current.careReminders.filter(
        (r) => types.includes(r.type) && !r.completedToday,
      );
      if (targets.length === 0) return;
      const nowIso = new Date().toISOString();
      for (const target of targets) {
        await commitMutation(
          'TOGGLE_REMINDER',
          {id: target.id, completedToday: true, lastCompletedAt: nowIso},
          (prev) => ({
            ...prev,
            careReminders: prev.careReminders.map((r) =>
              r.id === target.id ? {...r, completedToday: true, lastCompletedAt: nowIso} : r,
            ),
          }),
        );
      }
    },
    [commitMutation],
  );

  const addHarvest = useCallback(
    async (harvest: HarvestRecord, autoIncomeRupiah?: number) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canCreateHarvest) return;
      const currentUid = localUserRef.current?.uid ?? userRef.current?.uid;
      const safeHarvest: HarvestRecord = {...harvest, authorUid: currentUid};
      await commitMutation('ADD_HARVEST', safeHarvest, (prev) => ({
        ...prev,
        harvests: [safeHarvest, ...prev.harvests],
      }));
      if (
        perms.canCreateFinance &&
        harvest.utilization === 'Dijual' &&
        autoIncomeRupiah &&
        autoIncomeRupiah > 0
      ) {
        const fin: FinanceRecord = {
          id: `f-${Date.now()}`,
          date: harvest.date,
          description: `Penjualan Panen ${harvest.plantName} (${harvest.weightGrams}g)`,
          quantity: harvest.quantityPlants,
          unitPrice: Math.round(autoIncomeRupiah / Math.max(1, harvest.quantityPlants)),
          income: autoIncomeRupiah,
          expense: 0,
          treasurerInitials: 'AUTO',
          authorUid: currentUid,
        };
        await commitMutation('ADD_FINANCE', fin, (prev) => ({
          ...prev,
          finances: [...prev.finances, fin],
        }));
      }
    },
    [commitMutation],
  );

  const deleteHarvest = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeleteHarvestOrFinance) return;
      markIdDeleted('harvests', id);
      await commitMutation('DELETE_HARVEST', {id}, (prev) => ({
        ...prev,
        harvests: prev.harvests.filter((h) => h.id !== id),
      }));
    },
    [commitMutation],
  );

  const addFinance = useCallback(
    async (fin: FinanceRecord) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canCreateFinance) return;
      const safeFin: FinanceRecord = {
        ...fin,
        authorUid: localUserRef.current?.uid ?? userRef.current?.uid,
      };
      await commitMutation('ADD_FINANCE', safeFin, (prev) => ({
        ...prev,
        finances: [...prev.finances, safeFin],
      }));
    },
    [commitMutation],
  );

  const deleteFinance = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeleteHarvestOrFinance) return;
      markIdDeleted('finances', id);
      await commitMutation('DELETE_FINANCE', {id}, (prev) => ({
        ...prev,
        finances: prev.finances.filter((f) => f.id !== id),
      }));
    },
    [commitMutation],
  );

  const addPhoto = useCallback(
    async (photo: PhotoDocRecord) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canCreateJournal) return;
      const safePhoto: PhotoDocRecord = {
        ...photo,
        verifiedByAdvisor: false,
        groupId: activeGroupIdRef.current || DEFAULT_STUDENT_GROUP,
        authorUid: localUserRef.current?.uid ?? userRef.current?.uid,
      };
      await commitMutation('ADD_PHOTO', safePhoto, (prev) => ({
        ...prev,
        photos: [safePhoto, ...prev.photos],
      }));
    },
    [commitMutation],
  );

  const deletePhoto = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeleteJournalOrPhoto) return;
      markIdDeleted('photos', id);
      await commitMutation('DELETE_PHOTO', {id}, (prev) => ({
        ...prev,
        photos: prev.photos.filter((p) => p.id !== id),
      }));
    },
    [commitMutation],
  );

  const togglePhotoVerified = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canVerifyPhoto) return;
      const target = stateRef.current.photos.find((p) => p.id === id);
      if (!target) return;
      const nextVerified = !target.verifiedByAdvisor;
      await commitMutation(
        'TOGGLE_PHOTO_VERIFY',
        {id, verifiedByAdvisor: nextVerified},
        (prev) => ({
          ...prev,
          photos: prev.photos.map((p) =>
            p.id === id ? {...p, verifiedByAdvisor: nextVerified} : p,
          ),
        }),
      );
    },
    [commitMutation],
  );

  const addPlant = useCallback(
    async (plant: PlantProfile) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canManagePlants) return;
      await commitMutation('ADD_PLANT', plant, (prev) => ({
        ...prev,
        plants: [...prev.plants, plant],
      }));
    },
    [commitMutation],
  );

  const deletePlant = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeletePlants) return;
      markIdDeleted('plants', id);
      await commitMutation('DELETE_PLANT', {id}, (prev) => ({
        ...prev,
        plants: prev.plants.filter((p) => p.id !== id),
      }));
    },
    [commitMutation],
  );

  const logWeeklyReport = useCallback(
    async (report: WeeklyReportLog) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canLogWeeklyReport) return;
      const safeReport: WeeklyReportLog = {
        ...report,
        ...(userRoleRef.current === 'siswa'
          ? {groupId: activeGroupIdRef.current || DEFAULT_STUDENT_GROUP}
          : {}),
        authorUid: localUserRef.current?.uid ?? userRef.current?.uid,
      };
      await commitMutation('LOG_WEEKLY_REPORT', safeReport, (prev) => ({
        ...prev,
        weeklyReports: [safeReport, ...prev.weeklyReports],
      }));
    },
    [commitMutation],
  );

  const deleteWeeklyReport = useCallback(
    async (id: string) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canDeleteWeeklyReport) return;
      markIdDeleted('weeklyReports', id);
      await commitMutation('DELETE_WEEKLY_REPORT', {id}, (prev) => ({
        ...prev,
        weeklyReports: prev.weeklyReports.filter((r) => r.id !== id),
      }));
    },
    [commitMutation],
  );

  const updateCycleReflection = useCallback(
    async (reflection: CycleReflection) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canEditReflection) return;
      await commitMutation('UPDATE_REFLECTION', reflection, (prev) => ({
        ...prev,
        cycleReflection: reflection,
      }));
    },
    [commitMutation],
  );

  const updateNotificationSettings = useCallback(
    async (settings: NotificationSettings) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canEditScheduleSettings) return;
      await commitMutation('UPDATE_NOTIF_SETTINGS', settings, (prev) => ({
        ...prev,
        notificationSettings: settings,
      }));
    },
    [commitMutation],
  );

  const setupInitialPasswords = useCallback(
    async (passwords: Record<UserRole, string>, membersPassword?: string) => {
      setAuthError(null);
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          passwords,
          ...(membersPassword && membersPassword.length > 0 ? {membersPassword} : {}),
        }),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error(
          'Server API login lokal (/api/*) tidak tersedia pada hosting statis. Gunakan tombol "Masuk dengan Akun Google".',
        );
      }
      const data = (await res.json()) as {error?: string; status?: AuthStatus};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengaktifkan password awal.');
      }
      if (data.status) {
        setAuthStatus({...data.status, backendAvailable: true});
      } else {
        await fetchAuthStatus();
      }
    },
    [fetchAuthStatus],
  );

  const loginWithPassword = useCallback(
    async (username: string, password: string) => {
      setAuthError(null);
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username, password}),
      });
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error(
          'Server API login lokal (/api/*) tidak aktif pada hosting statis. Gunakan tombol "Masuk dengan Akun Google".',
        );
      }
      const data = (await res.json()) as {token?: string; user?: LocalAuthUser; error?: string};
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || 'Username atau password tidak sesuai.');
      }
      if (userRef.current) {
        await signOutUser();
      }
      const nextGroup =
        data.user.role === 'siswa' ? normalizeGardenGroup(data.user.groupId) : undefined;
      customTokenRef.current = data.token;
      localUserRef.current = {...data.user, ...(nextGroup ? {groupId: nextGroup} : {})};
      userRoleRef.current = data.user.role;
      activeGroupIdRef.current = nextGroup;
      setLocalUser(localUserRef.current);
      setUserRole(data.user.role);
      setActiveGroupId(nextGroup);
      setRoleResolvedUid(data.user.uid);
      setRoleLoading(false);
      await syncViaServerApi(false, null, data.user.role);
      void fetchSupervisorNotes();
      if (data.user.role === 'admin') {
        await fetchLocalAccounts();
      }
      if (data.user.role !== 'siswa') {
        void fetchAuditLogs();
        void fetchStudentGroups();
      }
    },
    [
      fetchAuditLogs,
      fetchLocalAccounts,
      fetchStudentGroups,
      fetchSupervisorNotes,
      syncViaServerApi,
    ],
  );

  const upsertLocalAccount = useCallback(
    async (input: {
      username: string;
      displayName: string;
      role: UserRole;
      jabatan?: string;
      groupId?: string;
      password?: string;
    }) => {
      if (userRoleRef.current !== 'admin') {
        throw new Error('Hanya Admin (Pengelola) yang dapat mengelola akun.');
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi Admin tidak ditemukan.');
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(input),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {error?: string})
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan akun pengguna.');
      }
      await fetchLocalAccounts();
      await fetchAuthStatus();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchAuthStatus, fetchLocalAccounts, getActiveBearerToken],
  );

  const deleteLocalAccount = useCallback(
    async (username: string) => {
      if (userRoleRef.current !== 'admin') {
        throw new Error('Hanya Admin Sistem yang dapat menghapus akun.');
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi Admin tidak ditemukan.');
      const res = await fetch(`/api/accounts?username=${encodeURIComponent(username)}`, {
        method: 'DELETE',
        headers: {Authorization: `Bearer ${token}`},
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {error?: string})
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menghapus akun pengguna.');
      }
      await fetchLocalAccounts();
      await fetchAuthStatus();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchAuthStatus, fetchLocalAccounts, getActiveBearerToken],
  );

  const provisionAllMemberAccounts = useCallback(
    async (
      initialPassword: string,
      overwriteExisting = false,
    ): Promise<{createdCount: number; updatedCount: number; skippedCount: number}> => {
      if (userRoleRef.current !== 'admin') {
        throw new Error('Hanya Admin Sistem yang dapat mengaktivasi akun seluruh anggota piket.');
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi Admin tidak ditemukan.');
      const res = await fetch('/api/accounts/provision-members', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({initialPassword, overwriteExisting}),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {
            error?: string;
            createdCount?: number;
            updatedCount?: number;
            skippedCount?: number;
          })
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mengaktivasi akun seluruh anggota piket.');
      }
      await fetchLocalAccounts();
      await fetchStudentGroups();
      await fetchAuthStatus();
      void fetchAuditLogs();
      return {
        createdCount: data.createdCount ?? 0,
        updatedCount: data.updatedCount ?? 0,
        skippedCount: data.skippedCount ?? 0,
      };
    },
    [
      fetchAuditLogs,
      fetchAuthStatus,
      fetchLocalAccounts,
      fetchStudentGroups,
      getActiveBearerToken,
    ],
  );

  const addSupervisorNote = useCallback(
    async (input: {targetArea: string; content: string; noteType?: SupervisorNoteType}) => {
      const r = userRoleRef.current;
      if (r !== 'wakasek' && r !== 'kepsek') {
        throw new Error(
          'Hanya Wakasek (catatan monitoring) dan Kepala Sekolah (arahan evaluasi) yang dapat mengirim catatan ini.',
        );
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi tidak ditemukan.');
      const res = await fetch('/api/supervisor-notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          noteType: input.noteType ?? (r === 'wakasek' ? 'monitoring' : 'evaluasi'),
          targetArea: input.targetArea,
          content: input.content,
        }),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {notes?: SupervisorNote[]; error?: string})
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menyimpan catatan pengawasan.');
      }
      if (Array.isArray(data.notes)) {
        setSupervisorNotes(data.notes);
      } else {
        await fetchSupervisorNotes();
      }
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchSupervisorNotes, getActiveBearerToken],
  );

  const assignStudentGroup = useCallback(
    async (key: string, groupId: GardenGroup) => {
      if (userRoleRef.current !== 'pembina') {
        throw new Error(
          'Pemisahan kewenangan: Pengelolaan kelompok piket siswa hanya dapat dilakukan oleh Pembina.',
        );
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi Pembina tidak ditemukan.');
      const res = await fetch('/api/operational/student-groups', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({key, groupId}),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {error?: string})
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menetapkan kelompok piket siswa.');
      }
      if (userRef.current && userRef.current.emailVerified && key.length > 10) {
        try {
          await updateDoc(doc(db, 'userRoles', key), {
            groupId,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Only applies if key is a Firebase UID
        }
      }
      await fetchStudentGroups();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchStudentGroups, getActiveBearerToken],
  );

  const downloadAdminBackup = useCallback(async () => {
    if (userRoleRef.current !== 'admin') {
      throw new Error('Hanya Admin Sistem yang dapat mengekspor backup teknis.');
    }
    const token = await getActiveBearerToken();
    if (!token) throw new Error('Sesi Admin tidak ditemukan.');
    const res = await fetch('/api/admin/backup', {
      headers: {Authorization: `Bearer ${token}`},
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('application/json')
      ? ((await res.json()) as Record<string, unknown> & {error?: string})
      : {};
    if (!res.ok) {
      throw new Error(data.error || 'Gagal mengekspor cadangan sistem.');
    }
    void fetchAuditLogs();
    return data;
  }, [fetchAuditLogs, getActiveBearerToken]);

  const executeEmergencyRestore = useCallback(
    async (reason: string, backup: unknown) => {
      if (userRoleRef.current !== 'admin') {
        throw new Error('Hanya Admin Sistem yang dapat menjalankan pemulihan teknis darurat.');
      }
      const token = await getActiveBearerToken();
      if (!token) throw new Error('Sesi Admin tidak ditemukan.');
      const res = await fetch('/api/admin/restore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({reason, backup}),
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json')
        ? ((await res.json()) as {error?: string; state?: GardenState})
        : {};
      if (!res.ok) {
        throw new Error(data.error || 'Gagal menjalankan pemulihan teknis darurat.');
      }
      if (data.state && Array.isArray(data.state.plants)) {
        stateRef.current = data.state;
        setState(data.state);
        await writeOfflineState(data.state);
      }
      await fetchAuditLogs();
      await fetchSupervisorNotes();
    },
    [fetchAuditLogs, fetchSupervisorNotes, getActiveBearerToken],
  );

  const signIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user') && !msg.includes('cancelled-popup-request')) {
        setAuthError('Gagal masuk dengan akun Google. Pastikan pop-up diizinkan lalu coba lagi.');
      }
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    const activeCustomToken = customTokenRef.current;
    if (activeCustomToken) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {Authorization: `Bearer ${activeCustomToken}`},
        });
      } catch {
        // offline logout still clears local memory
      }
    }
    customTokenRef.current = null;
    localUserRef.current = null;
    userRoleRef.current = null;
    activeGroupIdRef.current = undefined;
    setLocalUser(null);
    setLocalAccountsList([]);
    setAuditLogs([]);
    setSupervisorNotes([]);
    setStudentGroupsList([]);
    setUserRole(null);
    setActiveGroupId(undefined);
    setRoleResolvedUid(null);
    if (userRef.current) {
      await signOutUser();
    }
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  const inviteUserRole = useCallback(
    async (input: {
      email: string;
      displayName: string;
      role: UserRole;
      jabatan?: string;
      groupId?: string;
    }) => {
      if (userRoleRef.current !== 'admin') return;
      const currentUser = userRef.current;
      const emailKey = input.email.trim().toLowerCase();
      if (!/^[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/.test(emailKey)) {
        throw new Error('Format alamat email Google tidak valid.');
      }
      const displayName = input.displayName.trim().slice(0, 120) || emailKey.split('@')[0];
      const jabatan = (input.jabatan || '').trim().slice(0, 120);
      const safeRole: UserRole =
        emailKey === BOOTSTRAP_ADMIN_EMAIL ? 'admin' : input.role;
      const safeGroup = safeRole === 'siswa' ? normalizeGardenGroup(input.groupId) : undefined;

      if (currentUser && currentUser.emailVerified) {
        const inviteRef = doc(db, 'roleInvites', emailKey);
        try {
          const existing = await getDoc(inviteRef);
          if (existing.exists()) {
            await updateDoc(inviteRef, {
              displayName,
              role: safeRole,
              ...(jabatan ? {jabatan} : {}),
              ...(safeGroup ? {groupId: safeGroup} : {}),
              assignedByUid: currentUser.uid,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(inviteRef, {
              email: emailKey,
              displayName,
              role: safeRole,
              ...(jabatan ? {jabatan} : {}),
              ...(safeGroup ? {groupId: safeGroup} : {}),
              assignedByUid: currentUser.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `roleInvites/${emailKey}`);
        }
      }

      try {
        const token = await getActiveBearerToken();
        if (!token) return;
        await fetch('/api/roles/invite', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            email: emailKey,
            displayName,
            role: safeRole,
            jabatan,
            ...(safeGroup ? {groupId: safeGroup} : {}),
          }),
        });
        void fetchAuditLogs();
      } catch {
        // Offline / Firestore primary
      }
    },
    [fetchAuditLogs, getActiveBearerToken],
  );

  const updateUserRole = useCallback(
    async (uid: string, role: UserRole, jabatan?: string, groupId?: string) => {
      if (userRoleRef.current !== 'admin') return;
      const currentUser = userRef.current;
      const selfUid = localUserRef.current?.uid ?? currentUser?.uid;
      if (uid === selfUid && role !== 'admin') {
        throw new Error('Admin tidak dapat menurunkan perannya sendiri.');
      }
      const safeGroup = role === 'siswa' ? normalizeGardenGroup(groupId) : undefined;

      if (currentUser && currentUser.emailVerified) {
        const roleRef = doc(db, 'userRoles', uid);
        try {
          await updateDoc(roleRef, {
            role,
            ...(jabatan !== undefined ? {jabatan: jabatan.trim().slice(0, 120)} : {}),
            ...(safeGroup ? {groupId: safeGroup} : {}),
            assignedByUid: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `userRoles/${uid}`);
        }
      }

      try {
        const token = await getActiveBearerToken();
        if (!token) return;
        await fetch('/api/roles/assign', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({uid, role, jabatan, ...(safeGroup ? {groupId: safeGroup} : {})}),
        });
        void fetchAuditLogs();
      } catch {
        // Offline / Firestore primary
      }
    },
    [fetchAuditLogs, getActiveBearerToken],
  );

  const removeRoleInvite = useCallback(
    async (email: string) => {
      if (userRoleRef.current !== 'admin') return;
      const currentUser = userRef.current;
      const emailKey = email.trim().toLowerCase();
      if (currentUser && currentUser.emailVerified) {
        try {
          await deleteDoc(doc(db, 'roleInvites', emailKey));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `roleInvites/${emailKey}`);
        }
      }
      try {
        const token = await getActiveBearerToken();
        if (!token) return;
        await fetch(`/api/roles/invite?email=${encodeURIComponent(emailKey)}`, {
          method: 'DELETE',
          headers: {Authorization: `Bearer ${token}`},
        });
        void fetchAuditLogs();
      } catch {
        // Offline / Firestore primary
      }
    },
    [fetchAuditLogs, getActiveBearerToken],
  );

  return {
    state,
    hydrated,
    user,
    localUser,
    authMode,
    isAuthenticated,
    activeUid,
    activeUsername,
    activeDisplayName,
    activeGroupId,
    authStatus,
    userRole,
    permissions,
    authLoading,
    roleLoading,
    authError,
    clearAuthError: () => setAuthError(null),
    userRolesList,
    roleInvitesList,
    localAccountsList,
    auditLogs,
    supervisorNotes,
    studentGroupsList,
    isCloudConnected: Boolean(
      (user?.emailVerified && roleResolvedUid === user.uid) ||
        (localUser && roleResolvedUid === localUser.uid),
    ),
    isOnline,
    pendingCount,
    isSyncing,
    lastSyncMessage,
    syncNow: () => syncNow(true),
    fetchAuditLogs,
    fetchSupervisorNotes,
    fetchStudentGroups,
    addSupervisorNote,
    assignStudentGroup,
    downloadAdminBackup,
    executeEmergencyRestore,
    setupInitialPasswords,
    loginWithPassword,
    upsertLocalAccount,
    deleteLocalAccount,
    provisionAllMemberAccounts,
    signIn,
    signOut,
    inviteUserRole,
    updateUserRole,
    removeRoleInvite,
    addJournal,
    editJournal,
    deleteJournal,
    toggleJournalParaf,
    toggleReminder,
    completeRemindersByTypes,
    addHarvest,
    deleteHarvest,
    addFinance,
    deleteFinance,
    addPhoto,
    deletePhoto,
    togglePhotoVerified,
    addPlant,
    deletePlant,
    logWeeklyReport,
    deleteWeeklyReport,
    updateCycleReflection,
    updateNotificationSettings,
  };
}
