import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {INITIAL_GARDEN_STATE} from '../data/seedData';
import type {
  AuditLogEntry,
  CareTaskReminder,
  CycleReflection,
  DailyJournalEntry,
  FinanceRecord,
  GardenState,
  HarvestRecord,
  NotificationSettings,
  PhotoDocRecord,
  PlantProfile,
  SupervisorNote,
  WeeklyReportLog,
} from '../types/garden';
import {db, handleFirestoreError, OperationType} from './firebase';
import type {BrowserAccountRecord} from './localAuthDb';
import {isValidGardenGroup, isValidUserRole, normalizeGardenGroup} from './rbac';
import type {DeletedRecordMap} from './stateMerge';

const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;
const DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

function toIsoString(val: unknown, fallback = new Date().toISOString()): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as {toDate: () => Date}).toDate === 'function') {
    return (val as {toDate: () => Date}).toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim().length > 0) {
    return val;
  }
  return fallback;
}

function sanitizeDocId(id: string): string {
  const clean = String(id || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return DOC_ID_REGEX.test(clean) ? clean : `doc-${Date.now()}`;
}

function sanitizeSlug(slug: string, fallbackId: string): string {
  const clean = String(slug || fallbackId || 'tanaman')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 128);
  return clean.length > 0 ? clean : 'tanaman';
}

function resolveKnownAuthorUid(preferredUid?: string): string {
  const raw = String(preferredUid || '').trim();
  if (/^local-[a-z0-9._-]+$/.test(raw)) {
    return raw.slice(0, 128);
  }
  return 'local-admin';
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : '';
  const chosen = s.length > 0 ? s : fallback;
  return chosen.slice(0, maxLen);
}

export async function fetchFirestoreAuthSnapshot(): Promise<{
  accounts: Record<string, BrowserAccountRecord>;
  studentGroups: Record<string, string>;
}> {
  const accountsPath = 'authAccounts';
  const accounts: Record<string, BrowserAccountRecord> = {};
  const studentGroups: Record<string, string> = {};

  try {
    const q = query(
      collection(db, accountsPath),
      where('isClubShared', '==', true),
      limit(100),
    );
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data() as Record<string, unknown>;
      const uname = String(data.username || d.id).trim().toLowerCase();
      const passwordHash = String(data.passwordHash || '').trim();
      if (!USERNAME_REGEX.test(uname) || !isValidUserRole(data.role) || !passwordHash) {
        continue;
      }
      const group = data.role === 'siswa' ? normalizeGardenGroup(data.groupId as string | undefined) : undefined;
      accounts[uname] = {
        uid: String(data.uid || `local-${uname}`),
        username: uname,
        displayName: clampString(data.displayName, 120, uname),
        role: data.role,
        ...(typeof data.jabatan === 'string' && data.jabatan.trim()
          ? {jabatan: data.jabatan.trim().slice(0, 120)}
          : {}),
        ...(group ? {groupId: group} : {}),
        passwordHash,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
      if (group) {
        studentGroups[uname] = group;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, accountsPath);
  }

  if (Object.keys(accounts).length > 0 && accounts.admin) {
    const configPath = 'clubConfig/student-groups';
    try {
      const groupDoc = await getDoc(doc(db, 'clubConfig', 'student-groups'));
      if (groupDoc.exists()) {
        const rawGroups = groupDoc.data()?.studentGroups as Record<string, unknown> | undefined;
        if (rawGroups && typeof rawGroups === 'object') {
          for (const [k, v] of Object.entries(rawGroups)) {
            if (isValidGardenGroup(v)) {
              studentGroups[k.trim().toLowerCase()] = v;
            }
          }
        }
      }
    } catch (error) {
      // Non-fatal if student-groups doc doesn't exist yet
      console.warn('clubConfig/student-groups read warning:', error instanceof Error ? error.message : error);
      void configPath;
    }
  }

  return {accounts, studentGroups};
}

export async function pushAuthAccountsToFirestore(
  accounts: Record<string, BrowserAccountRecord>,
  studentGroups: Record<string, string>,
): Promise<void> {
  const entries = Object.values(accounts).filter(
    (acc) => acc && USERNAME_REGEX.test(acc.username) && isValidUserRole(acc.role) && acc.passwordHash,
  );
  if (entries.length === 0 || !accounts.admin) {
    return;
  }

  const existingUsernames = new Set<string>();
  try {
    const snap = await getDocs(
      query(collection(db, 'authAccounts'), where('isClubShared', '==', true), limit(100)),
    );
    for (const d of snap.docs) {
      existingUsernames.add(d.id);
    }
  } catch {
    // proceed with per-doc checks or batch set
  }

  // Sort so 'admin' is added first in batch operations
  entries.sort((a, b) => (a.username === 'admin' ? -1 : b.username === 'admin' ? 1 : a.username.localeCompare(b.username)));

  const batch = writeBatch(db);
  for (const acc of entries) {
    const ref = doc(db, 'authAccounts', acc.username);
    const resolvedGroup =
      acc.role === 'siswa'
        ? normalizeGardenGroup(studentGroups[acc.username] || acc.groupId)
        : undefined;
    const safeJabatan = acc.jabatan ? acc.jabatan.slice(0, 120) : '';

    if (existingUsernames.has(acc.username)) {
      batch.update(ref, {
        displayName: clampString(acc.displayName, 120, acc.username),
        role: acc.role,
        jabatan: safeJabatan,
        groupId: acc.role === 'siswa' ? resolvedGroup : deleteField(),
        passwordHash: acc.passwordHash.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        uid: resolveKnownAuthorUid(acc.uid || `local-${acc.username}`),
        username: acc.username,
        displayName: clampString(acc.displayName, 120, acc.username),
        role: acc.role,
        jabatan: safeJabatan,
        ...(acc.role === 'siswa' && resolvedGroup ? {groupId: resolvedGroup} : {}),
        passwordHash: acc.passwordHash.slice(0, 300),
        isClubShared: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const cleanGroups: Record<string, string> = {};
  for (const [k, v] of Object.entries(studentGroups)) {
    if (isValidGardenGroup(v)) {
      cleanGroups[k.trim().toLowerCase()] = v;
    }
  }
  const groupsRef = doc(db, 'clubConfig', 'student-groups');
  let groupsExists = false;
  try {
    const gSnap = await getDoc(groupsRef);
    groupsExists = gSnap.exists();
  } catch {
    groupsExists = false;
  }

  if (groupsExists) {
    batch.update(groupsRef, {
      studentGroups: cleanGroups,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(groupsRef, {
      id: 'student-groups',
      studentGroups: cleanGroups,
      isClubShared: true,
      authorUid: 'local-admin',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'authAccounts');
  }
}

export async function upsertFirestoreAccount(
  acc: BrowserAccountRecord,
): Promise<void> {
  const uname = acc.username.trim().toLowerCase();
  if (!USERNAME_REGEX.test(uname)) return;
  const ref = doc(db, 'authAccounts', uname);
  try {
    const snap = await getDoc(ref);
    const safeJabatan = acc.jabatan ? acc.jabatan.slice(0, 120) : '';
    const resolvedGroup = acc.role === 'siswa' ? normalizeGardenGroup(acc.groupId) : undefined;
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: clampString(acc.displayName, 120, uname),
        role: acc.role,
        jabatan: safeJabatan,
        groupId: acc.role === 'siswa' ? resolvedGroup : deleteField(),
        passwordHash: acc.passwordHash.slice(0, 300),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: resolveKnownAuthorUid(acc.uid || `local-${uname}`),
        username: uname,
        displayName: clampString(acc.displayName, 120, uname),
        role: acc.role,
        jabatan: safeJabatan,
        ...(acc.role === 'siswa' && resolvedGroup ? {groupId: resolvedGroup} : {}),
        passwordHash: acc.passwordHash.slice(0, 300),
        isClubShared: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `authAccounts/${uname}`);
  }
}

export async function deleteFirestoreAccount(username: string): Promise<void> {
  const uname = username.trim().toLowerCase();
  if (!USERNAME_REGEX.test(uname) || uname === 'admin') return;
  try {
    await deleteDoc(doc(db, 'authAccounts', uname));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `authAccounts/${uname}`);
  }
}

export async function syncStudentGroupsToFirestore(
  studentGroups: Record<string, string>,
  actorUid?: string,
): Promise<void> {
  const cleanGroups: Record<string, string> = {};
  for (const [k, v] of Object.entries(studentGroups)) {
    if (isValidGardenGroup(v)) {
      cleanGroups[k.trim().toLowerCase()] = v;
    }
  }
  const ref = doc(db, 'clubConfig', 'student-groups');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        studentGroups: cleanGroups,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: 'student-groups',
        studentGroups: cleanGroups,
        isClubShared: true,
        authorUid: resolveKnownAuthorUid(actorUid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clubConfig/student-groups', actorUid);
  }
}

export async function fetchFirestorePlants(): Promise<PlantProfile[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'plants'), where('isPublic', '==', true), limit(100)),
    );
    return snap.docs.map((d) => {
      const x = d.data() as Record<string, unknown>;
      return {
        id: String(x.id || d.id),
        slug: String(x.slug || d.id),
        name: String(x.name || ''),
        latinName: String(x.latinName || ''),
        variety: String(x.variety || ''),
        plotName: String(x.plotName || ''),
        imageUrl: String(x.imageUrl || ''),
        plantedDate: String(x.plantedDate || ''),
        cycleNumber: Number(x.cycleNumber || 1),
        stage: (x.stage as PlantProfile['stage']) || 'Pemeliharaan',
        origin: String(x.origin || ''),
        cultivationProcess: Array.isArray(x.cultivationProcess)
          ? (x.cultivationProcess as PlantProfile['cultivationProcess'])
          : [],
        utilization: Array.isArray(x.utilization) ? (x.utilization as string[]) : [],
        harvestCycleDays: Number(x.harvestCycleDays || 30),
        germinationDays: String(x.germinationDays || ''),
        transplantDays: String(x.transplantDays || ''),
        nutritionNeeds:
          x.nutritionNeeds && typeof x.nutritionNeeds === 'object'
            ? (x.nutritionNeeds as PlantProfile['nutritionNeeds'])
            : {
                phRange: '6.0 - 7.0',
                fertilizer: 'Kompos organik',
                wateringFrequency: '2x sehari',
                sunlight: 'Penuh',
                spacing: '20 cm x 20 cm',
                specialNotes: '',
              },
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'plants');
  }
}

export async function fetchFirestoreSupervisorNotes(): Promise<SupervisorNote[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'supervisorNotes'), where('isClubShared', '==', true), limit(100)),
    );
    return snap.docs
      .map((d) => {
        const x = d.data() as Record<string, unknown>;
        return {
          id: String(x.id || d.id),
          noteType: (x.noteType as SupervisorNote['noteType']) || 'monitoring',
          authorUid: String(x.authorUid || ''),
          authorName: String(x.authorName || ''),
          authorRole: (x.authorRole as SupervisorNote['authorRole']) || 'wakasek',
          targetArea: String(x.targetArea || ''),
          content: String(x.content || ''),
          createdAt: toIsoString(x.createdAt),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'supervisorNotes');
  }
}

export async function fetchFirestoreAuditLogs(): Promise<AuditLogEntry[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'auditLogs'), where('isClubShared', '==', true), limit(200)),
    );
    return snap.docs
      .map((d) => {
        const x = d.data() as Record<string, unknown>;
        const actorUid = String(x.actorUid || '');
        const actorUsername = actorUid.startsWith('local-') ? actorUid.slice(6) : undefined;
        return {
          id: String(x.id || d.id),
          timestamp: toIsoString(x.createdAt),
          actorUid,
          ...(actorUsername ? {actorUsername} : {}),
          actorName: String(x.actorName || ''),
          actorRole: x.actorRole as AuditLogEntry['actorRole'],
          action: String(x.action || ''),
          category: x.category as AuditLogEntry['category'],
          target: String(x.target || ''),
          summary: String(x.summary || ''),
          ...(x.emergency ? {emergency: true} : {}),
        };
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'auditLogs');
  }
}

export async function pullGardenStateFromFirestore(): Promise<{
  state: GardenState;
  supervisorNotes: SupervisorNote[];
  auditLogs: AuditLogEntry[];
  hasRemoteData: boolean;
}> {
  let hasRemoteData = false;
  const [
    plantsSnap,
    journalsSnap,
    remindersSnap,
    harvestsSnap,
    financesSnap,
    photosSnap,
    reportsSnap,
    mainConfigSnap,
    notesSnap,
    auditSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'plants'), where('isPublic', '==', true), limit(100))),
    getDocs(query(collection(db, 'journals'), where('isClubShared', '==', true), limit(250))),
    getDocs(query(collection(db, 'careReminders'), where('isClubShared', '==', true), limit(100))),
    getDocs(query(collection(db, 'harvests'), where('isClubShared', '==', true), limit(250))),
    getDocs(query(collection(db, 'finances'), where('isClubShared', '==', true), limit(250))),
    getDocs(query(collection(db, 'photos'), where('isClubShared', '==', true), limit(150))),
    getDocs(query(collection(db, 'weeklyReports'), where('isClubShared', '==', true), limit(150))),
    getDoc(doc(db, 'clubConfig', 'main')),
    getDocs(query(collection(db, 'supervisorNotes'), where('isClubShared', '==', true), limit(100))),
    getDocs(query(collection(db, 'auditLogs'), where('isClubShared', '==', true), limit(200))),
  ]);

  let maxUpdatedAt = '';
  const bumpUpdated = (iso: string) => {
    if (iso > maxUpdatedAt) maxUpdatedAt = iso;
  };

  const plants: PlantProfile[] = plantsSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      slug: String(x.slug || d.id),
      name: String(x.name || ''),
      latinName: String(x.latinName || ''),
      variety: String(x.variety || ''),
      plotName: String(x.plotName || ''),
      imageUrl: String(x.imageUrl || ''),
      plantedDate: String(x.plantedDate || ''),
      cycleNumber: Number(x.cycleNumber || 1),
      stage: (x.stage as PlantProfile['stage']) || 'Pemeliharaan',
      origin: String(x.origin || ''),
      cultivationProcess: Array.isArray(x.cultivationProcess)
        ? (x.cultivationProcess as PlantProfile['cultivationProcess'])
        : [],
      utilization: Array.isArray(x.utilization) ? (x.utilization as string[]) : [],
      harvestCycleDays: Number(x.harvestCycleDays || 30),
      germinationDays: String(x.germinationDays || ''),
      transplantDays: String(x.transplantDays || ''),
      nutritionNeeds:
        x.nutritionNeeds && typeof x.nutritionNeeds === 'object'
          ? (x.nutritionNeeds as PlantProfile['nutritionNeeds'])
          : {
              phRange: '6.0 - 7.0',
              fertilizer: 'Kompos organik',
              wateringFrequency: '2x sehari',
              sunlight: 'Penuh',
              spacing: '20 cm x 20 cm',
              specialNotes: '',
            },
    };
  });

  const journals: DailyJournalEntry[] = journalsSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      date: String(x.date || ''),
      dayName: String(x.dayName || ''),
      weekNumber: Number(x.weekNumber || 1),
      stage: (x.stage as DailyJournalEntry['stage']) || 'Pemeliharaan',
      plantId: String(x.plantId || ''),
      petugas: Array.isArray(x.petugas) ? (x.petugas as string[]) : [],
      weather: (x.weather as DailyJournalEntry['weather']) || 'Cerah',
      activities:
        x.activities && typeof x.activities === 'object'
          ? (x.activities as DailyJournalEntry['activities'])
          : {siramPagi: false, siramSore: false, gulma: false, pupuk: false, hama: false},
      sample1Cm: Number(x.sample1Cm || 0),
      sample2Cm: Number(x.sample2Cm || 0),
      sample3Cm: Number(x.sample3Cm || 0),
      leafCount: Number(x.leafCount || 0),
      condition: String(x.condition || 'Baik'),
      issueAndAction: String(x.issueAndAction || ''),
      documented: Boolean(x.documented),
      ...(typeof x.photoId === 'string' && x.photoId ? {photoId: x.photoId} : {}),
      supervisorInitials: String(x.supervisorInitials || ''),
      ...(typeof x.recorderName === 'string' ? {recorderName: x.recorderName} : {}),
      ...(typeof x.groupId === 'string' ? {groupId: x.groupId} : {}),
      ...(typeof x.authorUid === 'string' ? {authorUid: x.authorUid} : {}),
      createdAt: toIsoString(x.createdAt),
    };
  });

  const careReminders: CareTaskReminder[] = remindersSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      type: x.type as CareTaskReminder['type'],
      plantId: String(x.plantId || ''),
      plantName: String(x.plantName || ''),
      plotName: String(x.plotName || ''),
      dueTime: String(x.dueTime || '06:30'),
      dueDate: String(x.dueDate || ''),
      frequencyLabel: String(x.frequencyLabel || ''),
      completedToday: Boolean(x.completedToday),
      ...(typeof x.lastCompletedAt === 'string' && x.lastCompletedAt
        ? {lastCompletedAt: x.lastCompletedAt}
        : {}),
    };
  });

  const harvests: HarvestRecord[] = harvestsSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      date: String(x.date || ''),
      monthKey: String(x.monthKey || ''),
      cycle: Number(x.cycle || 1),
      plantId: String(x.plantId || ''),
      plantName: String(x.plantName || ''),
      quantityPlants: Number(x.quantityPlants || 0),
      weightGrams: Number(x.weightGrams || 0),
      quality: (x.quality as HarvestRecord['quality']) || 'Baik',
      utilization: (x.utilization as HarvestRecord['utilization']) || 'Dijual',
      officer: String(x.officer || ''),
      notes: String(x.notes || ''),
      ...(typeof x.groupId === 'string' ? {groupId: x.groupId} : {}),
      ...(typeof x.authorUid === 'string' ? {authorUid: x.authorUid} : {}),
    };
  });

  const finances: FinanceRecord[] = financesSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      date: String(x.date || ''),
      description: String(x.description || ''),
      quantity: Number(x.quantity || 0),
      unitPrice: Number(x.unitPrice || 0),
      income: Number(x.income || 0),
      expense: Number(x.expense || 0),
      treasurerInitials: String(x.treasurerInitials || ''),
      ...(typeof x.authorUid === 'string' ? {authorUid: x.authorUid} : {}),
    };
  });

  const photos: PhotoDocRecord[] = photosSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      weekNumber: Number(x.weekNumber || 1),
      date: String(x.date || ''),
      stage: (x.stage as PhotoDocRecord['stage']) || 'Pemeliharaan',
      contentType: (x.contentType as PhotoDocRecord['contentType']) || 'Foto',
      officer: String(x.officer || ''),
      caption: String(x.caption || ''),
      imageUrl: String(x.imageUrl || ''),
      instagramUrl: String(x.instagramUrl || ''),
      verifiedByAdvisor: Boolean(x.verifiedByAdvisor),
      ...(typeof x.groupId === 'string' ? {groupId: x.groupId} : {}),
      ...(typeof x.authorUid === 'string' ? {authorUid: x.authorUid} : {}),
    };
  });

  const weeklyReports: WeeklyReportLog[] = reportsSnap.docs.map((d) => {
    hasRemoteData = true;
    const x = d.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(x.updatedAt, ''));
    return {
      id: String(x.id || d.id),
      weekNumber: Number(x.weekNumber || 1),
      dateRange: String(x.dateRange || ''),
      ...(typeof x.recorderName === 'string' ? {recorderName: x.recorderName} : {}),
      pancaWaluyaReflection: String(x.pancaWaluyaReflection || ''),
      instagramLink: String(x.instagramLink || ''),
      summaryText: String(x.summaryText || ''),
      sentVia: String(x.sentVia || ''),
      sentAt: String(x.sentAt || ''),
      ...(typeof x.groupId === 'string' ? {groupId: x.groupId} : {}),
      ...(typeof x.authorUid === 'string' ? {authorUid: x.authorUid} : {}),
    };
  });

  let cycleReflection: CycleReflection = INITIAL_GARDEN_STATE.cycleReflection;
  let notificationSettings: NotificationSettings = INITIAL_GARDEN_STATE.notificationSettings;
  if (mainConfigSnap.exists()) {
    hasRemoteData = true;
    const cfgData = mainConfigSnap.data() as Record<string, unknown>;
    bumpUpdated(toIsoString(cfgData.updatedAt, ''));
    if (cfgData.cycleReflection && typeof cfgData.cycleReflection === 'object') {
      cycleReflection = {
        ...INITIAL_GARDEN_STATE.cycleReflection,
        ...(cfgData.cycleReflection as Partial<CycleReflection>),
      };
    }
    if (cfgData.notificationSettings && typeof cfgData.notificationSettings === 'object') {
      notificationSettings = {
        ...INITIAL_GARDEN_STATE.notificationSettings,
        ...(cfgData.notificationSettings as Partial<NotificationSettings>),
      };
    }
  }

  const supervisorNotes: SupervisorNote[] = notesSnap.docs
    .map((d) => {
      const x = d.data() as Record<string, unknown>;
      return {
        id: String(x.id || d.id),
        noteType: (x.noteType as SupervisorNote['noteType']) || 'monitoring',
        authorUid: String(x.authorUid || ''),
        authorName: String(x.authorName || ''),
        authorRole: (x.authorRole as SupervisorNote['authorRole']) || 'wakasek',
        targetArea: String(x.targetArea || ''),
        content: String(x.content || ''),
        createdAt: toIsoString(x.createdAt),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const auditLogs: AuditLogEntry[] = auditSnap.docs
    .map((d) => {
      const x = d.data() as Record<string, unknown>;
      const actorUid = String(x.actorUid || '');
      const actorUsername = actorUid.startsWith('local-') ? actorUid.slice(6) : undefined;
      return {
        id: String(x.id || d.id),
        timestamp: toIsoString(x.createdAt),
        actorUid,
        ...(actorUsername ? {actorUsername} : {}),
        actorName: String(x.actorName || ''),
        actorRole: x.actorRole as AuditLogEntry['actorRole'],
        action: String(x.action || ''),
        category: x.category as AuditLogEntry['category'],
        target: String(x.target || ''),
        summary: String(x.summary || ''),
        ...(x.emergency ? {emergency: true} : {}),
      };
    })
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const state: GardenState = {
    ...INITIAL_GARDEN_STATE,
    plants: plants.length > 0 ? plants : INITIAL_GARDEN_STATE.plants,
    journals,
    careReminders: careReminders.length > 0 ? careReminders : INITIAL_GARDEN_STATE.careReminders,
    harvests,
    finances,
    photos,
    weeklyReports,
    cycleReflection,
    notificationSettings,
    updatedAt: maxUpdatedAt || INITIAL_GARDEN_STATE.updatedAt,
  };

  return {state, supervisorNotes, auditLogs, hasRemoteData};
}

export type GardenFirestoreScope =
  | 'plants'
  | 'journals'
  | 'careReminders'
  | 'harvests'
  | 'finances'
  | 'photos'
  | 'weeklyReports'
  | 'config';

export async function pushGardenStateToFirestore(
  state: GardenState,
  actorUid: string,
  deleted?: DeletedRecordMap,
  scopes?: GardenFirestoreScope[],
): Promise<void> {
  const safeActor = resolveKnownAuthorUid(actorUid);
  const scopeSet = scopes && scopes.length > 0 ? new Set<GardenFirestoreScope>(scopes) : null;
  const shouldSync = (s: GardenFirestoreScope) => !scopeSet || scopeSet.has(s);

  const emptyDocs: Array<{id: string}> = [];
  const [
    plantsSnapDocs,
    journalsSnapDocs,
    remindersSnapDocs,
    harvestsSnapDocs,
    financesSnapDocs,
    photosSnapDocs,
    reportsSnapDocs,
    mainConfigExists,
  ] = await Promise.all([
    shouldSync('plants')
      ? getDocs(query(collection(db, 'plants'), where('isPublic', '==', true), limit(100))).then(
          (s) => s.docs,
        )
      : Promise.resolve(emptyDocs),
    shouldSync('journals')
      ? getDocs(
          query(collection(db, 'journals'), where('isClubShared', '==', true), limit(250)),
        ).then((s) => s.docs)
      : Promise.resolve(emptyDocs),
    shouldSync('careReminders')
      ? getDocs(
          query(collection(db, 'careReminders'), where('isClubShared', '==', true), limit(100)),
        ).then((s) => s.docs)
      : Promise.resolve(emptyDocs),
    shouldSync('harvests')
      ? getDocs(
          query(collection(db, 'harvests'), where('isClubShared', '==', true), limit(250)),
        ).then((s) => s.docs)
      : Promise.resolve(emptyDocs),
    shouldSync('finances')
      ? getDocs(
          query(collection(db, 'finances'), where('isClubShared', '==', true), limit(250)),
        ).then((s) => s.docs)
      : Promise.resolve(emptyDocs),
    shouldSync('photos')
      ? getDocs(query(collection(db, 'photos'), where('isClubShared', '==', true), limit(150))).then(
          (s) => s.docs,
        )
      : Promise.resolve(emptyDocs),
    shouldSync('weeklyReports')
      ? getDocs(
          query(collection(db, 'weeklyReports'), where('isClubShared', '==', true), limit(150)),
        ).then((s) => s.docs)
      : Promise.resolve(emptyDocs),
    shouldSync('config')
      ? getDoc(doc(db, 'clubConfig', 'main')).then((s) => s.exists())
      : Promise.resolve(false),
  ]);

  const existingPlants = new Set(plantsSnapDocs.map((d) => d.id));
  const existingJournals = new Set(journalsSnapDocs.map((d) => d.id));
  const existingReminders = new Set(remindersSnapDocs.map((d) => d.id));
  const existingHarvests = new Set(harvestsSnapDocs.map((d) => d.id));
  const existingFinances = new Set(financesSnapDocs.map((d) => d.id));
  const existingPhotos = new Set(photosSnapDocs.map((d) => d.id));
  const existingReports = new Set(reportsSnapDocs.map((d) => d.id));

  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  if (shouldSync('plants')) {
    for (const p of state.plants) {
    const id = sanitizeDocId(p.id);
    const ref = doc(db, 'plants', id);
    const safeImageUrl = clampString(p.imageUrl, 195_000, '');
    const commonFields = {
      name: clampString(p.name, 100, 'Tanaman'),
      latinName: clampString(p.latinName, 120, 'Plantae'),
      variety: clampString(p.variety, 120, ''),
      plotName: clampString(p.plotName, 80, 'Bedengan'),
      ...(safeImageUrl ? {imageUrl: safeImageUrl} : {}),
      stage: p.stage,
      origin: clampString(p.origin, 1500, ''),
      cultivationProcess: (p.cultivationProcess || []).slice(0, 20),
      utilization: (p.utilization || []).slice(0, 20).map((u) => String(u)),
      harvestCycleDays: Math.max(1, Math.min(365, Math.round(Number(p.harvestCycleDays || 30)))),
      germinationDays: clampString(p.germinationDays, 60, ''),
      transplantDays: clampString(p.transplantDays, 60, ''),
      nutritionNeeds: p.nutritionNeeds || {},
      updatedAt: serverTimestamp(),
    };
    if (existingPlants.has(id)) {
      ops.push((b) => b.update(ref, commonFields));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          slug: sanitizeSlug(p.slug, id),
          plantedDate: clampString(p.plantedDate, 20, ''),
          cycleNumber: Math.max(1, Math.min(100, Math.round(Number(p.cycleNumber || 1)))),
          isPublic: true,
          authorUid: safeActor,
          createdAt: serverTimestamp(),
          ...commonFields,
        }),
      );
    }
  }
  }

  if (shouldSync('journals')) {
  for (const j of state.journals) {
    const id = sanitizeDocId(j.id);
    const ref = doc(db, 'journals', id);
    const validPhotoId = j.photoId && DOC_ID_REGEX.test(j.photoId) ? j.photoId : undefined;
    const updatable = {
      stage: j.stage,
      weather: j.weather,
      activities: j.activities,
      sample1Cm: Math.max(0, Math.min(500, Number(j.sample1Cm || 0))),
      sample2Cm: Math.max(0, Math.min(500, Number(j.sample2Cm || 0))),
      sample3Cm: Math.max(0, Math.min(500, Number(j.sample3Cm || 0))),
      leafCount: Math.max(0, Math.min(500, Math.round(Number(j.leafCount || 0)))),
      condition: clampString(j.condition, 240, 'Baik'),
      issueAndAction: clampString(j.issueAndAction, 600, ''),
      documented: Boolean(j.documented),
      ...(validPhotoId ? {photoId: validPhotoId} : {}),
      supervisorInitials: clampString(j.supervisorInitials, 16, ''),
      recorderName: clampString(j.recorderName, 120, ''),
      updatedAt: serverTimestamp(),
    };
    if (existingJournals.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          date: clampString(j.date, 20, new Date().toISOString().slice(0, 10)),
          dayName: clampString(j.dayName, 20, 'Senin'),
          weekNumber: Math.max(1, Math.min(52, Math.round(Number(j.weekNumber || 1)))),
          plantId: clampString(j.plantId, 128, 'plant-selada'),
          petugas: (j.petugas || []).slice(0, 20).map((m) => String(m)),
          ...(j.groupId && isValidGardenGroup(j.groupId) ? {groupId: j.groupId} : {}),
          isClubShared: true,
          authorUid: resolveKnownAuthorUid(j.authorUid || safeActor),
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('careReminders')) {
  for (const r of state.careReminders) {
    const id = sanitizeDocId(r.id);
    const ref = doc(db, 'careReminders', id);
    const updatable = {
      dueTime: clampString(r.dueTime, 10, '06:30'),
      dueDate: clampString(r.dueDate, 20, ''),
      frequencyLabel: clampString(r.frequencyLabel, 120, ''),
      completedToday: Boolean(r.completedToday),
      ...(r.lastCompletedAt ? {lastCompletedAt: clampString(r.lastCompletedAt, 40, '')} : {}),
      updatedAt: serverTimestamp(),
    };
    if (existingReminders.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          type: r.type,
          plantId: clampString(r.plantId, 128, ''),
          plantName: clampString(r.plantName, 120, ''),
          plotName: clampString(r.plotName, 120, ''),
          isClubShared: true,
          authorUid: safeActor,
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('harvests')) {
  for (const h of state.harvests) {
    const id = sanitizeDocId(h.id);
    const ref = doc(db, 'harvests', id);
    const updatable = {
      quality: h.quality,
      utilization: h.utilization,
      notes: clampString(h.notes, 400, ''),
      updatedAt: serverTimestamp(),
    };
    if (existingHarvests.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          date: clampString(h.date, 20, new Date().toISOString().slice(0, 10)),
          monthKey: clampString(h.monthKey, 10, new Date().toISOString().slice(0, 7)),
          cycle: Math.max(1, Math.min(100, Math.round(Number(h.cycle || 1)))),
          plantId: clampString(h.plantId, 128, ''),
          plantName: clampString(h.plantName, 120, ''),
          quantityPlants: Math.max(0, Math.min(10_000, Math.round(Number(h.quantityPlants || 0)))),
          weightGrams: Math.max(0, Math.min(1_000_000, Math.round(Number(h.weightGrams || 0)))),
          officer: clampString(h.officer, 120, 'Petugas Piket'),
          ...(h.groupId && isValidGardenGroup(h.groupId) ? {groupId: h.groupId} : {}),
          isClubShared: true,
          authorUid: resolveKnownAuthorUid(h.authorUid || safeActor),
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('finances')) {
  for (const f of state.finances) {
    const id = sanitizeDocId(f.id);
    const ref = doc(db, 'finances', id);
    const updatable = {
      description: clampString(f.description, 240, 'Transaksi Kebun'),
      treasurerInitials: clampString(f.treasurerInitials, 16, ''),
      updatedAt: serverTimestamp(),
    };
    if (existingFinances.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          date: clampString(f.date, 20, new Date().toISOString().slice(0, 10)),
          quantity: Math.max(0, Math.min(100_000, Math.round(Number(f.quantity || 0)))),
          unitPrice: Math.max(0, Math.min(100_000_000, Math.round(Number(f.unitPrice || 0)))),
          income: Math.max(0, Math.min(1_000_000_000, Math.round(Number(f.income || 0)))),
          expense: Math.max(0, Math.min(1_000_000_000, Math.round(Number(f.expense || 0)))),
          isClubShared: true,
          authorUid: resolveKnownAuthorUid(f.authorUid || safeActor),
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('photos')) {
  for (const p of state.photos) {
    const id = sanitizeDocId(p.id);
    const ref = doc(db, 'photos', id);
    const safeImageUrl = clampString(p.imageUrl, 195_000, '');
    if (!safeImageUrl) continue;
    const updatable = {
      caption: clampString(p.caption, 500, 'Dokumentasi Kebun IRMA'),
      instagramUrl: clampString(p.instagramUrl, 300, ''),
      verifiedByAdvisor: Boolean(p.verifiedByAdvisor),
      updatedAt: serverTimestamp(),
    };
    if (existingPhotos.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          weekNumber: Math.max(1, Math.min(52, Math.round(Number(p.weekNumber || 1)))),
          date: clampString(p.date, 20, new Date().toISOString().slice(0, 10)),
          stage: p.stage,
          contentType: p.contentType,
          officer: clampString(p.officer, 120, 'Petugas Piket'),
          imageUrl: safeImageUrl,
          ...(p.groupId && isValidGardenGroup(p.groupId) ? {groupId: p.groupId} : {}),
          isClubShared: true,
          authorUid: resolveKnownAuthorUid(p.authorUid || safeActor),
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('weeklyReports')) {
  for (const w of state.weeklyReports) {
    const id = sanitizeDocId(w.id);
    const ref = doc(db, 'weeklyReports', id);
    const updatable = {
      pancaWaluyaReflection: clampString(w.pancaWaluyaReflection, 800, ''),
      instagramLink: clampString(w.instagramLink, 300, ''),
      recorderName: clampString(w.recorderName, 120, 'Pencatat Kebun'),
      updatedAt: serverTimestamp(),
    };
    if (existingReports.has(id)) {
      ops.push((b) => b.update(ref, updatable));
    } else {
      ops.push((b) =>
        b.set(ref, {
          id,
          weekNumber: Math.max(1, Math.min(52, Math.round(Number(w.weekNumber || 1)))),
          dateRange: clampString(w.dateRange, 80, '-'),
          summaryText: clampString(w.summaryText, 1200, ''),
          sentVia: clampString(w.sentVia, 100, 'KEMAS'),
          sentAt: clampString(w.sentAt, 40, new Date().toISOString()),
          ...(w.groupId && isValidGardenGroup(w.groupId) ? {groupId: w.groupId} : {}),
          isClubShared: true,
          authorUid: resolveKnownAuthorUid(w.authorUid || safeActor),
          createdAt: serverTimestamp(),
          ...updatable,
        }),
      );
    }
  }
  }

  if (shouldSync('config')) {
    const mainCfgRef = doc(db, 'clubConfig', 'main');
    if (mainConfigExists) {
      ops.push((b) =>
        b.update(mainCfgRef, {
          cycleReflection: state.cycleReflection,
          notificationSettings: state.notificationSettings,
          updatedAt: serverTimestamp(),
        }),
      );
    } else {
      ops.push((b) =>
        b.set(mainCfgRef, {
          id: 'main',
          cycleReflection: state.cycleReflection,
          notificationSettings: state.notificationSettings,
          isClubShared: true,
          authorUid: safeActor,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  // Handle deleted IDs cleanly in Firestore too
  const deleteTargets: Array<[GardenFirestoreScope, string[] | undefined, Set<string>]> = [
    ['plants', deleted?.plants, existingPlants],
    ['journals', deleted?.journals, existingJournals],
    ['harvests', deleted?.harvests, existingHarvests],
    ['finances', deleted?.finances, existingFinances],
    ['photos', deleted?.photos, existingPhotos],
    ['weeklyReports', deleted?.weeklyReports, existingReports],
  ];
  for (const [colName, ids, existingSet] of deleteTargets) {
    if (!ids || !shouldSync(colName)) continue;
    for (const delId of ids) {
      const cleanId = sanitizeDocId(delId);
      if (existingSet.has(cleanId)) {
        ops.push((b) => b.delete(doc(db, colName, cleanId)));
      }
    }
  }

  // Commit in chunks of 400 (well under Firestore 500 write/batch limit)
  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const apply of chunk) {
      apply(batch);
    }
    await batch.commit();
  }
}

export async function addFirestoreSupervisorNote(note: SupervisorNote): Promise<void> {
  const id = sanitizeDocId(note.id);
  try {
    await setDoc(doc(db, 'supervisorNotes', id), {
      id,
      noteType: note.noteType,
      authorUid: resolveKnownAuthorUid(note.authorUid),
      authorName: clampString(note.authorName, 120, 'Pengawas'),
      authorRole: note.authorRole,
      targetArea: clampString(note.targetArea, 120, 'Program Kebun IRMA'),
      content: clampString(note.content, 1000, 'Catatan pengawasan'),
      isClubShared: true,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `supervisorNotes/${id}`, note.authorUid);
  }
}

export async function appendFirestoreAuditLog(entry: AuditLogEntry): Promise<void> {
  const id = sanitizeDocId(entry.id);
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      id,
      actorUid: resolveKnownAuthorUid(entry.actorUid),
      actorName: clampString(entry.actorName, 120, 'Pengguna KEMAS'),
      actorRole: entry.actorRole,
      action: clampString(entry.action, 80, 'ACTION'),
      category: entry.category,
      target: clampString(entry.target, 160, 'system'),
      summary: clampString(entry.summary, 600, entry.action),
      ...(entry.emergency ? {emergency: true} : {}),
      isClubShared: true,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${id}`, entry.actorUid);
  }
}
