import {INITIAL_GARDEN_STATE} from '../data/seedData';
import {
  groupIdToPicketDay,
  normalizeMemberName,
  OFFICIAL_IRMA_MEMBERS,
} from './memberRoster';
import {readAuthStoreRecord, writeAuthStoreRecord} from './offlineDb';
import {
  DEFAULT_STUDENT_GROUP,
  isValidGardenGroup,
  isValidUserRole,
  normalizeGardenGroup,
} from './rbac';
import {stripDummyRecords} from './stateMerge';
import type {
  AuditLogCategory,
  AuditLogEntry,
  AuthStatus,
  GardenGroup,
  GardenState,
  LocalAccountSummary,
  LocalAuthUser,
  StudentGroupDirectoryEntry,
  SupervisorNote,
  SupervisorNoteType,
  UserRole,
} from '../types/garden';

const LS_ACCOUNTS_KEY = 'kemas_db_accounts_v1';
const LS_GROUPS_KEY = 'kemas_db_student_groups_v1';
const LS_NOTES_KEY = 'kemas_db_supervisor_notes_v1';
const LS_AUDIT_KEY = 'kemas_db_audit_logs_v1';
const IDB_ACCOUNTS_KEY = 'accounts';
const IDB_GROUPS_KEY = 'studentGroups';
const IDB_NOTES_KEY = 'supervisorNotes';
const IDB_AUDIT_KEY = 'auditLogs';
const SS_SERVER_TOKEN_KEY = 'kemas_server_session_token_v1';
const SS_BROWSER_USER_KEY = 'kemas_browser_session_user_v1';

const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;
const memoryStorageFallback = new Map<string, unknown>();

export interface BrowserAccountRecord {
  uid: string;
  username: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

const DEFAULT_ROLE_PROFILES: Record<
  UserRole,
  {
    username: string;
    displayName: string;
    role: UserRole;
    jabatan: string;
    groupId?: string;
  }
> = {
  admin: {
    username: 'admin',
    displayName: 'Admin Sistem KEMAS',
    role: 'admin',
    jabatan: 'Administrator Teknis Aplikasi',
  },
  pembina: {
    username: 'pembina',
    displayName: 'Pembina Ekskul IRMA',
    role: 'pembina',
    jabatan: 'Penanggung Jawab Operasional Kebun',
  },
  wakasek: {
    username: 'wakasek',
    displayName: 'Wakasek Kesiswaan',
    role: 'wakasek',
    jabatan: 'Pengawas Program',
  },
  kepsek: {
    username: 'kepsek',
    displayName: 'Kepala Sekolah',
    role: 'kepsek',
    jabatan: 'Evaluator & Pengambil Kebijakan',
  },
  siswa: {
    username: 'siswa',
    displayName: 'Siswa Piket IRMA',
    role: 'siswa',
    jabatan: 'Pelaksana & Pencatat Kelompok',
    groupId: DEFAULT_STUDENT_GROUP,
  },
};

function readStorageJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        memoryStorageFallback.set(key, parsed);
        return parsed;
      }
    }
  } catch {
    // fallback to in-memory cache below
  }
  if (memoryStorageFallback.has(key)) {
    return memoryStorageFallback.get(key) as T;
  }
  return fallback;
}

function writeStorageJson(key: string, value: unknown, idbKey?: string): void {
  memoryStorageFallback.set(key, value);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage quota errors
  }
  if (idbKey) {
    void writeAuthStoreRecord(idbKey, value);
  }
}

export async function hydrateBrowserAuthDb(): Promise<void> {
  try {
    const [idbAccounts, idbGroups, idbNotes, idbAudit] = await Promise.all([
      readAuthStoreRecord<Record<string, BrowserAccountRecord>>(IDB_ACCOUNTS_KEY),
      readAuthStoreRecord<Record<string, string>>(IDB_GROUPS_KEY),
      readAuthStoreRecord<SupervisorNote[]>(IDB_NOTES_KEY),
      readAuthStoreRecord<AuditLogEntry[]>(IDB_AUDIT_KEY),
    ]);

    const lsAccounts = readStorageJson<Record<string, BrowserAccountRecord>>(LS_ACCOUNTS_KEY, {});
    const safeIdbAccounts =
      idbAccounts && typeof idbAccounts === 'object' && !Array.isArray(idbAccounts)
        ? idbAccounts
        : {};
    const safeLsAccounts =
      lsAccounts && typeof lsAccounts === 'object' && !Array.isArray(lsAccounts) ? lsAccounts : {};
    const mergedAccounts = {...safeIdbAccounts, ...safeLsAccounts};
    if (Object.keys(mergedAccounts).length > 0) {
      memoryStorageFallback.set(LS_ACCOUNTS_KEY, mergedAccounts);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LS_ACCOUNTS_KEY, JSON.stringify(mergedAccounts));
        }
      } catch {
        // ignore quota errors
      }
      if (Object.keys(mergedAccounts).length > Object.keys(safeIdbAccounts).length) {
        await writeAuthStoreRecord(IDB_ACCOUNTS_KEY, mergedAccounts);
      }
    }

    const lsGroups = readStorageJson<Record<string, string>>(LS_GROUPS_KEY, {});
    const safeIdbGroups =
      idbGroups && typeof idbGroups === 'object' && !Array.isArray(idbGroups) ? idbGroups : {};
    const safeLsGroups =
      lsGroups && typeof lsGroups === 'object' && !Array.isArray(lsGroups) ? lsGroups : {};
    const mergedGroups = {...safeIdbGroups, ...safeLsGroups};
    if (Object.keys(mergedGroups).length > 0) {
      memoryStorageFallback.set(LS_GROUPS_KEY, mergedGroups);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LS_GROUPS_KEY, JSON.stringify(mergedGroups));
        }
      } catch {
        // ignore
      }
      if (Object.keys(mergedGroups).length > Object.keys(safeIdbGroups).length) {
        await writeAuthStoreRecord(IDB_GROUPS_KEY, mergedGroups);
      }
    }

    const lsNotes = readStorageJson<SupervisorNote[]>(LS_NOTES_KEY, []);
    const safeIdbNotes = Array.isArray(idbNotes) ? idbNotes : [];
    const safeLsNotes = Array.isArray(lsNotes) ? lsNotes : [];
    if (safeIdbNotes.length > 0 && safeLsNotes.length === 0) {
      writeStorageJson(LS_NOTES_KEY, safeIdbNotes);
    } else if (safeLsNotes.length > 0 && safeIdbNotes.length === 0) {
      await writeAuthStoreRecord(IDB_NOTES_KEY, safeLsNotes);
    }

    const lsAudit = readStorageJson<AuditLogEntry[]>(LS_AUDIT_KEY, []);
    const safeIdbAudit = Array.isArray(idbAudit) ? idbAudit : [];
    const safeLsAudit = Array.isArray(lsAudit) ? lsAudit : [];
    if (safeIdbAudit.length > 0 && safeLsAudit.length === 0) {
      writeStorageJson(LS_AUDIT_KEY, safeIdbAudit);
    } else if (safeLsAudit.length > 0 && safeIdbAudit.length === 0) {
      await writeAuthStoreRecord(IDB_AUDIT_KEY, safeLsAudit);
    }
  } catch {
    // ignore hydration errors
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const out = new Uint8Array(new ArrayBuffer(Math.floor(clean.length / 2)));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPasswordPBKDF2(plain: string, saltHex?: string): Promise<string> {
  const saltBytes: Uint8Array<ArrayBuffer> = saltHex
    ? hexToBytes(saltHex)
    : crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const usedSaltHex = saltHex ?? bytesToHex(saltBytes);
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(plain),
      'PBKDF2',
      false,
      ['deriveBits'],
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: 100_000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256,
    );
    return `pbkdf2:${usedSaltHex}:${bytesToHex(new Uint8Array(derivedBits))}`;
  }
  throw new Error('Web Crypto API tidak tersedia pada peramban ini.');
}

async function verifyPasswordPBKDF2(plain: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  try {
    const recomputed = await hashPasswordPBKDF2(plain, saltHex);
    const recomputedHex = recomputed.split(':')[2] || '';
    return constantTimeEqualHex(expectedHex, recomputedHex);
  } catch {
    return false;
  }
}

export function saveServerSessionToken(token: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SS_SERVER_TOKEN_KEY, token);
    }
  } catch {
    // ignore
  }
}

export function readServerSessionToken(): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage.getItem(SS_SERVER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearServerSessionToken(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SS_SERVER_TOKEN_KEY);
    }
  } catch {
    // ignore
  }
}

function loadAccountsMap(): Record<string, BrowserAccountRecord> {
  const parsed = readStorageJson<Record<string, BrowserAccountRecord>>(LS_ACCOUNTS_KEY, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function saveAccountsMap(accounts: Record<string, BrowserAccountRecord>): void {
  writeStorageJson(LS_ACCOUNTS_KEY, accounts, IDB_ACCOUNTS_KEY);
}

function loadGroupsMap(): Record<string, string> {
  const parsed = readStorageJson<Record<string, string>>(LS_GROUPS_KEY, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
}

function saveGroupsMap(groups: Record<string, string>): void {
  writeStorageJson(LS_GROUPS_KEY, groups, IDB_GROUPS_KEY);
}

export function exportBrowserAccountsSnapshot(): {
  accounts: Record<string, BrowserAccountRecord>;
  studentGroups: Record<string, string>;
} {
  return {
    accounts: loadAccountsMap(),
    studentGroups: loadGroupsMap(),
  };
}

export function mergeFirestoreAccountsIntoBrowser(
  remoteAccounts: Record<string, BrowserAccountRecord>,
  remoteGroups: Record<string, string>,
): AuthStatus {
  const nextAccounts: Record<string, BrowserAccountRecord> = {};
  for (const [key, acc] of Object.entries(remoteAccounts)) {
    if (!acc || typeof acc !== 'object') continue;
    const uname = String(acc.username || key).trim().toLowerCase();
    if (!USERNAME_REGEX.test(uname) || !isValidUserRole(acc.role) || !acc.passwordHash) {
      continue;
    }
    nextAccounts[uname] = {
      uid: String(acc.uid || `local-${uname}`),
      username: uname,
      displayName: String(acc.displayName || uname).slice(0, 120),
      role: acc.role,
      ...(acc.jabatan ? {jabatan: String(acc.jabatan).slice(0, 120)} : {}),
      ...(acc.role === 'siswa' ? {groupId: normalizeGardenGroup(acc.groupId)} : {}),
      passwordHash: String(acc.passwordHash),
      createdAt: String(acc.createdAt || new Date().toISOString()),
      updatedAt: String(acc.updatedAt || new Date().toISOString()),
    };
  }
  if (Object.keys(nextAccounts).length > 0) {
    saveAccountsMap(nextAccounts);
  }

  const existingGroups = loadGroupsMap();
  const mergedGroups: Record<string, string> = {...existingGroups};
  for (const [k, v] of Object.entries(remoteGroups)) {
    if (isValidGardenGroup(v)) {
      mergedGroups[k.trim().toLowerCase()] = v;
    }
  }
  for (const acc of Object.values(nextAccounts)) {
    if (acc.role === 'siswa' && acc.groupId && !mergedGroups[acc.username]) {
      mergedGroups[acc.username] = acc.groupId;
    }
  }
  if (Object.keys(mergedGroups).length > 0) {
    saveGroupsMap(mergedGroups);
  }

  return getBrowserAuthStatus();
}

function resolveGroupForBrowserAccount(params: {
  role: UserRole;
  username?: string;
  uid?: string;
  explicitGroup?: string;
  groupsMap: Record<string, string>;
}): GardenGroup | undefined {
  if (params.role !== 'siswa') return undefined;
  const byUsername = params.username ? params.groupsMap[params.username] : undefined;
  const byUid = params.uid ? params.groupsMap[params.uid] : undefined;
  return normalizeGardenGroup(byUsername || byUid || params.explicitGroup);
}

export function appendBrowserAuditLog(entry: {
  actorUid: string;
  actorUsername?: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  category: AuditLogCategory;
  target: string;
  summary: string;
  emergency?: boolean;
}): AuditLogEntry {
  const existing = readStorageJson<AuditLogEntry[]>(LS_AUDIT_KEY, []);
  const safeList = Array.isArray(existing) ? existing : [];
  const record: AuditLogEntry = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    actorUid: entry.actorUid,
    ...(entry.actorUsername ? {actorUsername: entry.actorUsername} : {}),
    actorName: entry.actorName.slice(0, 120),
    actorRole: entry.actorRole,
    action: entry.action.slice(0, 80),
    category: entry.category,
    target: entry.target.slice(0, 140),
    summary: entry.summary.slice(0, 500),
    ...(entry.emergency ? {emergency: true} : {}),
  };
  const next = [record, ...safeList].slice(0, 500);
  writeStorageJson(LS_AUDIT_KEY, next, IDB_AUDIT_KEY);
  return record;
}

export function listBrowserAuditLogs(): AuditLogEntry[] {
  const raw = readStorageJson<AuditLogEntry[]>(LS_AUDIT_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

export function listBrowserSupervisorNotes(): SupervisorNote[] {
  const raw = readStorageJson<SupervisorNote[]>(LS_NOTES_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

export function addBrowserSupervisorNote(
  actor: LocalAuthUser,
  input: {targetArea: string; content: string; noteType?: SupervisorNoteType},
): SupervisorNote[] {
  if (actor.role !== 'wakasek' && actor.role !== 'kepsek') {
    throw new Error(
      'Hanya Wakasek (catatan monitoring) dan Kepala Sekolah (arahan evaluasi) yang dapat menambahkan catatan pengawasan.',
    );
  }
  const expectedType: SupervisorNoteType = actor.role === 'wakasek' ? 'monitoring' : 'evaluasi';
  const content = String(input.content || '').trim().slice(0, 1000);
  if (content.length < 5) {
    throw new Error('Isi catatan minimal 5 karakter.');
  }
  const targetArea = String(input.targetArea || 'Program Kebun IRMA').trim().slice(0, 120);
  const note: SupervisorNote = {
    id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    noteType: expectedType,
    authorUid: actor.uid,
    authorName: actor.displayName,
    authorRole: actor.role,
    targetArea: targetArea || 'Program Kebun IRMA',
    content,
    createdAt: new Date().toISOString(),
  };
  const next = [note, ...listBrowserSupervisorNotes()].slice(0, 200);
  writeStorageJson(LS_NOTES_KEY, next, IDB_NOTES_KEY);

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: expectedType === 'monitoring' ? 'WAKASEK_MONITORING_NOTE' : 'KEPSEK_EVALUATION_NOTE',
    category: 'supervision',
    target: note.targetArea,
    summary: `${actor.displayName} menambahkan ${
      expectedType === 'monitoring' ? 'Catatan Monitoring' : 'Arahan Evaluasi'
    }: ${content.slice(0, 120)}`,
  });

  return next;
}

export function getBrowserAuthStatus(): AuthStatus {
  const accounts = loadAccountsMap();
  const configuredUsernames = Object.keys(accounts).sort();
  return {
    hasAccountsConfigured: configuredUsernames.length > 0,
    configuredUsernames,
    envConfiguredRoles: [],
    backendAvailable: false,
  };
}

export async function setupBrowserInitialPasswords(
  passwords: Record<UserRole, string>,
  membersPassword?: string,
  allowOverwrite = false,
  memberPasswords?: Record<string, string>,
): Promise<AuthStatus> {
  const existing = loadAccountsMap();
  if (!allowOverwrite && Object.keys(existing).length > 0) {
    throw new Error(
      'Akun peran sudah aktif di database. Gunakan akun Admin untuk menambah atau mereset password.',
    );
  }

  const rolesToSetup: UserRole[] = ['admin', 'pembina', 'wakasek', 'kepsek', 'siswa'];
  for (const r of rolesToSetup) {
    const pw = passwords[r];
    if (typeof pw !== 'string' || pw.length < 6 || pw.length > 128) {
      throw new Error(`Password untuk peran ${r} wajib minimal 6 karakter.`);
    }
  }

  if (memberPasswords) {
    for (let i = 0; i < OFFICIAL_IRMA_MEMBERS.length; i++) {
      const m = OFFICIAL_IRMA_MEMBERS[i];
      const mpw = memberPasswords[m.username];
      if (typeof mpw !== 'string' || mpw.length < 6 || mpw.length > 128) {
        throw new Error(
          `Password siswa ke-${i + 1} (${m.displayName}) wajib minimal 6 karakter (maksimal 128 karakter).`,
        );
      }
    }
  }

  const customMembersPassword =
    typeof membersPassword === 'string' && membersPassword.length > 0
      ? membersPassword
      : undefined;
  if (
    !memberPasswords &&
    customMembersPassword !== undefined &&
    (customMembersPassword.length < 6 || customMembersPassword.length > 128)
  ) {
    throw new Error(
      'Password awal 21 anggota siswa wajib minimal 6 karakter (maksimal 128 karakter).',
    );
  }

  const sharedMembersHash = memberPasswords
    ? null
    : await hashPasswordPBKDF2(customMembersPassword ?? passwords.siswa);
  const groupsMap = loadGroupsMap();
  const accounts: Record<string, BrowserAccountRecord> = {};
  const nowIso = new Date().toISOString();

  for (const r of rolesToSetup) {
    const profile = DEFAULT_ROLE_PROFILES[r];
    accounts[profile.username] = {
      uid: `local-${profile.username}`,
      username: profile.username,
      displayName: profile.displayName,
      role: profile.role,
      jabatan: profile.jabatan,
      ...(profile.groupId ? {groupId: profile.groupId} : {}),
      passwordHash: await hashPasswordPBKDF2(passwords[r]),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (profile.groupId) {
      groupsMap[profile.username] = profile.groupId;
    }
  }

  for (const member of OFFICIAL_IRMA_MEMBERS) {
    const resolvedGroup = normalizeGardenGroup(groupsMap[member.username] || member.groupId);
    const pwHash = memberPasswords
      ? await hashPasswordPBKDF2(memberPasswords[member.username])
      : sharedMembersHash!;
    accounts[member.username] = {
      uid: `local-${member.username}`,
      username: member.username,
      displayName: member.displayName,
      role: 'siswa',
      jabatan: member.jabatan,
      groupId: resolvedGroup,
      passwordHash: pwHash,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    groupsMap[member.username] = resolvedGroup;
  }

  saveAccountsMap(accounts);
  saveGroupsMap(groupsMap);

  appendBrowserAuditLog({
    actorUid: 'local-admin',
    actorUsername: 'admin',
    actorName: 'Admin Sistem KEMAS',
    actorRole: 'admin',
    action: 'INITIAL_AUTH_SETUP',
    category: 'auth',
    target: `5 akun peran + ${OFFICIAL_IRMA_MEMBERS.length} akun siswa`,
    summary: `Aktivasi awal kata sandi database untuk 5 akun peran utama dan seluruh ${OFFICIAL_IRMA_MEMBERS.length} akun anggota siswa (Senin–Jumat).`,
  });

  return getBrowserAuthStatus();
}

export async function loginBrowserWithPassword(
  rawUsername: string,
  password: string,
): Promise<LocalAuthUser> {
  const username = rawUsername.trim().toLowerCase();
  if (!USERNAME_REGEX.test(username) || !password) {
    throw new Error('Masukkan username (min. 3 karakter) dan password.');
  }
  const accounts = loadAccountsMap();
  const stored = accounts[username];
  if (!stored || !isValidUserRole(stored.role)) {
    throw new Error('Username atau password tidak sesuai.');
  }
  const valid = await verifyPasswordPBKDF2(password, stored.passwordHash);
  if (!valid) {
    throw new Error('Username atau password tidak sesuai.');
  }

  const groupsMap = loadGroupsMap();
  const resolvedGroup = resolveGroupForBrowserAccount({
    role: stored.role,
    username: stored.username,
    uid: stored.uid,
    explicitGroup: stored.groupId,
    groupsMap,
  });

  const user: LocalAuthUser = {
    uid: stored.uid,
    username: stored.username,
    displayName: stored.displayName,
    role: stored.role,
    ...(stored.jabatan ? {jabatan: stored.jabatan} : {}),
    ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
  };

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SS_BROWSER_USER_KEY, JSON.stringify({username: user.username}));
    }
  } catch {
    // ignore
  }

  return user;
}

export function restoreBrowserSession(): LocalAuthUser | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(SS_BROWSER_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {username?: string};
    const username = (parsed?.username || '').trim().toLowerCase();
    if (!username) return null;
    const accounts = loadAccountsMap();
    const stored = accounts[username];
    if (!stored || !isValidUserRole(stored.role)) return null;
    const groupsMap = loadGroupsMap();
    const resolvedGroup = resolveGroupForBrowserAccount({
      role: stored.role,
      username: stored.username,
      uid: stored.uid,
      explicitGroup: stored.groupId,
      groupsMap,
    });
    return {
      uid: stored.uid,
      username: stored.username,
      displayName: stored.displayName,
      role: stored.role,
      ...(stored.jabatan ? {jabatan: stored.jabatan} : {}),
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
    };
  } catch {
    return null;
  }
}

export function clearBrowserSession(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SS_BROWSER_USER_KEY);
    }
  } catch {
    // ignore
  }
}

export function listBrowserAccounts(): LocalAccountSummary[] {
  const accounts = loadAccountsMap();
  const groupsMap = loadGroupsMap();
  return Object.values(accounts)
    .map((acc) => {
      const grp = resolveGroupForBrowserAccount({
        role: acc.role,
        username: acc.username,
        uid: acc.uid,
        explicitGroup: acc.groupId,
        groupsMap,
      });
      return {
        username: acc.username,
        displayName: acc.displayName,
        role: acc.role,
        ...(acc.jabatan ? {jabatan: acc.jabatan} : {}),
        ...(grp ? {groupId: grp} : {}),
        source: 'local' as const,
        createdAt: acc.createdAt,
        updatedAt: acc.updatedAt,
      };
    })
    .sort((a, b) => a.username.localeCompare(b.username));
}

export async function upsertBrowserAccount(
  actor: LocalAuthUser,
  input: {
    username: string;
    displayName: string;
    role: UserRole;
    jabatan?: string;
    groupId?: string;
    password?: string;
  },
): Promise<void> {
  if (actor.role !== 'admin') {
    throw new Error('Hanya Admin Sistem yang dapat mengelola akun pengguna.');
  }
  const username = String(input.username || '').trim().toLowerCase();
  const displayName = String(input.displayName || '').trim().slice(0, 120);
  const jabatan = String(input.jabatan || '').trim().slice(0, 120);
  const password = typeof input.password === 'string' ? input.password : '';

  if (!USERNAME_REGEX.test(username)) {
    throw new Error(
      'Username hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung (3-40 karakter).',
    );
  }
  if (!isValidUserRole(input.role)) {
    throw new Error('Peran RBAC tidak valid.');
  }
  if (!displayName) {
    throw new Error('Nama pengguna wajib diisi.');
  }

  const accounts = loadAccountsMap();
  const existing = accounts[username];
  if (!existing && (password.length < 6 || password.length > 128)) {
    throw new Error('Password baru wajib minimal 6 karakter.');
  }
  if (password && (password.length < 6 || password.length > 128)) {
    throw new Error('Password wajib 6-128 karakter.');
  }
  if (actor.username === username && input.role !== 'admin') {
    throw new Error('Admin tidak dapat menurunkan perannya sendiri.');
  }

  const groupsMap = loadGroupsMap();
  const resolvedGroup =
    input.role === 'siswa'
      ? normalizeGardenGroup(input.groupId || groupsMap[username] || existing?.groupId)
      : undefined;

  const nowIso = new Date().toISOString();
  accounts[username] = {
    uid: existing?.uid || `local-${username}`,
    username,
    displayName,
    role: input.role,
    ...(jabatan ? {jabatan} : {}),
    ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
    passwordHash: password ? await hashPasswordPBKDF2(password) : existing!.passwordHash,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  saveAccountsMap(accounts);
  if (resolvedGroup) {
    groupsMap[username] = resolvedGroup;
    saveGroupsMap(groupsMap);
  }

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: existing ? 'ACCOUNT_UPDATED' : 'ACCOUNT_CREATED',
    category: 'rbac',
    target: `@${username} (${input.role})`,
    summary: `${existing ? 'Memperbarui' : 'Membuat'} akun @${username} sebagai ${input.role}${
      resolvedGroup ? ` · ${resolvedGroup}` : ''
    }${password ? ' (termasuk pembaruan password)' : ''}.`,
  });
}

export function deleteBrowserAccount(actor: LocalAuthUser, rawUsername: string): void {
  if (actor.role !== 'admin') {
    throw new Error('Hanya Admin Sistem yang dapat menghapus akun pengguna.');
  }
  const username = rawUsername.trim().toLowerCase();
  if (!username) {
    throw new Error('Username diperlukan.');
  }
  if (actor.username === username) {
    throw new Error('Admin tidak dapat menghapus akunnya sendiri yang sedang aktif.');
  }
  const accounts = loadAccountsMap();
  delete accounts[username];
  saveAccountsMap(accounts);

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'ACCOUNT_DELETED',
    category: 'rbac',
    target: `@${username}`,
    summary: `Menghapus akun login @${username}.`,
  });
}

export async function provisionBrowserMembers(
  actor: LocalAuthUser,
  initialPassword: string,
  overwriteExisting = false,
  memberPasswords?: Record<string, string>,
): Promise<{createdCount: number; updatedCount: number; skippedCount: number}> {
  if (actor.role !== 'admin') {
    throw new Error('Hanya Admin Sistem yang dapat mengaktivasi akun seluruh anggota piket.');
  }
  if (memberPasswords) {
    for (let i = 0; i < OFFICIAL_IRMA_MEMBERS.length; i++) {
      const m = OFFICIAL_IRMA_MEMBERS[i];
      const mpw = memberPasswords[m.username];
      if (typeof mpw !== 'string' || mpw.length < 6 || mpw.length > 128) {
        throw new Error(
          `Password siswa ke-${i + 1} (${m.displayName}) wajib minimal 6 karakter (maksimal 128 karakter).`,
        );
      }
    }
  } else if (initialPassword.length < 6 || initialPassword.length > 128) {
    throw new Error('Password awal massal wajib minimal 6 karakter (maksimal 128 karakter).');
  }

  const accounts = loadAccountsMap();
  const groupsMap = loadGroupsMap();
  const nowIso = new Date().toISOString();
  const sharedHash = memberPasswords ? null : await hashPasswordPBKDF2(initialPassword);
  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const member of OFFICIAL_IRMA_MEMBERS) {
    const existing = accounts[member.username];
    const resolvedGroup = normalizeGardenGroup(groupsMap[member.username] || member.groupId);
    if (existing && !overwriteExisting) {
      skippedCount += 1;
      continue;
    }
    const passwordHash = memberPasswords
      ? await hashPasswordPBKDF2(memberPasswords[member.username])
      : sharedHash!;
    accounts[member.username] = {
      uid: existing?.uid || `local-${member.username}`,
      username: member.username,
      displayName: existing?.displayName || member.displayName,
      role: 'siswa',
      jabatan: existing?.jabatan || member.jabatan,
      groupId: resolvedGroup,
      passwordHash,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    groupsMap[member.username] = resolvedGroup;
    if (existing) {
      updatedCount += 1;
    } else {
      createdCount += 1;
    }
  }

  saveAccountsMap(accounts);
  saveGroupsMap(groupsMap);

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'MEMBER_ACCOUNTS_PROVISIONED',
    category: 'rbac',
    target: `${OFFICIAL_IRMA_MEMBERS.length} anggota IRMA`,
    summary: `Aktivasi massal akun 21 anggota piket (Senin–Jumat): ${createdCount} dibuat, ${updatedCount} diperbarui, ${skippedCount} dilewati.`,
  });

  return {createdCount, updatedCount, skippedCount};
}

export function listBrowserStudentGroups(state: GardenState): StudentGroupDirectoryEntry[] {
  const accounts = loadAccountsMap();
  const groupsMap = loadGroupsMap();
  const todayIso = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jakarta'}).format(new Date());

  const computeStats = (params: {uid?: string; username?: string; displayName: string}) => {
    const normName = normalizeMemberName(params.displayName);
    const localUid = params.username ? `local-${params.username}` : undefined;
    const matched = state.journals.filter((j) => {
      if (params.uid && j.authorUid === params.uid) return true;
      if (localUid && j.authorUid === localUid) return true;
      if (j.recorderName && normName && normalizeMemberName(j.recorderName) === normName) {
        return true;
      }
      if (
        Array.isArray(j.petugas) &&
        normName &&
        j.petugas.some((p) => normalizeMemberName(p) === normName)
      ) {
        return true;
      }
      return false;
    });
    const todayJournals = matched.filter((j) => j.date === todayIso);
    const sortedDates = matched.map((j) => j.date).filter(Boolean).sort();
    return {
      totalJournals: matched.length,
      todayLogged: todayJournals.length > 0,
      todayParafed: todayJournals.some((j) =>
        Boolean(j.supervisorInitials && j.supervisorInitials.trim()),
      ),
      lastJournalDate: sortedDates[sortedDates.length - 1],
    };
  };

  const byKey = new Map<string, StudentGroupDirectoryEntry>();

  for (const member of OFFICIAL_IRMA_MEMBERS) {
    const acc = accounts[member.username];
    const grp = resolveGroupForBrowserAccount({
      role: 'siswa',
      username: member.username,
      uid: acc?.uid || `local-${member.username}`,
      explicitGroup: acc?.groupId || member.groupId,
      groupsMap,
    })!;
    const stats = computeStats({
      uid: acc?.uid || `local-${member.username}`,
      username: member.username,
      displayName: acc?.displayName || member.displayName,
    });
    byKey.set(member.username, {
      key: member.username,
      username: member.username,
      displayName: acc?.displayName || member.displayName,
      jabatan: acc?.jabatan || member.jabatan,
      groupId: grp,
      picketDay: groupIdToPicketDay(grp) || member.picketDay,
      source: acc ? 'local' : 'roster',
      accountActive: Boolean(acc),
      ...stats,
    });
  }

  for (const acc of Object.values(accounts)) {
    if (acc.role === 'siswa' && !byKey.has(acc.username)) {
      const grp = resolveGroupForBrowserAccount({
        role: 'siswa',
        username: acc.username,
        uid: acc.uid,
        explicitGroup: acc.groupId,
        groupsMap,
      })!;
      const stats = computeStats({
        uid: acc.uid,
        username: acc.username,
        displayName: acc.displayName,
      });
      byKey.set(acc.username, {
        key: acc.username,
        username: acc.username,
        displayName: acc.displayName,
        jabatan: acc.jabatan,
        groupId: grp,
        picketDay: groupIdToPicketDay(grp),
        source: 'local',
        accountActive: true,
        ...stats,
      });
    }
  }

  return Array.from(byKey.values());
}

export function assignBrowserStudentGroup(
  actor: LocalAuthUser,
  rawKey: string,
  groupId: GardenGroup,
): void {
  if (actor.role !== 'pembina') {
    throw new Error(
      'Pemisahan kewenangan: Pengelolaan kelompok piket siswa hanya dapat dilakukan oleh Pembina.',
    );
  }
  const key = rawKey.trim().toLowerCase();
  if (!key) throw new Error('Identitas siswa wajib dipilih.');
  if (!isValidGardenGroup(groupId)) throw new Error('Kelompok kebun tidak valid.');

  const accounts = loadAccountsMap();
  const groupsMap = loadGroupsMap();
  const localAcc = accounts[key];
  const rosterMember = OFFICIAL_IRMA_MEMBERS.find((m) => m.username === key);
  if (!localAcc && !rosterMember) {
    throw new Error('Akun atau anggota siswa tidak ditemukan.');
  }
  if (localAcc && localAcc.role !== 'siswa') {
    throw new Error('Hanya akun dengan peran Siswa yang memiliki kelompok piket.');
  }

  const storageKey = localAcc ? localAcc.username : rosterMember!.username;
  groupsMap[storageKey] = groupId;
  saveGroupsMap(groupsMap);

  if (localAcc) {
    localAcc.groupId = groupId;
    localAcc.updatedAt = new Date().toISOString();
    saveAccountsMap(accounts);
  }

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'STUDENT_GROUP_ASSIGNED',
    category: 'operational',
    target: storageKey,
    summary: `Pembina menetapkan ${
      localAcc?.displayName || rosterMember?.displayName || storageKey
    } (${storageKey}) ke ${groupId}.`,
  });
}

export function exportBrowserBackup(
  actor: LocalAuthUser,
  state: GardenState,
): Record<string, unknown> {
  if (actor.role !== 'admin') {
    throw new Error('Hanya Admin Sistem yang dapat mengekspor cadangan teknis.');
  }
  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'ADMIN_BACKUP_EXPORT',
    category: 'system_recovery',
    target: 'kemas-system-backup',
    summary: `Admin ${actor.displayName} mengekspor cadangan (backup) penuh data sistem.`,
  });

  return {
    format: 'kemas-backup-v1',
    exportedAt: new Date().toISOString(),
    exportedBy: actor.username || actor.uid,
    gardenState: stripDummyRecords(state),
    accounts: loadAccountsMap(),
    studentGroups: loadGroupsMap(),
    supervisorNotes: listBrowserSupervisorNotes(),
  };
}

export function restoreBrowserBackup(
  actor: LocalAuthUser,
  rawReason: string,
  backup: unknown,
): {state: GardenState; notes: SupervisorNote[]} {
  if (actor.role !== 'admin') {
    throw new Error('Hanya Admin Sistem yang dapat menjalankan pemulihan teknis darurat.');
  }
  const reason = String(rawReason || '').trim().slice(0, 400);
  if (reason.length < 10) {
    throw new Error(
      'Alasan keadaan darurat wajib diisi secara jelas (minimal 10 karakter) sebelum pemulihan teknis dilakukan.',
    );
  }

  const parsed = backup as {
    gardenState?: GardenState;
    accounts?: Record<string, BrowserAccountRecord>;
    studentGroups?: Record<string, string>;
    supervisorNotes?: SupervisorNote[];
  };
  const incomingGarden = parsed?.gardenState;
  if (
    !incomingGarden ||
    !Array.isArray(incomingGarden.plants) ||
    !Array.isArray(incomingGarden.journals)
  ) {
    throw new Error('Berkas backup tidak valid: pastikan berisi objek gardenState lengkap.');
  }

  const nextState = stripDummyRecords({
    ...incomingGarden,
    picketSchedule: structuredClone(INITIAL_GARDEN_STATE.picketSchedule),
    updatedAt: new Date().toISOString(),
  });

  if (parsed.accounts && typeof parsed.accounts === 'object' && !Array.isArray(parsed.accounts)) {
    saveAccountsMap(parsed.accounts);
  }
  if (
    parsed.studentGroups &&
    typeof parsed.studentGroups === 'object' &&
    !Array.isArray(parsed.studentGroups)
  ) {
    saveGroupsMap(parsed.studentGroups);
  }
  const nextNotes = Array.isArray(parsed.supervisorNotes)
    ? parsed.supervisorNotes.slice(0, 200)
    : listBrowserSupervisorNotes();
  if (Array.isArray(parsed.supervisorNotes)) {
    writeStorageJson(LS_NOTES_KEY, nextNotes, IDB_NOTES_KEY);
  }

  appendBrowserAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'EMERGENCY_TECHNICAL_RESTORE',
    category: 'system_recovery',
    target: 'gardenState',
    summary: `PEMULIHAN DARURAT oleh Admin (${actor.displayName}): ${reason}`,
    emergency: true,
  });

  return {state: nextState, notes: nextNotes};
}

export function restoreBrowserFromBackupFile(backup: unknown): {
  state?: GardenState;
  notes?: SupervisorNote[];
  accounts: Record<string, BrowserAccountRecord>;
  studentGroups: Record<string, string>;
  authStatus: AuthStatus;
} {
  const parsed = backup as {
    gardenState?: GardenState;
    accounts?: Record<string, BrowserAccountRecord>;
    studentGroups?: Record<string, string>;
    supervisorNotes?: SupervisorNote[];
  };

  const incomingAccounts = parsed?.accounts;
  if (!incomingAccounts || typeof incomingAccounts !== 'object' || Array.isArray(incomingAccounts)) {
    throw new Error('Berkas backup tidak berisi daftar akun database (accounts).');
  }

  const sanitizedAccounts: Record<string, BrowserAccountRecord> = {};
  for (const [key, acc] of Object.entries(incomingAccounts)) {
    if (!acc || typeof acc !== 'object') continue;
    const uname = String(acc.username || key).trim().toLowerCase();
    if (!USERNAME_REGEX.test(uname) || !isValidUserRole(acc.role) || !acc.passwordHash) {
      continue;
    }
    sanitizedAccounts[uname] = {
      uid: String(acc.uid || `local-${uname}`),
      username: uname,
      displayName: String(acc.displayName || uname).slice(0, 120),
      role: acc.role,
      ...(acc.jabatan ? {jabatan: String(acc.jabatan).slice(0, 120)} : {}),
      ...(acc.role === 'siswa' ? {groupId: normalizeGardenGroup(acc.groupId)} : {}),
      passwordHash: String(acc.passwordHash),
      createdAt: String(acc.createdAt || new Date().toISOString()),
      updatedAt: String(acc.updatedAt || new Date().toISOString()),
    };
  }

  if (Object.keys(sanitizedAccounts).length === 0) {
    throw new Error('Berkas backup tidak memiliki akun aktif yang valid untuk dipulihkan.');
  }

  const sanitizedGroups: Record<string, string> = {};
  if (
    parsed.studentGroups &&
    typeof parsed.studentGroups === 'object' &&
    !Array.isArray(parsed.studentGroups)
  ) {
    for (const [k, v] of Object.entries(parsed.studentGroups)) {
      if (isValidGardenGroup(v)) {
        sanitizedGroups[k.trim().toLowerCase()] = v;
      }
    }
  }
  for (const acc of Object.values(sanitizedAccounts)) {
    if (acc.role === 'siswa' && acc.groupId && !sanitizedGroups[acc.username]) {
      sanitizedGroups[acc.username] = acc.groupId;
    }
  }

  saveAccountsMap(sanitizedAccounts);
  saveGroupsMap(sanitizedGroups);

  let nextNotes: SupervisorNote[] | undefined;
  if (Array.isArray(parsed.supervisorNotes)) {
    nextNotes = parsed.supervisorNotes.slice(0, 200);
    writeStorageJson(LS_NOTES_KEY, nextNotes, IDB_NOTES_KEY);
  }

  let nextState: GardenState | undefined;
  if (
    parsed.gardenState &&
    Array.isArray(parsed.gardenState.plants) &&
    Array.isArray(parsed.gardenState.journals)
  ) {
    nextState = stripDummyRecords({
      ...parsed.gardenState,
      picketSchedule: structuredClone(INITIAL_GARDEN_STATE.picketSchedule),
      updatedAt: new Date().toISOString(),
    });
  }

  return {
    ...(nextState ? {state: nextState} : {}),
    ...(nextNotes ? {notes: nextNotes} : {}),
    accounts: sanitizedAccounts,
    studentGroups: sanitizedGroups,
    authStatus: getBrowserAuthStatus(),
  };
}
