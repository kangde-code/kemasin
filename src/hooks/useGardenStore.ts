import {useCallback, useEffect, useRef, useState} from 'react';
import {INITIAL_GARDEN_STATE} from '../data/seedData';
import {
  addFirestoreSupervisorNote,
  appendFirestoreAuditLog,
  deleteFirestoreAccount,
  fetchFirestoreAuditLogs,
  fetchFirestoreAuthSnapshot,
  fetchFirestorePlants,
  fetchFirestoreSupervisorNotes,
  pullGardenStateFromFirestore,
  pushAuthAccountsToFirestore,
  pushGardenStateToFirestore,
  syncStudentGroupsToFirestore,
  upsertFirestoreAccount,
  type GardenFirestoreScope,
} from '../lib/firestoreSync';
import {
  addBrowserSupervisorNote,
  appendBrowserAuditLog,
  assignBrowserStudentGroup,
  clearBrowserSession,
  clearServerSessionToken,
  deleteBrowserAccount,
  exportBrowserAccountsSnapshot,
  exportBrowserBackup,
  getBrowserAuthStatus,
  hydrateBrowserAuthDb,
  listBrowserAccounts,
  listBrowserAuditLogs,
  listBrowserStudentGroups,
  listBrowserSupervisorNotes,
  loginBrowserWithPassword,
  mergeFirestoreAccountsIntoBrowser,
  provisionBrowserMembers,
  readServerSessionToken,
  restoreBrowserBackup,
  restoreBrowserFromBackupFile,
  restoreBrowserSession,
  saveServerSessionToken,
  setupBrowserInitialPasswords,
  upsertBrowserAccount,
} from '../lib/localAuthDb';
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
  canApplyServerMutation,
  DEFAULT_STUDENT_GROUP,
  getPermissionsForRole,
  normalizeGardenGroup,
  type RolePermissions,
} from '../lib/rbac';
import {
  hasMissingUserRecords,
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
  StudentGroupDirectoryEntry,
  SupervisorNote,
  SupervisorNoteType,
  SyncMutation,
  UserRole,
  WeeklyReportLog,
} from '../types/garden';
import {useOnlineStatus} from './usePWAInstall';

export function useGardenStore() {
  const isOnline = useOnlineStatus();
  const [state, setState] = useState<GardenState>(INITIAL_GARDEN_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [localUser, setLocalUser] = useState<LocalAuthUser | null>(null);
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
  const [authError, setAuthError] = useState<string | null>(null);
  const [localAccountsList, setLocalAccountsList] = useState<LocalAccountSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [supervisorNotes, setSupervisorNotes] = useState<SupervisorNote[]>([]);
  const [studentGroupsList, setStudentGroupsList] = useState<StudentGroupDirectoryEntry[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);
  const [firestoreReady, setFirestoreReady] = useState(false);

  const stateRef = useRef<GardenState>(INITIAL_GARDEN_STATE);
  const localUserRef = useRef<LocalAuthUser | null>(null);
  const customTokenRef = useRef<string | null>(null);
  const backendAvailableRef = useRef<boolean>(false);
  const userRoleRef = useRef<UserRole | null>(null);
  const activeGroupIdRef = useRef<GardenGroup | undefined>(undefined);
  const syncingRef = useRef(false);

  const authLoading = !authStatusReady;
  const authMode: AuthMode | null = localUser ? 'password' : null;
  const isAuthenticated = Boolean(localUser);
  const activeUid = localUser?.uid ?? null;
  const activeUsername = localUser?.username ?? null;
  const activeDisplayName = localUser?.displayName ?? '';

  const permissions: RolePermissions = getPermissionsForRole(userRole);

  const getActiveBearerToken = useCallback((): string | null => {
    return customTokenRef.current;
  }, []);

  const updateLocalState = useCallback(async (updater: (prev: GardenState) => GardenState) => {
    const next = updater(stateRef.current);
    next.updatedAt = new Date().toISOString();
    stateRef.current = next;
    setState(next);
    await writeOfflineState(next);
  }, []);

  const actionToFirestoreScopes = (
    action: SyncMutation['action'],
  ): GardenFirestoreScope[] | undefined => {
    switch (action) {
      case 'ADD_JOURNAL':
      case 'UPDATE_JOURNAL':
      case 'DELETE_JOURNAL':
      case 'TOGGLE_JOURNAL_PARAF':
        return ['journals'];
      case 'TOGGLE_REMINDER':
        return ['careReminders'];
      case 'ADD_HARVEST':
      case 'DELETE_HARVEST':
        return ['harvests'];
      case 'ADD_FINANCE':
      case 'DELETE_FINANCE':
        return ['finances'];
      case 'ADD_PHOTO':
      case 'DELETE_PHOTO':
      case 'TOGGLE_PHOTO_VERIFY':
        return ['photos'];
      case 'ADD_PLANT':
      case 'DELETE_PLANT':
        return ['plants'];
      case 'LOG_WEEKLY_REPORT':
      case 'DELETE_WEEKLY_REPORT':
        return ['weeklyReports'];
      case 'UPDATE_REFLECTION':
      case 'UPDATE_NOTIF_SETTINGS':
        return ['config'];
      case 'REPLACE_STATE':
      default:
        return undefined;
    }
  };

  const syncViaFirestore = useCallback(
    async (interactive: boolean, role?: UserRole | null, actorUid?: string): Promise<boolean> => {
      try {
        const deletedIds = readDeletedIds();
        const remote = await pullGardenStateFromFirestore();
        const cleanRemote = stripDummyRecords(remote.state, deletedIds);
        const cleanLocal = stripDummyRecords(stateRef.current, deletedIds);
        const merged = mergeGardenStates(
          cleanLocal,
          cleanRemote,
          deletedIds,
          INITIAL_GARDEN_STATE.picketSchedule,
        );

        stateRef.current = merged;
        setState(merged);
        await writeOfflineState(merged);

        if (remote.supervisorNotes.length > 0) {
          setSupervisorNotes((prev) => {
            const byId = new Map<string, SupervisorNote>();
            for (const n of remote.supervisorNotes) byId.set(n.id, n);
            for (const n of prev) if (!byId.has(n.id)) byId.set(n.id, n);
            return Array.from(byId.values()).sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            );
          });
        }
        if (role !== 'siswa' && remote.auditLogs.length > 0) {
          setAuditLogs((prev) => {
            const byId = new Map<string, AuditLogEntry>();
            for (const l of remote.auditLogs) byId.set(l.id, l);
            for (const l of prev) if (!byId.has(l.id)) byId.set(l.id, l);
            return Array.from(byId.values())
              .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
              .slice(0, 300);
          });
        }

        const queue = await readSyncQueue();
        const canPush = role !== 'wakasek' && role !== 'kepsek';
        const needsPush =
          canPush &&
          (hasMissingUserRecords(merged, cleanRemote) ||
            !remote.hasRemoteData ||
            queue.length > 0);
        if (needsPush) {
          await pushGardenStateToFirestore(merged, actorUid || 'local-admin', deletedIds);
        }

        await clearSyncQueue();
        setPendingCount(0);
        setFirestoreReady(true);

        if (interactive) {
          setLastSyncMessage('Data tersinkron dengan database cloud Firestore');
          setTimeout(() => setLastSyncMessage(null), 3500);
        }
        return true;
      } catch (err) {
        console.warn('Firestore sync warning:', err instanceof Error ? err.message : err);
        return false;
      }
    },
    [],
  );

  const syncViaServerApi = useCallback(
    async (interactive: boolean, role?: UserRole | null): Promise<boolean> => {
      try {
        const deletedIds = readDeletedIds();
        const activeRole = role ?? userRoleRef.current;
        const token = customTokenRef.current;
        if (!activeRole || !token) {
          return false;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        };

        const queue = await readSyncQueue();
        const allowedQueue = queue.filter(
          (m) => canApplyServerMutation(activeRole, m.action, m.payload).allowed,
        );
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
          setLastSyncMessage(
            `${data.syncedCount ?? allowedQueue.length} data tersinkron ke server`,
          );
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
      if (syncingRef.current) return;
      const activeRole = userRoleRef.current;
      const currentUser = localUserRef.current;

      if (!activeRole || !currentUser) {
        if (interactive) {
          setLastSyncMessage('Masuk akun terlebih dahulu untuk menyinkronkan data');
          setTimeout(() => setLastSyncMessage(null), 3500);
        }
        return;
      }

      if (!navigator.onLine) {
        await writeOfflineState(stateRef.current);
        if (interactive) {
          setLastSyncMessage('Sedang offline, perubahan aman tersimpan di perangkat');
          setTimeout(() => setLastSyncMessage(null), 3500);
        }
        return;
      }

      syncingRef.current = true;
      setIsSyncing(true);
      try {
        if (backendAvailableRef.current && customTokenRef.current) {
          const okServer = await syncViaServerApi(interactive, activeRole);
          const okFs = await syncViaFirestore(false, activeRole, currentUser.uid);
          if (!okServer && !okFs && interactive) {
            setLastSyncMessage('Gagal menyinkronkan ke server, data aman tersimpan lokal');
            setTimeout(() => setLastSyncMessage(null), 3500);
          }
        } else {
          const okFs = await syncViaFirestore(interactive, activeRole, currentUser.uid);
          if (!okFs) {
            await writeOfflineState(stateRef.current);
            if (interactive) {
              setLastSyncMessage('Data tersimpan di database lokal peramban');
              setTimeout(() => setLastSyncMessage(null), 3000);
            }
          }
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [syncViaFirestore, syncViaServerApi],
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

  const refreshAuthStatus = useCallback(async () => {
    let backendAvailable = false;
    let backendData: AuthStatus | null = null;

    try {
      const res = await fetch('/api/auth/status');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        backendAvailable = true;
        backendData = (await res.json()) as AuthStatus;
      }
    } catch {
      backendAvailable = false;
    }
    backendAvailableRef.current = backendAvailable;

    let browserSnapshot = exportBrowserAccountsSnapshot();

    // If Node backend already has accounts on disk while browser DB is empty, mirror into browser DB
    if (
      backendAvailable &&
      backendData?.hasAccountsConfigured &&
      (!browserSnapshot.accounts.admin || Object.keys(browserSnapshot.accounts).length === 0)
    ) {
      try {
        const snapRes = await fetch('/api/auth/accounts-snapshot');
        const snapCt = snapRes.headers.get('content-type') || '';
        if (snapRes.ok && snapCt.includes('application/json')) {
          const serverSnap = (await snapRes.json()) as {
            accounts?: ReturnType<typeof exportBrowserAccountsSnapshot>['accounts'];
            studentGroups?: Record<string, string>;
          };
          if (serverSnap.accounts && Object.keys(serverSnap.accounts).length > 0) {
            mergeFirestoreAccountsIntoBrowser(serverSnap.accounts, serverSnap.studentGroups || {});
            browserSnapshot = exportBrowserAccountsSnapshot();
          }
        }
      } catch {
        // non-fatal
      }
    }

    // Check & reconcile with Firebase Firestore /authAccounts
    try {
      const fsSnap = await fetchFirestoreAuthSnapshot();
      const fsCount = Object.keys(fsSnap.accounts).length;
      if (fsCount > 0 && fsSnap.accounts.admin) {
        mergeFirestoreAccountsIntoBrowser(fsSnap.accounts, fsSnap.studentGroups);
        setFirestoreReady(true);

        if (backendAvailable && backendData && !backendData.hasAccountsConfigured) {
          try {
            const restoreRes = await fetch('/api/auth/restore-accounts', {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({
                accounts: fsSnap.accounts,
                studentGroups: fsSnap.studentGroups,
              }),
            });
            const restoreCt = restoreRes.headers.get('content-type') || '';
            if (restoreRes.ok && restoreCt.includes('application/json')) {
              const restoredData = (await restoreRes.json()) as {status?: AuthStatus};
              if (restoredData.status) {
                backendData = restoredData.status;
              }
            }
          } catch {
            // non-fatal
          }
        }

        const mergedUsernames = Array.from(
          new Set([...(backendData?.configuredUsernames ?? []), ...Object.keys(fsSnap.accounts)]),
        ).sort();
        setAuthStatus({
          hasAccountsConfigured: mergedUsernames.length > 0,
          configuredUsernames: mergedUsernames,
          envConfiguredRoles: backendData?.envConfiguredRoles ?? [],
          backendAvailable,
        });
        return backendAvailable;
      }

      // Firestore authAccounts is empty -> if browser or server already has accounts, push to Firestore
      if (Object.keys(browserSnapshot.accounts).length > 0 && browserSnapshot.accounts.admin) {
        try {
          await pushAuthAccountsToFirestore(
            browserSnapshot.accounts,
            browserSnapshot.studentGroups,
          );
          setFirestoreReady(true);
        } catch {
          // non-fatal if offline or rejected
        }
      }
    } catch {
      // Offline or Firestore unreachable; continue with backend/browser fallback
    }

    if (backendAvailable && backendData) {
      if (!backendData.hasAccountsConfigured && Object.keys(browserSnapshot.accounts).length > 0) {
        try {
          const restoreRes = await fetch('/api/auth/restore-accounts', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(browserSnapshot),
          });
          const restoreCt = restoreRes.headers.get('content-type') || '';
          if (restoreRes.ok && restoreCt.includes('application/json')) {
            const restoredData = (await restoreRes.json()) as {status?: AuthStatus};
            if (restoredData.status) {
              setAuthStatus({...restoredData.status, backendAvailable: true});
              return true;
            }
          }
        } catch {
          // ignore transient sync error
        }
      }
      setAuthStatus({...backendData, backendAvailable: true});
      return true;
    }

    setAuthStatus(getBrowserAuthStatus());
    return false;
  }, []);

  const syncAuthFromDatabase = useCallback(async (): Promise<{
    hasAccounts: boolean;
    count: number;
    message: string;
  }> => {
    await hydrateBrowserAuthDb();
    await refreshAuthStatus();
    const snap = exportBrowserAccountsSnapshot();
    const count = Object.keys(snap.accounts).length;
    if (count > 0) {
      return {
        hasAccounts: true,
        count,
        message: `Sinkronisasi database berhasil! Ditemukan ${count} akun aktif. Silakan masuk memakai username dan password Anda.`,
      };
    }
    return {
      hasAccounts: false,
      count: 0,
      message:
        'Database sudah diperiksa, namun belum ada akun yang diaktifkan. Klik "Buat / Aktivasi Password Awal" di bawah jika ini aktivasi pertama kali.',
    };
  }, [refreshAuthStatus]);

  // Initialize auth status & restore any active database session on load
  useEffect(() => {
    let active = true;
    (async () => {
      await hydrateBrowserAuthDb();
      if (!active) return;
      const hasBackend = await refreshAuthStatus();
      if (!active) return;

      if (hasBackend) {
        const savedToken = readServerSessionToken();
        if (savedToken) {
          try {
            const meRes = await fetch('/api/auth/me', {
              headers: {Authorization: `Bearer ${savedToken}`},
            });
            const meCt = meRes.headers.get('content-type') || '';
            if (meRes.ok && meCt.includes('application/json')) {
              const meData = (await meRes.json()) as {user?: LocalAuthUser};
              if (meData.user && active) {
                const nextGroup =
                  meData.user.role === 'siswa'
                    ? normalizeGardenGroup(meData.user.groupId)
                    : undefined;
                const normalizedUser: LocalAuthUser = {
                  ...meData.user,
                  ...(nextGroup ? {groupId: nextGroup} : {}),
                };
                customTokenRef.current = savedToken;
                localUserRef.current = normalizedUser;
                userRoleRef.current = normalizedUser.role;
                activeGroupIdRef.current = nextGroup;
                setLocalUser(normalizedUser);
                setUserRole(normalizedUser.role);
                setActiveGroupId(nextGroup);
                setRoleResolvedUid(normalizedUser.uid);
              }
            } else {
              clearServerSessionToken();
            }
          } catch {
            // Keep clean unauthenticated state if network/session expired
          }
        }
      } else {
        const restored = restoreBrowserSession();
        if (restored && active) {
          const nextGroup =
            restored.role === 'siswa' ? normalizeGardenGroup(restored.groupId) : undefined;
          const normalizedUser: LocalAuthUser = {
            ...restored,
            ...(nextGroup ? {groupId: nextGroup} : {}),
          };
          customTokenRef.current = null;
          localUserRef.current = normalizedUser;
          userRoleRef.current = normalizedUser.role;
          activeGroupIdRef.current = nextGroup;
          setLocalUser(normalizedUser);
          setUserRole(normalizedUser.role);
          setActiveGroupId(nextGroup);
          setRoleResolvedUid(normalizedUser.uid);
        }
      }

      if (active) {
        setAuthStatusReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshAuthStatus]);

  // While unauthenticated (e.g. scanning QR passport), keep public plant encyclopedia fresh from /api/state or Firestore
  useEffect(() => {
    if (!hydrated || !authStatusReady || localUser || !isOnline) {
      return;
    }
    let active = true;
    (async () => {
      try {
        const deleted = readDeletedIds();
        const deletedPlantSet = new Set(deleted.plants ?? []);
        let serverPlants: PlantProfile[] | null = null;
        if (authStatus.backendAvailable) {
          const res = await fetch('/api/state');
          const ct = res.headers.get('content-type') || '';
          if (res.ok && ct.includes('application/json')) {
            const rawServer = (await res.json()) as GardenState;
            if (rawServer && Array.isArray(rawServer.plants)) {
              serverPlants = rawServer.plants;
            }
          }
        } else {
          serverPlants = await fetchFirestorePlants();
        }
        if (!active || !serverPlants) return;
        const filteredPlants = serverPlants.filter((p) => !deletedPlantSet.has(p.id));
        if (filteredPlants.length > 0 || deletedPlantSet.size > 0) {
          await updateLocalState((prev) => ({
            ...prev,
            plants: filteredPlants,
          }));
        }
      } catch {
        // Offline / unreachable
      }
    })();
    return () => {
      active = false;
    };
  }, [hydrated, authStatusReady, localUser, authStatus.backendAvailable, isOnline, updateLocalState]);

  // Sync state once hydrated & authenticated (or when coming back online)
  useEffect(() => {
    if (!hydrated || authLoading || !localUser || !userRole || !isOnline) return;
    void syncNow(false);
  }, [hydrated, authLoading, localUser, userRole, isOnline, syncNow]);

  const fetchLocalAccounts = useCallback(async () => {
    if (userRoleRef.current !== 'admin') {
      setLocalAccountsList([]);
      return;
    }
    if (!backendAvailableRef.current) {
      if (navigator.onLine) {
        try {
          const fsSnap = await fetchFirestoreAuthSnapshot();
          if (Object.keys(fsSnap.accounts).length > 0) {
            mergeFirestoreAccountsIntoBrowser(fsSnap.accounts, fsSnap.studentGroups);
          }
        } catch {
          // fallback to browser cache
        }
      }
      setLocalAccountsList(listBrowserAccounts());
      return;
    }
    try {
      const token = getActiveBearerToken();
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
    if (!backendAvailableRef.current) {
      let logs = listBrowserAuditLogs();
      if (navigator.onLine) {
        try {
          const fsLogs = await fetchFirestoreAuditLogs();
          if (fsLogs.length > 0) {
            const byId = new Map<string, AuditLogEntry>();
            for (const l of fsLogs) byId.set(l.id, l);
            for (const l of logs) if (!byId.has(l.id)) byId.set(l.id, l);
            logs = Array.from(byId.values())
              .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
              .slice(0, 300);
          }
        } catch {
          // fallback to browser logs
        }
      }
      setAuditLogs(logs);
      return;
    }
    try {
      const token = getActiveBearerToken();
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
    if (!backendAvailableRef.current) {
      let notes = listBrowserSupervisorNotes();
      if (navigator.onLine) {
        try {
          const fsNotes = await fetchFirestoreSupervisorNotes();
          if (fsNotes.length > 0) {
            const byId = new Map<string, SupervisorNote>();
            for (const n of fsNotes) byId.set(n.id, n);
            for (const n of notes) if (!byId.has(n.id)) byId.set(n.id, n);
            notes = Array.from(byId.values()).sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            );
          }
        } catch {
          // fallback to browser notes
        }
      }
      setSupervisorNotes(notes);
      return;
    }
    try {
      const token = getActiveBearerToken();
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
    if (!backendAvailableRef.current) {
      if (navigator.onLine) {
        try {
          const fsSnap = await fetchFirestoreAuthSnapshot();
          if (Object.keys(fsSnap.accounts).length > 0) {
            mergeFirestoreAccountsIntoBrowser(fsSnap.accounts, fsSnap.studentGroups);
          }
        } catch {
          // fallback to browser cache
        }
      }
      setStudentGroupsList(listBrowserStudentGroups(stateRef.current));
      return;
    }
    try {
      const token = getActiveBearerToken();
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

  // Load governance directories (accounts, audit log, supervisor notes, student groups) when authenticated
  useEffect(() => {
    if (!hydrated || authLoading || !userRole) {
      if (!userRole) {
        setLocalAccountsList([]);
        setAuditLogs([]);
        setSupervisorNotes([]);
        setStudentGroupsList([]);
      }
      return;
    }
    if (backendAvailableRef.current && !isOnline) {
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
    isOnline,
    fetchLocalAccounts,
    fetchAuditLogs,
    fetchSupervisorNotes,
    fetchStudentGroups,
  ]);

  const commitMutation = useCallback(
    async (
      action: SyncMutation['action'],
      payload: unknown,
      updater: (prev: GardenState) => GardenState,
    ) => {
      const currentRole = userRoleRef.current;
      const currentUser = localUserRef.current;
      if (!currentRole || !currentUser) {
        setAuthError('Silakan masuk akun terlebih dahulu.');
        return;
      }
      const check = canApplyServerMutation(currentRole, action, payload);
      if (!check.allowed) {
        setAuthError(check.reason || 'Anda tidak memiliki izin untuk aksi ini.');
        return;
      }

      await updateLocalState(updater);
      const scopes = actionToFirestoreScopes(action);

      if (backendAvailableRef.current && customTokenRef.current) {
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
          if (action !== 'REPLACE_STATE') {
            const pObj = (payload || {}) as Record<string, unknown>;
            const targetId = String(pObj.id || pObj.plantId || 'state');
            void appendFirestoreAuditLog({
              id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              timestamp: new Date().toISOString(),
              actorUid: currentUser.uid,
              actorUsername: currentUser.username,
              actorName: currentUser.displayName,
              actorRole: currentUser.role,
              action,
              category: 'operational',
              target: targetId,
              summary: `${currentUser.displayName} (${currentUser.role}) menjalankan ${action} pada ${targetId}.`,
            }).catch(() => {});
          }
          if (currentRole !== 'siswa') {
            void fetchAuditLogs();
            void fetchStudentGroups();
          }
        }
        return;
      }

      // Static hosting / Cloudflare Pages mode: record locally and sync directly to Firestore
      let auditRecord: AuditLogEntry | null = null;
      if (action !== 'REPLACE_STATE') {
        const pObj = (payload || {}) as Record<string, unknown>;
        const targetId = String(pObj.id || pObj.plantId || 'state');
        auditRecord = appendBrowserAuditLog({
          actorUid: currentUser.uid,
          actorUsername: currentUser.username,
          actorName: currentUser.displayName,
          actorRole: currentUser.role,
          action,
          category: 'operational',
          target: targetId,
          summary: `${currentUser.displayName} (${currentUser.role}) menjalankan ${action} pada ${targetId}.`,
        });
      }

      if (navigator.onLine) {
        try {
          await pushGardenStateToFirestore(
            stateRef.current,
            currentUser.uid,
            readDeletedIds(),
            scopes,
          );
          if (auditRecord) {
            void appendFirestoreAuditLog(auditRecord).catch(() => {});
          }
          await clearSyncQueue();
          setPendingCount(0);
          setFirestoreReady(true);
        } catch (err) {
          console.warn('Firestore mutation push queued:', err instanceof Error ? err.message : err);
          await enqueueSyncMutation({
            id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            action,
            payload,
            createdAt: new Date().toISOString(),
          });
          const q = await readSyncQueue();
          setPendingCount(q.length);
        }
      } else {
        await enqueueSyncMutation({
          id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          action,
          payload,
          createdAt: new Date().toISOString(),
        });
        const q = await readSyncQueue();
        setPendingCount(q.length);
      }

      if (currentRole !== 'siswa') {
        void fetchAuditLogs();
        void fetchStudentGroups();
      }
    },
    [fetchAuditLogs, fetchStudentGroups, syncNow, updateLocalState],
  );

  const addJournal = useCallback(
    async (entry: DailyJournalEntry) => {
      const perms = getPermissionsForRole(userRoleRef.current);
      if (!perms.canCreateJournal) return;
      const safeEntry: DailyJournalEntry = {
        ...entry,
        supervisorInitials: '',
        groupId: activeGroupIdRef.current || DEFAULT_STUDENT_GROUP,
        authorUid: localUserRef.current?.uid,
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
        setAuthError(
          'Hanya Siswa yang dapat memperbaiki jurnal kelompoknya sebelum diverifikasi Pembina.',
        );
        return;
      }
      const existing = stateRef.current.journals.find((j) => j.id === updated.id);
      if (!existing) return;
      if (existing.supervisorInitials && existing.supervisorInitials.trim().length > 0) {
        setAuthError(
          'Jurnal ini sudah diparaf Pembina sehingga terkunci dan tidak dapat diubah.',
        );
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
      const currentUid = localUserRef.current?.uid;
      const safeHarvest: HarvestRecord = {
        ...harvest,
        ...(userRoleRef.current === 'siswa'
          ? {groupId: activeGroupIdRef.current || DEFAULT_STUDENT_GROUP}
          : {}),
        authorUid: currentUid,
      };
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
        authorUid: localUserRef.current?.uid,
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
        authorUid: localUserRef.current?.uid,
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
        authorUid: localUserRef.current?.uid,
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
    async (
      passwords: Record<UserRole, string>,
      membersPassword?: string,
      memberPasswords?: Record<string, string>,
    ) => {
      setAuthError(null);

      // Guard against overwriting an already-initialized Firestore cloud database
      if (navigator.onLine) {
        try {
          const fsSnap = await fetchFirestoreAuthSnapshot();
          if (Object.keys(fsSnap.accounts).length > 0 && fsSnap.accounts.admin) {
            mergeFirestoreAccountsIntoBrowser(fsSnap.accounts, fsSnap.studentGroups);
            await refreshAuthStatus();
            throw new Error(
              'Akun database sudah aktif di server cloud! Data akun baru saja disinkronkan ke perangkat ini—silakan kembali ke halaman login dan masuk memakai username serta password Anda.',
            );
          }
        } catch (err) {
          if (err instanceof Error && err.message.includes('sudah aktif di server cloud')) {
            throw err;
          }
        }
      }

      let usedBackend = false;
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            passwords,
            ...(membersPassword && membersPassword.length > 0 ? {membersPassword} : {}),
            ...(memberPasswords ? {memberPasswords} : {}),
          }),
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          usedBackend = true;
          backendAvailableRef.current = true;
          const data = (await res.json()) as {error?: string; status?: AuthStatus};
          if (!res.ok) {
            throw new Error(data.error || 'Gagal mengaktifkan password awal.');
          }
          await setupBrowserInitialPasswords(
            passwords,
            membersPassword,
            true,
            memberPasswords,
          );
          const snap = exportBrowserAccountsSnapshot();
          if (navigator.onLine) {
            await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
            void pushGardenStateToFirestore(stateRef.current, 'local-admin').catch(() => {});
            setFirestoreReady(true);
          }
          if (data.status) {
            setAuthStatus({...data.status, backendAvailable: true});
          } else {
            await refreshAuthStatus();
          }
          return;
        }
      } catch (err) {
        if (usedBackend) {
          throw err;
        }
      }

      // Static Cloudflare hosting fallback: store hashed accounts in browser DB + sync to Firestore
      backendAvailableRef.current = false;
      const browserStatus = await setupBrowserInitialPasswords(
        passwords,
        membersPassword,
        false,
        memberPasswords,
      );
      const snap = exportBrowserAccountsSnapshot();
      if (navigator.onLine) {
        await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
        void pushGardenStateToFirestore(stateRef.current, 'local-admin').catch(() => {});
        setFirestoreReady(true);
      }
      setAuthStatus(browserStatus);
    },
    [refreshAuthStatus],
  );

  const restoreFromLoginBackup = useCallback(async (backup: unknown) => {
    setAuthError(null);
    const result = restoreBrowserFromBackupFile(backup);
    if (result.state) {
      stateRef.current = result.state;
      setState(result.state);
      await writeOfflineState(result.state);
    }
    if (result.notes) {
      setSupervisorNotes(result.notes);
    }

    if (navigator.onLine && Object.keys(result.accounts).length > 0 && result.accounts.admin) {
      try {
        await pushAuthAccountsToFirestore(result.accounts, result.studentGroups);
        if (result.state) {
          await pushGardenStateToFirestore(result.state, 'local-admin');
        }
        setFirestoreReady(true);
      } catch {
        // offline / partial restore
      }
    }

    if (backendAvailableRef.current) {
      try {
        const res = await fetch('/api/auth/restore-accounts', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            accounts: result.accounts,
            studentGroups: result.studentGroups,
          }),
        });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = (await res.json()) as {status?: AuthStatus};
          if (data.status) {
            setAuthStatus({...data.status, backendAvailable: true});
            return Object.keys(result.accounts).length;
          }
        }
      } catch {
        // fallback to browser authStatus below
      }
    }

    setAuthStatus(result.authStatus);
    return Object.keys(result.accounts).length;
  }, []);

  const loginWithPassword = useCallback(
    async (username: string, password: string) => {
      setAuthError(null);
      let authenticatedUser: LocalAuthUser | null = null;
      let token: string | null = null;
      let usedBackend = false;

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({username, password}),
        });
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          usedBackend = true;
          backendAvailableRef.current = true;
          const data = (await res.json()) as {
            token?: string;
            user?: LocalAuthUser;
            error?: string;
          };
          if (!res.ok || !data.token || !data.user) {
            throw new Error(data.error || 'Username atau password tidak sesuai.');
          }
          token = data.token;
          authenticatedUser = data.user;
          saveServerSessionToken(token);
        }
      } catch (err) {
        if (usedBackend) {
          throw err;
        }
      }

      if (!authenticatedUser) {
        backendAvailableRef.current = false;
        clearServerSessionToken();
        try {
          authenticatedUser = await loginBrowserWithPassword(username, password);
        } catch (localLoginErr) {
          // If browser DB missed latest Firestore accounts or password change, pull Firestore once & retry
          if (navigator.onLine) {
            try {
              const fsSnap = await fetchFirestoreAuthSnapshot();
              if (Object.keys(fsSnap.accounts).length > 0) {
                const syncedStatus = mergeFirestoreAccountsIntoBrowser(
                  fsSnap.accounts,
                  fsSnap.studentGroups,
                );
                setAuthStatus(syncedStatus);
                setFirestoreReady(true);
                authenticatedUser = await loginBrowserWithPassword(username, password);
              } else {
                throw localLoginErr;
              }
            } catch {
              throw localLoginErr;
            }
          } else {
            throw localLoginErr;
          }
        }
      }

      const nextGroup =
        authenticatedUser.role === 'siswa'
          ? normalizeGardenGroup(authenticatedUser.groupId)
          : undefined;
      const normalizedUser: LocalAuthUser = {
        ...authenticatedUser,
        ...(nextGroup ? {groupId: nextGroup} : {}),
      };
      customTokenRef.current = token;
      localUserRef.current = normalizedUser;
      userRoleRef.current = normalizedUser.role;
      activeGroupIdRef.current = nextGroup;
      setLocalUser(normalizedUser);
      setUserRole(normalizedUser.role);
      setActiveGroupId(nextGroup);
      setRoleResolvedUid(normalizedUser.uid);

      if (navigator.onLine) {
        if (token && backendAvailableRef.current) {
          await syncViaServerApi(false, normalizedUser.role);
        }
        await syncViaFirestore(false, normalizedUser.role, normalizedUser.uid);
      }
      void fetchSupervisorNotes();
      if (normalizedUser.role === 'admin') {
        await fetchLocalAccounts();
      }
      if (normalizedUser.role !== 'siswa') {
        void fetchAuditLogs();
        void fetchStudentGroups();
      }
    },
    [
      fetchAuditLogs,
      fetchLocalAccounts,
      fetchStudentGroups,
      fetchSupervisorNotes,
      syncViaFirestore,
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
      if (userRoleRef.current !== 'admin' || !localUserRef.current) {
        throw new Error('Hanya Admin Sistem yang dapat mengelola akun.');
      }
      const actor = localUserRef.current;
      const cleanUname = input.username.trim().toLowerCase();

      if (!backendAvailableRef.current) {
        await upsertBrowserAccount(actor, input);
        const snap = exportBrowserAccountsSnapshot();
        const savedAcc = snap.accounts[cleanUname];
        if (savedAcc && navigator.onLine) {
          await upsertFirestoreAccount(savedAcc);
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        await fetchLocalAccounts();
        await refreshAuthStatus();
        void fetchAuditLogs();
        return;
      }

      const token = getActiveBearerToken();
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
      try {
        await upsertBrowserAccount(actor, input);
        const snap = exportBrowserAccountsSnapshot();
        const savedAcc = snap.accounts[cleanUname];
        if (savedAcc && navigator.onLine) {
          await upsertFirestoreAccount(savedAcc);
        }
      } catch {
        // ignore mirror errors
      }
      await fetchLocalAccounts();
      await refreshAuthStatus();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchLocalAccounts, getActiveBearerToken, refreshAuthStatus],
  );

  const deleteLocalAccount = useCallback(
    async (username: string) => {
      if (userRoleRef.current !== 'admin' || !localUserRef.current) {
        throw new Error('Hanya Admin Sistem yang dapat menghapus akun.');
      }
      const actor = localUserRef.current;
      if (!backendAvailableRef.current) {
        deleteBrowserAccount(actor, username);
        if (navigator.onLine) {
          await deleteFirestoreAccount(username);
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        await fetchLocalAccounts();
        await refreshAuthStatus();
        void fetchAuditLogs();
        return;
      }

      const token = getActiveBearerToken();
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
      try {
        deleteBrowserAccount(actor, username);
        if (navigator.onLine) {
          await deleteFirestoreAccount(username);
        }
      } catch {
        // ignore mirror errors
      }
      await fetchLocalAccounts();
      await refreshAuthStatus();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchLocalAccounts, getActiveBearerToken, refreshAuthStatus],
  );

  const provisionAllMemberAccounts = useCallback(
    async (
      initialPassword: string,
      overwriteExisting = false,
      memberPasswords?: Record<string, string>,
    ): Promise<{createdCount: number; updatedCount: number; skippedCount: number}> => {
      if (userRoleRef.current !== 'admin' || !localUserRef.current) {
        throw new Error(
          'Hanya Admin Sistem yang dapat mengaktivasi akun seluruh anggota piket.',
        );
      }
      const actor = localUserRef.current;
      if (!backendAvailableRef.current) {
        const result = await provisionBrowserMembers(
          actor,
          initialPassword,
          overwriteExisting,
          memberPasswords,
        );
        const snap = exportBrowserAccountsSnapshot();
        if (navigator.onLine) {
          await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        await fetchLocalAccounts();
        await fetchStudentGroups();
        await refreshAuthStatus();
        void fetchAuditLogs();
        return result;
      }

      const token = getActiveBearerToken();
      if (!token) throw new Error('Sesi Admin tidak ditemukan.');
      const res = await fetch('/api/accounts/provision-members', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          initialPassword,
          overwriteExisting,
          ...(memberPasswords ? {memberPasswords} : {}),
        }),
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
      try {
        await provisionBrowserMembers(
          actor,
          initialPassword,
          overwriteExisting,
          memberPasswords,
        );
        const snap = exportBrowserAccountsSnapshot();
        if (navigator.onLine) {
          await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
        }
      } catch {
        // ignore mirror errors
      }
      await fetchLocalAccounts();
      await fetchStudentGroups();
      await refreshAuthStatus();
      void fetchAuditLogs();
      return {
        createdCount: data.createdCount ?? 0,
        updatedCount: data.updatedCount ?? 0,
        skippedCount: data.skippedCount ?? 0,
      };
    },
    [
      fetchAuditLogs,
      fetchLocalAccounts,
      fetchStudentGroups,
      getActiveBearerToken,
      refreshAuthStatus,
    ],
  );

  const addSupervisorNote = useCallback(
    async (input: {targetArea: string; content: string; noteType?: SupervisorNoteType}) => {
      const r = userRoleRef.current;
      const actor = localUserRef.current;
      if ((r !== 'wakasek' && r !== 'kepsek') || !actor) {
        throw new Error(
          'Hanya Wakasek (catatan monitoring) dan Kepala Sekolah (arahan evaluasi) yang dapat mengirim catatan ini.',
        );
      }
      if (!backendAvailableRef.current) {
        const notes = addBrowserSupervisorNote(actor, input);
        setSupervisorNotes(notes);
        if (navigator.onLine && notes[0]) {
          await addFirestoreSupervisorNote(notes[0]);
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        void fetchAuditLogs();
        return;
      }

      const token = getActiveBearerToken();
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
        if (navigator.onLine && data.notes[0]) {
          void addFirestoreSupervisorNote(data.notes[0]).catch(() => {});
        }
      } else {
        await fetchSupervisorNotes();
      }
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchSupervisorNotes, getActiveBearerToken],
  );

  const assignStudentGroup = useCallback(
    async (key: string, groupId: GardenGroup) => {
      const actor = localUserRef.current;
      if (userRoleRef.current !== 'pembina' || !actor) {
        throw new Error(
          'Pemisahan kewenangan: Pengelolaan kelompok piket siswa hanya dapat dilakukan oleh Pembina.',
        );
      }
      const cleanKey = key.trim().toLowerCase();
      if (!backendAvailableRef.current) {
        assignBrowserStudentGroup(actor, key, groupId);
        const snap = exportBrowserAccountsSnapshot();
        if (navigator.onLine) {
          await syncStudentGroupsToFirestore(snap.studentGroups, actor.uid);
          if (snap.accounts[cleanKey]) {
            void upsertFirestoreAccount(snap.accounts[cleanKey]).catch(() => {});
          }
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        await fetchStudentGroups();
        void fetchAuditLogs();
        return;
      }

      const token = getActiveBearerToken();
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
      try {
        assignBrowserStudentGroup(actor, key, groupId);
        const snap = exportBrowserAccountsSnapshot();
        if (navigator.onLine) {
          await syncStudentGroupsToFirestore(snap.studentGroups, actor.uid);
          if (snap.accounts[cleanKey]) {
            void upsertFirestoreAccount(snap.accounts[cleanKey]).catch(() => {});
          }
        }
      } catch {
        // ignore mirror errors
      }
      await fetchStudentGroups();
      void fetchAuditLogs();
    },
    [fetchAuditLogs, fetchStudentGroups, getActiveBearerToken],
  );

  const downloadAdminBackup = useCallback(async () => {
    const actor = localUserRef.current;
    if (userRoleRef.current !== 'admin' || !actor) {
      throw new Error('Hanya Admin Sistem yang dapat mengekspor backup teknis.');
    }
    if (!backendAvailableRef.current) {
      const data = exportBrowserBackup(actor, stateRef.current);
      void fetchAuditLogs();
      return data;
    }

    const token = getActiveBearerToken();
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
      const actor = localUserRef.current;
      if (userRoleRef.current !== 'admin' || !actor) {
        throw new Error('Hanya Admin Sistem yang dapat menjalankan pemulihan teknis darurat.');
      }
      if (!backendAvailableRef.current) {
        const result = restoreBrowserBackup(actor, reason, backup);
        stateRef.current = result.state;
        setState(result.state);
        await writeOfflineState(result.state);
        setSupervisorNotes(result.notes);
        if (navigator.onLine) {
          const snap = exportBrowserAccountsSnapshot();
          if (snap.accounts.admin) {
            await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
          }
          await pushGardenStateToFirestore(result.state, actor.uid, readDeletedIds());
          const logs = listBrowserAuditLogs();
          if (logs[0]) void appendFirestoreAuditLog(logs[0]).catch(() => {});
        }
        await refreshAuthStatus();
        await fetchLocalAccounts();
        await fetchAuditLogs();
        return;
      }

      const token = getActiveBearerToken();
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
      try {
        restoreBrowserBackup(actor, reason, backup);
        if (navigator.onLine) {
          const snap = exportBrowserAccountsSnapshot();
          if (snap.accounts.admin) {
            await pushAuthAccountsToFirestore(snap.accounts, snap.studentGroups);
          }
          await pushGardenStateToFirestore(stateRef.current, actor.uid, readDeletedIds());
        }
      } catch {
        // ignore mirror errors
      }
      await refreshAuthStatus();
      await fetchLocalAccounts();
      await fetchAuditLogs();
      await fetchSupervisorNotes();
    },
    [
      fetchAuditLogs,
      fetchLocalAccounts,
      fetchSupervisorNotes,
      getActiveBearerToken,
      refreshAuthStatus,
    ],
  );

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
    clearServerSessionToken();
    clearBrowserSession();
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
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  return {
    state,
    hydrated,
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
    roleLoading: false,
    authError,
    clearAuthError: () => setAuthError(null),
    localAccountsList,
    auditLogs,
    supervisorNotes,
    studentGroupsList,
    isCloudConnected: Boolean(
      localUser &&
        roleResolvedUid === localUser.uid &&
        (firestoreReady || authStatus.backendAvailable || isOnline),
    ),
    isOnline,
    pendingCount,
    isSyncing,
    lastSyncMessage,
    syncNow: () => syncNow(true),
    syncAuthFromDatabase,
    fetchAuditLogs,
    fetchSupervisorNotes,
    fetchStudentGroups,
    addSupervisorNote,
    assignStudentGroup,
    downloadAdminBackup,
    executeEmergencyRestore,
    setupInitialPasswords,
    restoreFromLoginBackup,
    loginWithPassword,
    upsertLocalAccount,
    deleteLocalAccount,
    provisionAllMemberAccounts,
    signOut,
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
