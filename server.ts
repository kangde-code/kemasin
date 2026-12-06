import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import firebaseConfig from './firebase-applet-config.json' with {type: 'json'};
import {INITIAL_GARDEN_STATE} from './src/data/seedData.ts';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  canApplyServerMutation,
  DEFAULT_STUDENT_GROUP,
  isValidGardenGroup,
  isValidUserRole,
  normalizeGardenGroup,
} from './src/lib/rbac.ts';
import {
  groupIdToPicketDay,
  normalizeMemberName,
  OFFICIAL_IRMA_MEMBERS,
} from './src/lib/memberRoster.ts';
import {
  mergeGardenStates,
  stripDummyRecords,
  type DeletedRecordMap,
} from './src/lib/stateMerge.ts';
import type {
  AuditLogCategory,
  AuditLogEntry,
  AuthStatus,
  CareTaskReminder,
  CycleReflection,
  DailyJournalEntry,
  FinanceRecord,
  GardenState,
  HarvestRecord,
  LocalAccountSummary,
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
} from './src/types/garden.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.data');
const DB_FILE = path.join(DATA_DIR, 'irma-garden-db.json');
const RBAC_FILE = path.join(DATA_DIR, 'rbac-roles.json');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'rbac-accounts.json');
const AUDIT_LOG_FILE = path.join(DATA_DIR, 'audit-logs.json');
const SUPERVISOR_NOTES_FILE = path.join(DATA_DIR, 'supervisor-notes.json');
const STUDENT_GROUPS_FILE = path.join(DATA_DIR, 'student-groups.json');
const DELETED_PLANTS_FILE = path.join(DATA_DIR, 'deleted-plants.json');

interface RbacStore {
  userRoles: Record<string, UserRoleRecord>;
  invites: Record<string, RoleInviteRecord>;
}

interface LocalAccountRecord {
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

interface AccountsStore {
  accounts: Record<string, LocalAccountRecord>;
}

interface VerifiedCaller {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
  authMode: 'google' | 'password';
}

const SESSION_SECRET =
  process.env.KEMAS_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const revokedSessionIds = new Set<string>();

const DEFAULT_ROLE_PROFILES: Record<
  UserRole,
  {
    username: string;
    displayName: string;
    role: UserRole;
    jabatan: string;
    groupId?: string;
    envKey: string;
  }
> = {
  admin: {
    username: 'admin',
    displayName: 'Admin Sistem KEMAS',
    role: 'admin',
    jabatan: 'Administrator Teknis Aplikasi',
    envKey: 'KEMAS_ADMIN_PASSWORD',
  },
  pembina: {
    username: 'pembina',
    displayName: 'Pembina Ekskul IRMA',
    role: 'pembina',
    jabatan: 'Penanggung Jawab Operasional Kebun',
    envKey: 'KEMAS_PEMBINA_PASSWORD',
  },
  wakasek: {
    username: 'wakasek',
    displayName: 'Wakasek Kesiswaan',
    role: 'wakasek',
    jabatan: 'Pengawas Program',
    envKey: 'KEMAS_WAKASEK_PASSWORD',
  },
  kepsek: {
    username: 'kepsek',
    displayName: 'Kepala Sekolah',
    role: 'kepsek',
    jabatan: 'Evaluator & Pengambil Kebijakan',
    envKey: 'KEMAS_KEPSEK_PASSWORD',
  },
  siswa: {
    username: 'siswa',
    displayName: 'Siswa Piket IRMA',
    role: 'siswa',
    jabatan: 'Pelaksana & Pencatat Kelompok',
    groupId: DEFAULT_STUDENT_GROUP,
    envKey: 'KEMAS_SISWA_PASSWORD',
  },
};

const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;

function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(plain: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const expectedBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(plain, salt, 64);
    if (expectedBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, derivedBuf);
  } catch {
    return false;
  }
}

function verifyConstantTimePlain(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function loadAccountsStore(): AccountsStore {
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf-8')) as AccountsStore;
      if (parsed && parsed.accounts && typeof parsed.accounts === 'object') {
        return {accounts: parsed.accounts};
      }
    }
  } catch (err) {
    console.warn('Accounts store read fallback:', err);
  }
  return {accounts: {}};
}

function saveAccountsStore(store: AccountsStore): void {
  try {
    fs.mkdirSync(DATA_DIR, {recursive: true});
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Accounts store disk write skipped:', err);
  }
}

let accountsStore: AccountsStore = loadAccountsStore();

function loadJsonArrayFile<T>(filePath: string): T[] {
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (Array.isArray(parsed)) return parsed as T[];
    }
  } catch (err) {
    console.warn(`Read fallback for ${path.basename(filePath)}:`, err);
  }
  return [];
}

function saveJsonFile(filePath: string, data: unknown): void {
  try {
    fs.mkdirSync(DATA_DIR, {recursive: true});
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.warn(`Disk write skipped for ${path.basename(filePath)}:`, err);
  }
}

function loadStudentGroupsMap(): Record<string, string> {
  try {
    if (fs.existsSync(STUDENT_GROUPS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STUDENT_GROUPS_FILE, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
    }
  } catch (err) {
    console.warn('Student groups map read fallback:', err);
  }
  return {};
}

let auditLogsStore: AuditLogEntry[] = loadJsonArrayFile<AuditLogEntry>(AUDIT_LOG_FILE);
let supervisorNotesStore: SupervisorNote[] = loadJsonArrayFile<SupervisorNote>(SUPERVISOR_NOTES_FILE);
let studentGroupsMap: Record<string, string> = loadStudentGroupsMap();
let deletedPlantIdsStore: string[] = loadJsonArrayFile<string>(DELETED_PLANTS_FILE);

function appendAuditLog(entry: {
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
  const record: AuditLogEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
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
  auditLogsStore = [record, ...auditLogsStore].slice(0, 500);
  saveJsonFile(AUDIT_LOG_FILE, auditLogsStore);
  return record;
}

function resolveStudentGroupForIdentity(params: {
  role: UserRole;
  username?: string;
  uid?: string;
  explicitGroup?: string;
}): string | undefined {
  if (params.role !== 'siswa') return undefined;
  const byUsername = params.username ? studentGroupsMap[params.username] : undefined;
  const byUid = params.uid ? studentGroupsMap[params.uid] : undefined;
  const candidate = byUsername || byUid || params.explicitGroup;
  return normalizeGardenGroup(candidate);
}

function getEnvConfiguredRoles(): UserRole[] {
  return (Object.keys(DEFAULT_ROLE_PROFILES) as UserRole[]).filter((r) => {
    const val = process.env[DEFAULT_ROLE_PROFILES[r].envKey];
    return typeof val === 'string' && val.trim().length > 0;
  });
}

function getAuthStatusSnapshot(): AuthStatus {
  const envConfiguredRoles = getEnvConfiguredRoles();
  const usernameSet = new Set<string>(Object.keys(accountsStore.accounts));
  for (const r of envConfiguredRoles) {
    usernameSet.add(DEFAULT_ROLE_PROFILES[r].username);
  }
  const memberEnvPass = process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD;
  if (typeof memberEnvPass === 'string' && memberEnvPass.trim().length > 0) {
    for (const m of OFFICIAL_IRMA_MEMBERS) {
      usernameSet.add(m.username);
    }
  }
  const configuredUsernames = Array.from(usernameSet).sort();
  return {
    hasAccountsConfigured: configuredUsernames.length > 0,
    configuredUsernames,
    envConfiguredRoles,
  };
}

function encodeBase64Url(buf: Buffer | string): string {
  const raw = typeof buf === 'string' ? Buffer.from(buf, 'utf8') : buf;
  return raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signLocalSessionToken(account: {
  uid: string;
  username: string;
  role: UserRole;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    uid: account.uid,
    username: account.username,
    role: account.role,
    jti: crypto.randomBytes(12).toString('hex'),
    iat: nowSec,
    exp: nowSec + 60 * 60 * 24,
  };
  const payloadB64 = encodeBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest();
  return `kemas.${payloadB64}.${encodeBase64Url(sig)}`;
}

function resolveCurrentAccountByUsername(username: string): {
  uid: string;
  username: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
} | null {
  const clean = username.trim().toLowerCase();
  const stored = accountsStore.accounts[clean];
  if (stored && isValidUserRole(stored.role)) {
    const resolvedGroup = resolveStudentGroupForIdentity({
      role: stored.role,
      username: stored.username,
      uid: stored.uid,
      explicitGroup: stored.groupId,
    });
    return {
      uid: stored.uid,
      username: stored.username,
      displayName: stored.displayName,
      role: stored.role,
      jabatan: stored.jabatan,
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
    };
  }
  const defaultMatch = (Object.values(DEFAULT_ROLE_PROFILES) as Array<
    (typeof DEFAULT_ROLE_PROFILES)[UserRole]
  >).find((p) => p.username === clean);
  if (defaultMatch) {
    const envPass = process.env[defaultMatch.envKey];
    if (typeof envPass === 'string' && envPass.trim().length > 0) {
      const resolvedGroup = resolveStudentGroupForIdentity({
        role: defaultMatch.role,
        username: defaultMatch.username,
        uid: `local-${defaultMatch.username}`,
        explicitGroup: defaultMatch.groupId,
      });
      return {
        uid: `local-${defaultMatch.username}`,
        username: defaultMatch.username,
        displayName: defaultMatch.displayName,
        role: defaultMatch.role,
        jabatan: defaultMatch.jabatan,
        ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      };
    }
  }
  const rosterMatch = OFFICIAL_IRMA_MEMBERS.find((m) => m.username === clean);
  if (rosterMatch) {
    const memberEnvPass = process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD;
    if (typeof memberEnvPass === 'string' && memberEnvPass.trim().length > 0) {
      const resolvedGroup = resolveStudentGroupForIdentity({
        role: 'siswa',
        username: rosterMatch.username,
        uid: `local-${rosterMatch.username}`,
        explicitGroup: rosterMatch.groupId,
      });
      return {
        uid: `local-${rosterMatch.username}`,
        username: rosterMatch.username,
        displayName: rosterMatch.displayName,
        role: 'siswa',
        jabatan: rosterMatch.jabatan,
        ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      };
    }
  }
  return null;
}

function verifyLocalSessionToken(token: string): VerifiedCaller | null {
  try {
    if (!token.startsWith('kemas.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payloadB64, sigB64] = parts;
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest();
    const providedSig = decodeBase64Url(sigB64);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
      uid?: string;
      username?: string;
      role?: string;
      jti?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !payload.username ||
      !payload.jti ||
      revokedSessionIds.has(payload.jti) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }

    const activeAccount = resolveCurrentAccountByUsername(payload.username);
    if (!activeAccount) return null;
    return {
      uid: activeAccount.uid,
      email: '',
      username: activeAccount.username,
      displayName: activeAccount.displayName,
      role: activeAccount.role,
      jabatan: activeAccount.jabatan,
      ...(activeAccount.groupId ? {groupId: activeAccount.groupId} : {}),
      authMode: 'password',
    };
  } catch {
    return null;
  }
}

const loginAttemptMap = new Map<string, {count: number; resetAt: number}>();
function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttemptMap.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttemptMap.set(ip, {count: 1, resetAt: now + 5 * 60 * 1000});
    return true;
  }
  if (entry.count >= 20) {
    return false;
  }
  entry.count += 1;
  return true;
}

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

function decodeBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsExpiresAt > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Gagal mengambil sertifikat verifikasi Firebase.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

async function verifyFirebaseIdToken(
  token: string,
): Promise<{uid: string; email: string; displayName: string} | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(decodeBase64Url(headerB64).toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIss = `https://securetoken.google.com/${firebaseConfig.projectId}`;
    if (
      payload.aud !== firebaseConfig.projectId ||
      payload.iss !== expectedIss ||
      !payload.sub ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec ||
      payload.email_verified !== true ||
      typeof payload.email !== 'string' ||
      !payload.email.includes('@')
    ) {
      return null;
    }

    let certs = await getFirebasePublicCerts(false);
    let cert = certs[header.kid];
    if (!cert) {
      certs = await getFirebasePublicCerts(true);
      cert = certs[header.kid];
    }
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(cert, decodeBase64Url(sigB64));
    if (!signatureValid) return null;

    return {
      uid: payload.sub,
      email: payload.email.trim().toLowerCase(),
      displayName: (payload.name || payload.email.split('@')[0] || 'Pengguna').slice(0, 120),
    };
  } catch {
    return null;
  }
}

function loadRbacStore(): RbacStore {
  try {
    if (fs.existsSync(RBAC_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(RBAC_FILE, 'utf-8')) as RbacStore;
      if (parsed && typeof parsed === 'object') {
        return {
          userRoles: parsed.userRoles && typeof parsed.userRoles === 'object' ? parsed.userRoles : {},
          invites: parsed.invites && typeof parsed.invites === 'object' ? parsed.invites : {},
        };
      }
    }
  } catch (err) {
    console.warn('RBAC store read fallback:', err);
  }
  return {userRoles: {}, invites: {}};
}

function saveRbacStore(store: RbacStore): void {
  try {
    fs.mkdirSync(DATA_DIR, {recursive: true});
    fs.writeFileSync(RBAC_FILE, JSON.stringify(store, null, 2), 'utf-8');
  } catch (err) {
    console.warn('RBAC store disk write skipped:', err);
  }
}

let rbacStore: RbacStore = loadRbacStore();

function resolveOrProvisionCallerRole(identity: {
  uid: string;
  email: string;
  displayName: string;
}): VerifiedCaller {
  const emailLower = identity.email.toLowerCase();
  const nowIso = new Date().toISOString();

  if (emailLower === BOOTSTRAP_ADMIN_EMAIL) {
    const record: UserRoleRecord = {
      uid: identity.uid,
      displayName: rbacStore.userRoles[identity.uid]?.displayName || identity.displayName,
      role: 'admin',
      jabatan: 'Administrator Teknis Aplikasi',
      assignedByUid: identity.uid,
      createdAt: rbacStore.userRoles[identity.uid]?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    rbacStore.userRoles[identity.uid] = record;
    saveRbacStore(rbacStore);
    return {...identity, role: 'admin', jabatan: record.jabatan, authMode: 'google'};
  }

  const existingRole = rbacStore.userRoles[identity.uid];
  if (existingRole && isValidUserRole(existingRole.role)) {
    const resolvedGroup = resolveStudentGroupForIdentity({
      role: existingRole.role,
      uid: identity.uid,
      explicitGroup: existingRole.groupId,
    });
    return {
      ...identity,
      role: existingRole.role,
      jabatan: existingRole.jabatan,
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      authMode: 'google',
    };
  }

  const invite = rbacStore.invites[emailLower];
  const resolvedRole: UserRole = invite && isValidUserRole(invite.role) ? invite.role : 'siswa';
  const resolvedGroup = resolveStudentGroupForIdentity({
    role: resolvedRole,
    uid: identity.uid,
    explicitGroup: invite?.groupId,
  });
  rbacStore.userRoles[identity.uid] = {
    uid: identity.uid,
    displayName: invite?.displayName || identity.displayName,
    role: resolvedRole,
    ...(invite?.jabatan ? {jabatan: invite.jabatan} : {}),
    ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
    assignedByUid: invite?.assignedByUid || identity.uid,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  saveRbacStore(rbacStore);
  return {
    ...identity,
    role: resolvedRole,
    jabatan: invite?.jabatan,
    ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
    authMode: 'google',
  };
}

async function authenticateRequest(req: express.Request): Promise<VerifiedCaller | null> {
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  if (token.startsWith('kemas.')) {
    return verifyLocalSessionToken(token);
  }
  const identity = await verifyFirebaseIdToken(token);
  if (!identity) return null;
  return resolveOrProvisionCallerRole(identity);
}

function loadDatabase(): GardenState {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as GardenState;
      if (parsed && Array.isArray(parsed.plants) && Array.isArray(parsed.journals)) {
        const sanitized = stripDummyRecords(
          {
            ...parsed,
            picketSchedule: structuredClone(INITIAL_GARDEN_STATE.picketSchedule),
          },
          {
            plants: deletedPlantIdsStore,
            journals: [],
            harvests: [],
            finances: [],
            photos: [],
            weeklyReports: [],
          },
        );
        return sanitized;
      }
    }
  } catch (err) {
    console.warn('Database read fallback to seed:', err);
  }
  return structuredClone(INITIAL_GARDEN_STATE);
}

function saveDatabase(state: GardenState): void {
  try {
    fs.mkdirSync(DATA_DIR, {recursive: true});
    fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Database disk write skipped (using memory):', err);
  }
}

let gardenState: GardenState = loadDatabase();

function upsertById<T extends {id: string}>(list: T[], item: T, prepend = false): T[] {
  const exists = list.some((entry) => entry.id === item.id);
  if (exists) {
    return list.map((entry) => (entry.id === item.id ? item : entry));
  }
  return prepend ? [item, ...list] : [...list, item];
}

function isRecordVisibleToStudent(
  record: {groupId?: string; authorUid?: string},
  callerGroupId: string,
  callerUid: string,
): boolean {
  if (record.groupId) {
    return record.groupId === callerGroupId;
  }
  if (record.authorUid && record.authorUid !== callerUid) {
    return false;
  }
  return true;
}

function filterStateForCaller(state: GardenState, caller: VerifiedCaller): GardenState {
  if (caller.role !== 'siswa') {
    return state;
  }
  const callerGroup = normalizeGardenGroup(caller.groupId);
  return {
    ...state,
    journals: state.journals.filter((j) => isRecordVisibleToStudent(j, callerGroup, caller.uid)),
    photos: state.photos.filter((p) => isRecordVisibleToStudent(p, callerGroup, caller.uid)),
    harvests: state.harvests.filter((h) => isRecordVisibleToStudent(h, callerGroup, caller.uid)),
    weeklyReports: state.weeklyReports.filter((w) =>
      isRecordVisibleToStudent(w, callerGroup, caller.uid),
    ),
  };
}

function validateMutationForCaller(
  state: GardenState,
  caller: VerifiedCaller,
  mutation: SyncMutation,
): {allowed: boolean; reason?: string} {
  const baseCheck = canApplyServerMutation(caller.role, mutation.action, mutation.payload);
  if (!baseCheck.allowed) return baseCheck;

  if (mutation.action === 'DELETE_PLANT') {
    const payload = mutation.payload as {id?: string} | undefined;
    if (!payload?.id || typeof payload.id !== 'string' || !payload.id.trim()) {
      return {allowed: false, reason: 'ID tanaman wajib disertakan saat menghapus data tanaman.'};
    }
  }

  if (caller.role === 'siswa') {
    const callerGroup = normalizeGardenGroup(caller.groupId);
    if (mutation.action === 'ADD_JOURNAL') {
      const entry = mutation.payload as Partial<DailyJournalEntry> | undefined;
      if (entry?.groupId && entry.groupId !== callerGroup) {
        return {
          allowed: false,
          reason: `Siswa ${callerGroup} tidak dapat mencatat jurnal untuk kelompok lain (${entry.groupId}).`,
        };
      }
    }
    if (mutation.action === 'UPDATE_JOURNAL') {
      const entry = mutation.payload as Partial<DailyJournalEntry> | undefined;
      if (!entry?.id) {
        return {allowed: false, reason: 'ID jurnal wajib disertakan saat memperbaiki jurnal.'};
      }
      const existing = state.journals.find((j) => j.id === entry.id);
      if (!existing) {
        return {allowed: false, reason: 'Catatan jurnal tidak ditemukan di server.'};
      }
      if (existing.supervisorInitials && existing.supervisorInitials.trim().length > 0) {
        return {
          allowed: false,
          reason:
            'Jurnal ini sudah diverifikasi (diparaf) oleh Pembina sehingga terkunci dan tidak dapat diubah.',
        };
      }
      if (!isRecordVisibleToStudent(existing, callerGroup, caller.uid)) {
        return {
          allowed: false,
          reason: 'Siswa dilarang mengakses atau mengubah jurnal kelompok lain.',
        };
      }
      if (existing.authorUid && existing.authorUid !== caller.uid && existing.groupId !== callerGroup) {
        return {
          allowed: false,
          reason: 'Siswa hanya dapat memperbaiki jurnal milik kelompoknya sendiri.',
        };
      }
    }
    if (mutation.action === 'ADD_PHOTO') {
      const photo = mutation.payload as Partial<PhotoDocRecord> | undefined;
      if (photo?.groupId && photo.groupId !== callerGroup) {
        return {
          allowed: false,
          reason: 'Siswa tidak dapat mengunggah dokumentasi atas nama kelompok lain.',
        };
      }
    }
  }

  return {allowed: true};
}

function applyMutation(
  state: GardenState,
  mutation: SyncMutation,
  caller: VerifiedCaller,
): GardenState {
  const next = structuredClone(state);
  const callerRole = caller.role;
  const callerGroup = caller.role === 'siswa' ? normalizeGardenGroup(caller.groupId) : undefined;

  switch (mutation.action) {
    case 'ADD_JOURNAL': {
      const entry = mutation.payload as DailyJournalEntry;
      if (entry && entry.id) {
        const sanitizedEntry: DailyJournalEntry =
          callerRole === 'siswa'
            ? {
                ...entry,
                supervisorInitials: '',
                authorUid: caller.uid,
                groupId: callerGroup,
              }
            : entry;
        next.journals = upsertById(next.journals, sanitizedEntry, false).sort((a, b) =>
          a.date.localeCompare(b.date),
        );
      }
      break;
    }
    case 'UPDATE_JOURNAL': {
      const entry = mutation.payload as Partial<DailyJournalEntry>;
      if (entry && entry.id) {
        next.journals = next.journals.map((existing) => {
          if (existing.id !== entry.id) return existing;
          if (existing.supervisorInitials && existing.supervisorInitials.trim().length > 0) {
            return existing;
          }
          return {
            ...existing,
            stage: entry.stage ?? existing.stage,
            weather: entry.weather ?? existing.weather,
            activities: entry.activities ?? existing.activities,
            sample1Cm:
              typeof entry.sample1Cm === 'number' ? entry.sample1Cm : existing.sample1Cm,
            sample2Cm:
              typeof entry.sample2Cm === 'number' ? entry.sample2Cm : existing.sample2Cm,
            sample3Cm:
              typeof entry.sample3Cm === 'number' ? entry.sample3Cm : existing.sample3Cm,
            leafCount:
              typeof entry.leafCount === 'number' ? entry.leafCount : existing.leafCount,
            condition:
              typeof entry.condition === 'string' && entry.condition.trim()
                ? entry.condition.trim().slice(0, 240)
                : existing.condition,
            issueAndAction:
              typeof entry.issueAndAction === 'string'
                ? entry.issueAndAction.slice(0, 600)
                : existing.issueAndAction,
            documented:
              typeof entry.documented === 'boolean' ? entry.documented : existing.documented,
            recorderName: entry.recorderName ?? existing.recorderName,
            supervisorInitials: '',
            groupId: existing.groupId || callerGroup,
            authorUid: existing.authorUid || caller.uid,
          };
        });
      }
      break;
    }
    case 'DELETE_JOURNAL': {
      const payload = mutation.payload as {id?: string};
      if (payload?.id) {
        next.journals = next.journals.filter((j) => j.id !== payload.id);
      }
      break;
    }
    case 'TOGGLE_JOURNAL_PARAF': {
      const payload = mutation.payload as {id?: string; supervisorInitials?: string};
      if (payload?.id) {
        next.journals = next.journals.map((j) =>
          j.id === payload.id
            ? {...j, supervisorInitials: String(payload.supervisorInitials ?? '').slice(0, 16)}
            : j,
        );
      }
      break;
    }
    case 'TOGGLE_REMINDER': {
      const payload = mutation.payload as {id: string; completedToday: boolean; lastCompletedAt?: string};
      if (payload && payload.id) {
        next.careReminders = next.careReminders.map((r: CareTaskReminder) =>
          r.id === payload.id
            ? {
                ...r,
                completedToday: payload.completedToday,
                lastCompletedAt: payload.lastCompletedAt ?? r.lastCompletedAt,
              }
            : r,
        );
      }
      break;
    }
    case 'ADD_HARVEST': {
      const harvest = mutation.payload as HarvestRecord;
      if (harvest && harvest.id) {
        const stamped: HarvestRecord =
          callerRole === 'siswa'
            ? {...harvest, groupId: callerGroup, authorUid: caller.uid}
            : {...harvest, authorUid: harvest.authorUid || caller.uid};
        next.harvests = upsertById(next.harvests, stamped, true);
      }
      break;
    }
    case 'DELETE_HARVEST': {
      const payload = mutation.payload as {id?: string};
      if (payload?.id) {
        next.harvests = next.harvests.filter((h) => h.id !== payload.id);
      }
      break;
    }
    case 'ADD_FINANCE': {
      const fin = mutation.payload as FinanceRecord;
      if (fin && fin.id) {
        next.finances = upsertById(
          next.finances,
          {...fin, authorUid: fin.authorUid || caller.uid},
          false,
        );
      }
      break;
    }
    case 'DELETE_FINANCE': {
      const payload = mutation.payload as {id?: string};
      if (payload?.id) {
        next.finances = next.finances.filter((f) => f.id !== payload.id);
      }
      break;
    }
    case 'ADD_PHOTO': {
      const photo = mutation.payload as PhotoDocRecord;
      if (photo && photo.id) {
        const sanitizedPhoto: PhotoDocRecord =
          callerRole === 'siswa'
            ? {
                ...photo,
                verifiedByAdvisor: false,
                groupId: callerGroup,
                authorUid: caller.uid,
              }
            : photo;
        next.photos = upsertById(next.photos, sanitizedPhoto, true);
      }
      break;
    }
    case 'DELETE_PHOTO': {
      const payload = mutation.payload as {id?: string};
      if (payload?.id) {
        next.photos = next.photos.filter((p) => p.id !== payload.id);
      }
      break;
    }
    case 'TOGGLE_PHOTO_VERIFY': {
      const payload = mutation.payload as {id?: string; verifiedByAdvisor?: boolean};
      if (payload?.id) {
        next.photos = next.photos.map((p) =>
          p.id === payload.id ? {...p, verifiedByAdvisor: Boolean(payload.verifiedByAdvisor)} : p,
        );
      }
      break;
    }
    case 'ADD_PLANT': {
      const plant = mutation.payload as PlantProfile;
      if (plant && plant.id) {
        if (deletedPlantIdsStore.includes(plant.id)) {
          deletedPlantIdsStore = deletedPlantIdsStore.filter((id) => id !== plant.id);
          saveJsonFile(DELETED_PLANTS_FILE, deletedPlantIdsStore);
        }
        next.plants = upsertById(next.plants, plant, false);
      }
      break;
    }
    case 'DELETE_PLANT': {
      const payload = mutation.payload as {id?: string};
      const plantId = typeof payload?.id === 'string' ? payload.id.trim() : '';
      if (plantId) {
        next.plants = next.plants.filter((p) => p.id !== plantId);
        if (!deletedPlantIdsStore.includes(plantId)) {
          deletedPlantIdsStore = [...deletedPlantIdsStore, plantId].slice(-500);
          saveJsonFile(DELETED_PLANTS_FILE, deletedPlantIdsStore);
        }
      }
      break;
    }
    case 'LOG_WEEKLY_REPORT': {
      const report = mutation.payload as WeeklyReportLog;
      if (report && report.id) {
        const stamped: WeeklyReportLog =
          callerRole === 'siswa'
            ? {...report, groupId: callerGroup, authorUid: caller.uid}
            : {...report, authorUid: report.authorUid || caller.uid};
        next.weeklyReports = upsertById(next.weeklyReports, stamped, true);
      }
      break;
    }
    case 'DELETE_WEEKLY_REPORT': {
      const payload = mutation.payload as {id?: string};
      if (payload?.id) {
        next.weeklyReports = next.weeklyReports.filter((r) => r.id !== payload.id);
      }
      break;
    }
    case 'UPDATE_REFLECTION': {
      const reflection = mutation.payload as CycleReflection;
      if (reflection) {
        next.cycleReflection = reflection;
      }
      break;
    }
    case 'UPDATE_NOTIF_SETTINGS': {
      const settings = mutation.payload as NotificationSettings;
      if (settings) {
        next.notificationSettings = settings;
      }
      break;
    }
    case 'REPLACE_STATE': {
      const payload = mutation.payload as
        | GardenState
        | {state?: GardenState; deletedIds?: DeletedRecordMap};
      const incomingState =
        payload && 'state' in payload && payload.state ? payload.state : (payload as GardenState);
      const deletedIds = payload && 'deletedIds' in payload ? payload.deletedIds : undefined;
      if (incomingState && Array.isArray(incomingState.plants)) {
        const sanitizedIncoming: GardenState =
          callerRole === 'siswa'
            ? {
                ...incomingState,
                plants: next.plants,
                cycleReflection: next.cycleReflection,
                notificationSettings: next.notificationSettings,
                journals: [
                  ...next.journals.filter(
                    (ej) =>
                      !isRecordVisibleToStudent(ej, callerGroup!, caller.uid) ||
                      Boolean(ej.supervisorInitials),
                  ),
                  ...(incomingState.journals || [])
                    .filter((j) => isRecordVisibleToStudent(j, callerGroup!, caller.uid))
                    .map((j) => {
                      const existing = next.journals.find((ej) => ej.id === j.id);
                      if (existing?.supervisorInitials) return existing;
                      return {
                        ...j,
                        groupId: existing?.groupId || callerGroup,
                        authorUid: existing?.authorUid || caller.uid,
                        supervisorInitials: existing ? existing.supervisorInitials : '',
                      };
                    }),
                ],
                photos: [
                  ...next.photos.filter(
                    (ep) => !isRecordVisibleToStudent(ep, callerGroup!, caller.uid),
                  ),
                  ...(incomingState.photos || [])
                    .filter((p) => isRecordVisibleToStudent(p, callerGroup!, caller.uid))
                    .map((p) => {
                      const existing = next.photos.find((ep) => ep.id === p.id);
                      return {
                        ...p,
                        groupId: existing?.groupId || callerGroup,
                        authorUid: existing?.authorUid || caller.uid,
                        verifiedByAdvisor: existing ? existing.verifiedByAdvisor : false,
                      };
                    }),
                ],
                harvests: [
                  ...next.harvests.filter(
                    (eh) => !isRecordVisibleToStudent(eh, callerGroup!, caller.uid),
                  ),
                  ...(incomingState.harvests || [])
                    .filter((h) => isRecordVisibleToStudent(h, callerGroup!, caller.uid))
                    .map((h) => ({
                      ...h,
                      groupId: h.groupId || callerGroup,
                      authorUid: h.authorUid || caller.uid,
                    })),
                ],
                weeklyReports: [
                  ...next.weeklyReports.filter(
                    (ew) => !isRecordVisibleToStudent(ew, callerGroup!, caller.uid),
                  ),
                  ...(incomingState.weeklyReports || [])
                    .filter((w) => isRecordVisibleToStudent(w, callerGroup!, caller.uid))
                    .map((w) => ({
                      ...w,
                      groupId: w.groupId || callerGroup,
                      authorUid: w.authorUid || caller.uid,
                    })),
                ],
              }
            : {
                ...incomingState,
                // Pembina controls operational plants/schedules/reflections/verifications
                plants: callerRole === 'pembina' ? incomingState.plants : next.plants,
                journals: next.journals,
                photos: next.photos,
              };

        const effectiveDeletedIds: DeletedRecordMap = {
          plants: Array.from(
            new Set([
              ...deletedPlantIdsStore,
              ...(callerRole === 'pembina' && Array.isArray(deletedIds?.plants)
                ? deletedIds.plants
                : []),
            ]),
          ),
          journals: callerRole === 'pembina' && deletedIds ? deletedIds.journals : [],
          harvests: callerRole === 'pembina' && deletedIds ? deletedIds.harvests : [],
          finances: callerRole === 'pembina' && deletedIds ? deletedIds.finances : [],
          photos: callerRole === 'pembina' && deletedIds ? deletedIds.photos : [],
          weeklyReports: callerRole === 'pembina' && deletedIds ? deletedIds.weeklyReports : [],
        };

        const merged = mergeGardenStates(
          sanitizedIncoming,
          next,
          effectiveDeletedIds,
          structuredClone(INITIAL_GARDEN_STATE.picketSchedule),
        );
        return {
          ...merged,
          updatedAt: new Date().toISOString(),
        };
      }
      break;
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

async function startServer() {
  const app = express();
  app.use(express.json({limit: '10mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({ok: true, timestamp: new Date().toISOString()});
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthStatusSnapshot());
  });

  app.post('/api/auth/setup', (req, res) => {
    const status = getAuthStatusSnapshot();
    if (status.hasAccountsConfigured) {
      res.status(409).json({
        error: 'Akun peran sudah aktif. Gunakan akun Admin untuk menambah atau mereset password.',
      });
      return;
    }

    const body = req.body as {
      passwords?: Partial<Record<UserRole, string>>;
      membersPassword?: string;
    };
    const passwords = body?.passwords;
    if (!passwords || typeof passwords !== 'object') {
      res.status(400).json({error: 'Isi kata sandi untuk kelima peran wajib dikirim.'});
      return;
    }

    const rolesToSetup: UserRole[] = ['admin', 'pembina', 'wakasek', 'kepsek', 'siswa'];
    for (const r of rolesToSetup) {
      const pw = passwords[r];
      if (typeof pw !== 'string' || pw.length < 6 || pw.length > 128) {
        res.status(400).json({
          error: `Password untuk peran ${r} wajib minimal 6 karakter.`,
        });
        return;
      }
    }

    const customMembersPassword =
      typeof body?.membersPassword === 'string' && body.membersPassword.length > 0
        ? body.membersPassword
        : undefined;
    if (
      customMembersPassword !== undefined &&
      (customMembersPassword.length < 6 || customMembersPassword.length > 128)
    ) {
      res.status(400).json({
        error: 'Password awal 21 anggota siswa wajib minimal 6 karakter (maksimal 128 karakter).',
      });
      return;
    }
    const membersPasswordToUse = customMembersPassword ?? passwords.siswa!;
    const membersPasswordHash = hashPassword(membersPasswordToUse);

    const nowIso = new Date().toISOString();
    for (const r of rolesToSetup) {
      const profile = DEFAULT_ROLE_PROFILES[r];
      accountsStore.accounts[profile.username] = {
        uid: `local-${profile.username}`,
        username: profile.username,
        displayName: profile.displayName,
        role: profile.role,
        jabatan: profile.jabatan,
        ...(profile.groupId ? {groupId: profile.groupId} : {}),
        passwordHash: hashPassword(passwords[r]!),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (profile.groupId) {
        studentGroupsMap[profile.username] = profile.groupId;
      }
    }

    for (const member of OFFICIAL_IRMA_MEMBERS) {
      const resolvedGroup = normalizeGardenGroup(
        studentGroupsMap[member.username] || member.groupId,
      );
      accountsStore.accounts[member.username] = {
        uid: `local-${member.username}`,
        username: member.username,
        displayName: member.displayName,
        role: 'siswa',
        jabatan: member.jabatan,
        groupId: resolvedGroup,
        passwordHash: membersPasswordHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      studentGroupsMap[member.username] = resolvedGroup;
    }

    saveAccountsStore(accountsStore);
    saveJsonFile(STUDENT_GROUPS_FILE, studentGroupsMap);
    appendAuditLog({
      actorUid: 'local-admin',
      actorUsername: 'admin',
      actorName: 'Admin Sistem KEMAS',
      actorRole: 'admin',
      action: 'INITIAL_AUTH_SETUP',
      category: 'auth',
      target: `5 akun peran + ${OFFICIAL_IRMA_MEMBERS.length} akun siswa`,
      summary: `Aktivasi awal kata sandi untuk 5 akun peran utama dan seluruh ${OFFICIAL_IRMA_MEMBERS.length} akun anggota siswa (Senin–Jumat).`,
    });
    res.json({
      ok: true,
      status: getAuthStatusSnapshot(),
      createdMembersCount: OFFICIAL_IRMA_MEMBERS.length,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkLoginRateLimit(ip)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan login gagal. Coba beberapa menit lagi.',
      });
      return;
    }

    const body = req.body as {username?: string; password?: string};
    const username = String(body?.username || '').trim().toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!USERNAME_REGEX.test(username) || !password) {
      res.status(400).json({error: 'Masukkan username (min. 3 karakter) dan password.'});
      return;
    }

    const stored = accountsStore.accounts[username];
    let verifiedProfile: {
      uid: string;
      username: string;
      displayName: string;
      role: UserRole;
      jabatan?: string;
      groupId?: string;
    } | null = null;

    if (stored && isValidUserRole(stored.role)) {
      if (verifyPasswordHash(password, stored.passwordHash)) {
        const resolvedGroup = resolveStudentGroupForIdentity({
          role: stored.role,
          username: stored.username,
          uid: stored.uid,
          explicitGroup: stored.groupId,
        });
        verifiedProfile = {
          uid: stored.uid,
          username: stored.username,
          displayName: stored.displayName,
          role: stored.role,
          jabatan: stored.jabatan,
          ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
        };
      }
    } else {
      const defaultMatch = (Object.values(DEFAULT_ROLE_PROFILES) as Array<
        (typeof DEFAULT_ROLE_PROFILES)[UserRole]
      >).find((p) => p.username === username);
      if (defaultMatch) {
        const envPass = process.env[defaultMatch.envKey];
        if (typeof envPass === 'string' && envPass.length > 0 && verifyConstantTimePlain(password, envPass)) {
          const resolvedGroup = resolveStudentGroupForIdentity({
            role: defaultMatch.role,
            username: defaultMatch.username,
            uid: `local-${defaultMatch.username}`,
            explicitGroup: defaultMatch.groupId,
          });
          verifiedProfile = {
            uid: `local-${defaultMatch.username}`,
            username: defaultMatch.username,
            displayName: defaultMatch.displayName,
            role: defaultMatch.role,
            jabatan: defaultMatch.jabatan,
            ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
          };
        }
      } else {
        const rosterMatch = OFFICIAL_IRMA_MEMBERS.find((m) => m.username === username);
        const memberEnvPass = process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD;
        if (
          rosterMatch &&
          typeof memberEnvPass === 'string' &&
          memberEnvPass.length > 0 &&
          verifyConstantTimePlain(password, memberEnvPass)
        ) {
          const resolvedGroup = resolveStudentGroupForIdentity({
            role: 'siswa',
            username: rosterMatch.username,
            uid: `local-${rosterMatch.username}`,
            explicitGroup: rosterMatch.groupId,
          });
          verifiedProfile = {
            uid: `local-${rosterMatch.username}`,
            username: rosterMatch.username,
            displayName: rosterMatch.displayName,
            role: 'siswa',
            jabatan: rosterMatch.jabatan,
            ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
          };
        }
      }
    }

    if (!verifiedProfile) {
      res.status(401).json({error: 'Username atau password tidak sesuai.'});
      return;
    }

    const token = signLocalSessionToken({
      uid: verifiedProfile.uid,
      username: verifiedProfile.username,
      role: verifiedProfile.role,
    });
    res.json({
      token,
      user: verifiedProfile,
    });
  });

  app.get('/api/auth/me', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Sesi tidak valid atau sudah berakhir.'});
      return;
    }
    res.json({user: caller});
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token.startsWith('kemas.')) {
        try {
          const parts = token.split('.');
          if (parts.length === 3) {
            const payload = JSON.parse(decodeBase64Url(parts[1]).toString('utf8')) as {jti?: string};
            if (payload.jti) revokedSessionIds.add(payload.jti);
          }
        } catch {
          // ignore malformed token on logout
        }
      }
    }
    res.json({ok: true});
  });

  app.get('/api/accounts', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat melihat daftar akun.'});
      return;
    }

    const summaryMap = new Map<string, LocalAccountSummary>();
    for (const r of getEnvConfiguredRoles()) {
      const prof = DEFAULT_ROLE_PROFILES[r];
      const grp = resolveStudentGroupForIdentity({
        role: prof.role,
        username: prof.username,
        uid: `local-${prof.username}`,
        explicitGroup: prof.groupId,
      });
      summaryMap.set(prof.username, {
        username: prof.username,
        displayName: prof.displayName,
        role: prof.role,
        jabatan: prof.jabatan,
        ...(grp ? {groupId: grp} : {}),
        source: 'env',
      });
    }
    const memberEnvPass = process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD;
    if (typeof memberEnvPass === 'string' && memberEnvPass.trim().length > 0) {
      for (const m of OFFICIAL_IRMA_MEMBERS) {
        const grp = resolveStudentGroupForIdentity({
          role: 'siswa',
          username: m.username,
          uid: `local-${m.username}`,
          explicitGroup: m.groupId,
        });
        summaryMap.set(m.username, {
          username: m.username,
          displayName: m.displayName,
          role: 'siswa',
          jabatan: m.jabatan,
          ...(grp ? {groupId: grp} : {}),
          source: 'env',
        });
      }
    }
    for (const acc of Object.values(accountsStore.accounts)) {
      const grp = resolveStudentGroupForIdentity({
        role: acc.role,
        username: acc.username,
        uid: acc.uid,
        explicitGroup: acc.groupId,
      });
      summaryMap.set(acc.username, {
        username: acc.username,
        displayName: acc.displayName,
        role: acc.role,
        jabatan: acc.jabatan,
        ...(grp ? {groupId: grp} : {}),
        source: 'local',
        createdAt: acc.createdAt,
        updatedAt: acc.updatedAt,
      });
    }
    const accounts = Array.from(summaryMap.values()).sort((a, b) =>
      a.username.localeCompare(b.username),
    );
    res.json({accounts});
  });

  app.post('/api/accounts', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat mengelola akun pengguna.'});
      return;
    }

    const body = req.body as {
      username?: string;
      displayName?: string;
      role?: string;
      jabatan?: string;
      groupId?: string;
      password?: string;
    };
    const username = String(body?.username || '').trim().toLowerCase();
    const displayName = String(body?.displayName || '').trim().slice(0, 120);
    const jabatan = String(body?.jabatan || '').trim().slice(0, 120);
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!USERNAME_REGEX.test(username)) {
      res.status(400).json({
        error: 'Username hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung (3-40 karakter).',
      });
      return;
    }
    if (!isValidUserRole(body?.role)) {
      res.status(400).json({error: 'Peran RBAC tidak valid.'});
      return;
    }
    if (!displayName) {
      res.status(400).json({error: 'Nama pengguna wajib diisi.'});
      return;
    }

    const existing = accountsStore.accounts[username];
    if (!existing && (password.length < 6 || password.length > 128)) {
      res.status(400).json({error: 'Password baru wajib minimal 6 karakter.'});
      return;
    }
    if (password && (password.length < 6 || password.length > 128)) {
      res.status(400).json({error: 'Password wajib 6-128 karakter.'});
      return;
    }
    if (caller.username === username && body.role !== 'admin') {
      res.status(400).json({error: 'Admin tidak dapat menurunkan perannya sendiri.'});
      return;
    }

    const resolvedGroup =
      body.role === 'siswa'
        ? normalizeGardenGroup(body.groupId || studentGroupsMap[username] || existing?.groupId)
        : undefined;

    const nowIso = new Date().toISOString();
    const nextRecord: LocalAccountRecord = {
      uid: existing?.uid || `local-${username}`,
      username,
      displayName,
      role: body.role,
      ...(jabatan ? {jabatan} : {}),
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      passwordHash: password ? hashPassword(password) : existing!.passwordHash,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    accountsStore.accounts[username] = nextRecord;
    saveAccountsStore(accountsStore);
    if (resolvedGroup) {
      studentGroupsMap[username] = resolvedGroup;
      saveJsonFile(STUDENT_GROUPS_FILE, studentGroupsMap);
    }

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: existing ? 'ACCOUNT_UPDATED' : 'ACCOUNT_CREATED',
      category: 'rbac',
      target: `@${username} (${body.role})`,
      summary: `${existing ? 'Memperbarui' : 'Membuat'} akun @${username} sebagai ${body.role}${
        resolvedGroup ? ` · ${resolvedGroup}` : ''
      }${password ? ' (termasuk pembaruan password)' : ''}.`,
    });

    res.json({
      account: {
        username: nextRecord.username,
        displayName: nextRecord.displayName,
        role: nextRecord.role,
        jabatan: nextRecord.jabatan,
        ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
        source: 'local',
        createdAt: nextRecord.createdAt,
        updatedAt: nextRecord.updatedAt,
      } satisfies LocalAccountSummary,
    });
  });

  app.delete('/api/accounts', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat menghapus akun pengguna.'});
      return;
    }
    const username = String(req.query.username || '').trim().toLowerCase();
    if (!username) {
      res.status(400).json({error: 'Username diperlukan.'});
      return;
    }
    if (caller.username === username) {
      res.status(400).json({error: 'Admin tidak dapat menghapus akunnya sendiri yang sedang aktif.'});
      return;
    }
    delete accountsStore.accounts[username];
    saveAccountsStore(accountsStore);
    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'ACCOUNT_DELETED',
      category: 'rbac',
      target: `@${username}`,
      summary: `Menghapus akun login @${username}.`,
    });
    res.json({ok: true});
  });

  app.post('/api/accounts/provision-members', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({
        error: 'Hanya Admin Sistem yang dapat mengaktivasi akun seluruh anggota piket.',
      });
      return;
    }

    const body = req.body as {initialPassword?: string; overwriteExisting?: boolean};
    const initialPassword =
      typeof body?.initialPassword === 'string' ? body.initialPassword : '';
    const overwriteExisting = Boolean(body?.overwriteExisting);
    if (initialPassword.length < 6 || initialPassword.length > 128) {
      res.status(400).json({
        error: 'Password awal massal wajib minimal 6 karakter (maksimal 128 karakter).',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const passwordHash = hashPassword(initialPassword);
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;

    for (const member of OFFICIAL_IRMA_MEMBERS) {
      const existing = accountsStore.accounts[member.username];
      const resolvedGroup =
        normalizeGardenGroup(studentGroupsMap[member.username] || member.groupId);
      if (existing && !overwriteExisting) {
        skippedCount += 1;
        continue;
      }
      accountsStore.accounts[member.username] = {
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
      studentGroupsMap[member.username] = resolvedGroup;
      if (existing) {
        updatedCount += 1;
      } else {
        createdCount += 1;
      }
    }

    saveAccountsStore(accountsStore);
    saveJsonFile(STUDENT_GROUPS_FILE, studentGroupsMap);

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'MEMBER_ACCOUNTS_PROVISIONED',
      category: 'rbac',
      target: `${OFFICIAL_IRMA_MEMBERS.length} anggota IRMA`,
      summary: `Aktivasi massal akun 21 anggota piket (Senin–Jumat): ${createdCount} dibuat, ${updatedCount} diperbarui, ${skippedCount} dilewati.`,
    });

    res.json({
      ok: true,
      createdCount,
      updatedCount,
      skippedCount,
      totalMembers: OFFICIAL_IRMA_MEMBERS.length,
    });
  });

  app.get('/api/state', async (req, res) => {
    const caller = await authenticateRequest(req);
    const clean = stripDummyRecords(gardenState);
    if (!caller) {
      res.json({
        ...clean,
        journals: [],
        harvests: [],
        finances: [],
        photos: [],
        weeklyReports: [],
      });
      return;
    }
    res.json(filterStateForCaller(clean, caller));
  });

  app.post('/api/sync', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Silakan masuk terlebih dahulu sebelum menyinkronkan data.'});
      return;
    }

    const body = req.body as {mutations?: SyncMutation[]};
    const mutations = Array.isArray(body?.mutations) ? body.mutations : [];
    for (const m of mutations) {
      const check = validateMutationForCaller(gardenState, caller, m);
      if (!check.allowed) {
        res.status(403).json({
          error: check.reason || 'Akses ditolak untuk peran Anda.',
          role: caller.role,
          action: m.action,
        });
        return;
      }
    }

    for (const m of mutations) {
      gardenState = applyMutation(gardenState, m, caller);
      if (m.action !== 'REPLACE_STATE') {
        const pObj = (m.payload || {}) as Record<string, unknown>;
        const targetId = String(pObj.id || pObj.plantId || 'state');
        appendAuditLog({
          actorUid: caller.uid,
          actorUsername: caller.username,
          actorName: caller.displayName,
          actorRole: caller.role,
          action: m.action,
          category: 'operational',
          target: targetId,
          summary: `${caller.displayName} (${caller.role}) menjalankan ${m.action} pada ${targetId}.`,
        });
      }
    }
    saveDatabase(gardenState);
    res.json({
      syncedCount: mutations.length,
      state: filterStateForCaller(gardenState, caller),
      serverTimestamp: new Date().toISOString(),
    });
  });

  app.get('/api/audit-logs', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (
      caller.role !== 'admin' &&
      caller.role !== 'pembina' &&
      caller.role !== 'wakasek' &&
      caller.role !== 'kepsek'
    ) {
      res.status(403).json({error: 'Audit log hanya dapat diakses oleh Admin, Pembina, Wakasek, dan Kepala Sekolah.'});
      return;
    }
    res.json({logs: auditLogsStore});
  });

  app.get('/api/supervisor-notes', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    res.json({notes: supervisorNotesStore});
  });

  app.post('/api/supervisor-notes', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'wakasek' && caller.role !== 'kepsek') {
      res.status(403).json({
        error:
          'Hanya Wakasek (catatan monitoring) dan Kepala Sekolah (arahan evaluasi) yang dapat menambahkan catatan pengawasan.',
      });
      return;
    }

    const body = req.body as {
      noteType?: SupervisorNoteType;
      targetArea?: string;
      content?: string;
    };
    const expectedType: SupervisorNoteType = caller.role === 'wakasek' ? 'monitoring' : 'evaluasi';
    if (body?.noteType && body.noteType !== expectedType) {
      res.status(403).json({
        error:
          caller.role === 'wakasek'
            ? 'Wakasek hanya dapat menambahkan Catatan Monitoring.'
            : 'Kepala Sekolah hanya dapat menambahkan Arahan Evaluasi Kebijakan.',
      });
      return;
    }

    const targetArea = String(body?.targetArea || 'Program Kebun IRMA').trim().slice(0, 120);
    const content = String(body?.content || '').trim().slice(0, 1000);
    if (content.length < 5) {
      res.status(400).json({error: 'Isi catatan minimal 5 karakter.'});
      return;
    }

    const note: SupervisorNote = {
      id: `note-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      noteType: expectedType,
      authorUid: caller.uid,
      authorName: caller.displayName,
      authorRole: caller.role,
      targetArea: targetArea || 'Program Kebun IRMA',
      content,
      createdAt: new Date().toISOString(),
    };
    supervisorNotesStore = [note, ...supervisorNotesStore].slice(0, 200);
    saveJsonFile(SUPERVISOR_NOTES_FILE, supervisorNotesStore);

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: expectedType === 'monitoring' ? 'WAKASEK_MONITORING_NOTE' : 'KEPSEK_EVALUATION_NOTE',
      category: 'supervision',
      target: note.targetArea,
      summary: `${caller.displayName} menambahkan ${
        expectedType === 'monitoring' ? 'Catatan Monitoring' : 'Arahan Evaluasi'
      }: ${content.slice(0, 120)}`,
    });

    res.json({note, notes: supervisorNotesStore});
  });

  app.get('/api/operational/student-groups', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role === 'siswa') {
      res.status(403).json({error: 'Siswa tidak dapat melihat daftar kelompok siswa lain.'});
      return;
    }

    const todayIso = new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jakarta'}).format(
      new Date(),
    );
    const computeMemberStats = (params: {
      uid?: string;
      username?: string;
      displayName: string;
    }) => {
      const normName = normalizeMemberName(params.displayName);
      const localUid = params.username ? `local-${params.username}` : undefined;
      const matched = gardenState.journals.filter((j) => {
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
    const memberEnvConfigured =
      typeof process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD === 'string' &&
      process.env.KEMAS_MEMBERS_DEFAULT_PASSWORD.trim().length > 0;

    for (const member of OFFICIAL_IRMA_MEMBERS) {
      const acc = accountsStore.accounts[member.username];
      const grp = resolveStudentGroupForIdentity({
        role: 'siswa',
        username: member.username,
        uid: acc?.uid || `local-${member.username}`,
        explicitGroup: acc?.groupId || member.groupId,
      })!;
      const stats = computeMemberStats({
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
        accountActive: Boolean(acc || memberEnvConfigured),
        ...stats,
      });
    }

    for (const acc of Object.values(accountsStore.accounts)) {
      if (acc.role === 'siswa' && !byKey.has(acc.username)) {
        const grp = resolveStudentGroupForIdentity({
          role: 'siswa',
          username: acc.username,
          uid: acc.uid,
          explicitGroup: acc.groupId,
        })!;
        const stats = computeMemberStats({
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

    for (const roleRec of Object.values(rbacStore.userRoles)) {
      if (roleRec.role === 'siswa' && !byKey.has(roleRec.uid)) {
        const grp = resolveStudentGroupForIdentity({
          role: 'siswa',
          uid: roleRec.uid,
          explicitGroup: roleRec.groupId,
        })!;
        const stats = computeMemberStats({
          uid: roleRec.uid,
          displayName: roleRec.displayName,
        });
        byKey.set(roleRec.uid, {
          key: roleRec.uid,
          displayName: roleRec.displayName,
          jabatan: roleRec.jabatan,
          groupId: grp,
          picketDay: groupIdToPicketDay(grp),
          source: 'google',
          accountActive: true,
          ...stats,
        });
      }
    }

    res.json({students: Array.from(byKey.values())});
  });

  app.post('/api/operational/student-groups', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'pembina') {
      res.status(403).json({
        error:
          'Pemisahan kewenangan: Pengelolaan kelompok piket siswa secara operasional hanya boleh diubah oleh Pembina.',
      });
      return;
    }

    const body = req.body as {key?: string; groupId?: string};
    const key = String(body?.key || '').trim();
    if (!key) {
      res.status(400).json({error: 'Identitas siswa (username/UID) wajib dipilih.'});
      return;
    }
    if (!isValidGardenGroup(body?.groupId)) {
      res.status(400).json({error: 'Kelompok kebun tidak valid.'});
      return;
    }

    const cleanKey = key.toLowerCase();
    const localAcc = accountsStore.accounts[cleanKey];
    const googleRec = rbacStore.userRoles[key];
    const rosterMember = OFFICIAL_IRMA_MEMBERS.find((m) => m.username === cleanKey);
    if (!localAcc && !googleRec && !rosterMember) {
      res.status(404).json({error: 'Akun atau anggota siswa tidak ditemukan.'});
      return;
    }
    if (localAcc && localAcc.role !== 'siswa') {
      res.status(400).json({error: 'Hanya akun dengan peran Siswa yang memiliki kelompok piket.'});
      return;
    }
    if (googleRec && googleRec.role !== 'siswa') {
      res.status(400).json({error: 'Hanya pengguna dengan peran Siswa yang memiliki kelompok piket.'});
      return;
    }

    const storageKey = localAcc ? localAcc.username : rosterMember ? rosterMember.username : googleRec!.uid;
    studentGroupsMap[storageKey] = body.groupId;
    saveJsonFile(STUDENT_GROUPS_FILE, studentGroupsMap);

    if (localAcc) {
      localAcc.groupId = body.groupId;
      localAcc.updatedAt = new Date().toISOString();
      saveAccountsStore(accountsStore);
    }
    if (googleRec) {
      googleRec.groupId = body.groupId;
      googleRec.updatedAt = new Date().toISOString();
      saveRbacStore(rbacStore);
    }

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'STUDENT_GROUP_ASSIGNED',
      category: 'operational',
      target: storageKey,
      summary: `Pembina menetapkan ${
        localAcc?.displayName || rosterMember?.displayName || googleRec?.displayName
      } (${storageKey}) ke ${body.groupId}.`,
    });

    res.json({ok: true, key: storageKey, groupId: body.groupId});
  });

  app.get('/api/admin/backup', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({
        error: 'Hanya Admin Sistem yang dapat mengunduh backup teknis sistem.',
      });
      return;
    }

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'ADMIN_BACKUP_EXPORT',
      category: 'system_recovery',
      target: 'kemas-system-backup',
      summary: `Admin ${caller.displayName} mengekspor cadangan (backup) penuh data sistem.`,
    });

    res.json({
      format: 'kemas-backup-v1',
      exportedAt: new Date().toISOString(),
      exportedBy: caller.username || caller.email || caller.uid,
      gardenState: stripDummyRecords(gardenState),
      studentGroups: studentGroupsMap,
      supervisorNotes: supervisorNotesStore,
      rbacRoles: rbacStore,
    });
  });

  app.post('/api/admin/restore', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({
        error: 'Hanya Admin Sistem yang dapat menjalankan pemulihan teknis darurat.',
      });
      return;
    }

    const body = req.body as {
      reason?: string;
      backup?: {
        gardenState?: GardenState;
        studentGroups?: Record<string, string>;
        supervisorNotes?: SupervisorNote[];
      };
    };

    const reason = String(body?.reason || '').trim().slice(0, 400);
    if (reason.length < 10) {
      res.status(400).json({
        error:
          'Alasan keadaan darurat wajib diisi secara jelas (minimal 10 karakter) sebelum pemulihan teknis dilakukan.',
      });
      return;
    }

    const incomingGarden = body?.backup?.gardenState;
    if (
      !incomingGarden ||
      !Array.isArray(incomingGarden.plants) ||
      !Array.isArray(incomingGarden.journals)
    ) {
      res.status(400).json({
        error: 'Berkas backup tidak valid: pastikan berisi objek gardenState lengkap.',
      });
      return;
    }

    gardenState = stripDummyRecords({
      ...incomingGarden,
      picketSchedule: structuredClone(INITIAL_GARDEN_STATE.picketSchedule),
      updatedAt: new Date().toISOString(),
    });
    saveDatabase(gardenState);

    if (
      body.backup?.studentGroups &&
      typeof body.backup.studentGroups === 'object' &&
      !Array.isArray(body.backup.studentGroups)
    ) {
      studentGroupsMap = body.backup.studentGroups;
      saveJsonFile(STUDENT_GROUPS_FILE, studentGroupsMap);
    }
    if (Array.isArray(body.backup?.supervisorNotes)) {
      supervisorNotesStore = body.backup.supervisorNotes.slice(0, 200);
      saveJsonFile(SUPERVISOR_NOTES_FILE, supervisorNotesStore);
    }

    const auditRecord = appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'EMERGENCY_TECHNICAL_RESTORE',
      category: 'system_recovery',
      target: 'gardenState',
      summary: `PEMULIHAN DARURAT oleh Admin (${caller.displayName}): ${reason}`,
      emergency: true,
    });

    res.json({
      ok: true,
      restoredAt: new Date().toISOString(),
      auditRecord,
      state: gardenState,
    });
  });

  app.get('/api/roles', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.json({currentUser: caller});
      return;
    }
    res.json({
      currentUser: caller,
      userRoles: Object.values(rbacStore.userRoles),
      invites: Object.values(rbacStore.invites),
    });
  });

  app.post('/api/roles/invite', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat mengatur hak akses.'});
      return;
    }

    const body = req.body as {
      email?: string;
      displayName?: string;
      role?: string;
      jabatan?: string;
      groupId?: string;
    };
    const email = String(body?.email || '').trim().toLowerCase();
    const displayName = String(body?.displayName || '').trim().slice(0, 120);
    const jabatan = String(body?.jabatan || '').trim().slice(0, 120);
    if (!/^[^\s@/\\]+@[^\s@/\\]+\.[^\s@/\\]+$/.test(email) || email.length > 160) {
      res.status(400).json({error: 'Format email Google tidak valid.'});
      return;
    }
    if (!isValidUserRole(body?.role)) {
      res.status(400).json({error: 'Peran RBAC tidak valid.'});
      return;
    }
    if (!displayName) {
      res.status(400).json({error: 'Nama pengguna wajib diisi.'});
      return;
    }

    const resolvedRole: UserRole = email === BOOTSTRAP_ADMIN_EMAIL ? 'admin' : body.role;
    const resolvedGroup =
      resolvedRole === 'siswa' ? normalizeGardenGroup(body.groupId) : undefined;

    const nowIso = new Date().toISOString();
    rbacStore.invites[email] = {
      email,
      displayName,
      role: resolvedRole,
      ...(jabatan ? {jabatan} : {}),
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      assignedByUid: caller.uid,
      createdAt: rbacStore.invites[email]?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    saveRbacStore(rbacStore);

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'ROLE_INVITE_UPSERT',
      category: 'rbac',
      target: email,
      summary: `Menetapkan peran ${resolvedRole} untuk email Google ${email}${
        resolvedGroup ? ` (${resolvedGroup})` : ''
      }.`,
    });

    res.json({invite: rbacStore.invites[email]});
  });

  app.post('/api/roles/assign', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat mengubah peran pengguna.'});
      return;
    }

    const body = req.body as {
      uid?: string;
      role?: string;
      displayName?: string;
      jabatan?: string;
      groupId?: string;
    };
    const targetUid = String(body?.uid || '').trim();
    if (!targetUid || !rbacStore.userRoles[targetUid]) {
      res.status(404).json({error: 'Pengguna tidak ditemukan.'});
      return;
    }
    if (!isValidUserRole(body?.role)) {
      res.status(400).json({error: 'Peran RBAC tidak valid.'});
      return;
    }
    if (targetUid === caller.uid && body.role !== 'admin') {
      res.status(400).json({error: 'Admin tidak dapat menurunkan perannya sendiri.'});
      return;
    }

    const current = rbacStore.userRoles[targetUid];
    const resolvedGroup =
      body.role === 'siswa'
        ? normalizeGardenGroup(body.groupId || studentGroupsMap[targetUid] || current.groupId)
        : undefined;
    rbacStore.userRoles[targetUid] = {
      ...current,
      role: body.role,
      ...(body.displayName ? {displayName: String(body.displayName).trim().slice(0, 120)} : {}),
      ...(body.jabatan !== undefined ? {jabatan: String(body.jabatan).trim().slice(0, 120)} : {}),
      ...(resolvedGroup ? {groupId: resolvedGroup} : {}),
      assignedByUid: caller.uid,
      updatedAt: new Date().toISOString(),
    };
    saveRbacStore(rbacStore);

    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'ROLE_ASSIGNED',
      category: 'rbac',
      target: targetUid,
      summary: `Mengubah peran ${current.displayName} menjadi ${body.role}.`,
    });

    res.json({userRole: rbacStore.userRoles[targetUid]});
  });

  app.delete('/api/roles/invite', async (req, res) => {
    const caller = await authenticateRequest(req);
    if (!caller) {
      res.status(401).json({error: 'Autentikasi diperlukan.'});
      return;
    }
    if (caller.role !== 'admin') {
      res.status(403).json({error: 'Hanya Admin Sistem yang dapat menghapus undangan peran.'});
      return;
    }
    const email = String(req.query.email || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({error: 'Email diperlukan.'});
      return;
    }
    delete rbacStore.invites[email];
    saveRbacStore(rbacStore);
    appendAuditLog({
      actorUid: caller.uid,
      actorUsername: caller.username,
      actorName: caller.displayName,
      actorRole: caller.role,
      action: 'ROLE_INVITE_DELETED',
      category: 'rbac',
      target: email,
      summary: `Menghapus undangan peran untuk email ${email}.`,
    });
    res.json({ok: true});
  });

  const httpServer = http.createServer(app);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    app.get('/@vite/client', (req, res, next) => {
      const host = String(req.headers.host || '');
      const fwdHost = String(req.headers['x-forwarded-host'] || '');
      const isCloudRunProxy =
        host.includes('.run.app') ||
        fwdHost.includes('.run.app') ||
        Boolean(process.env.K_SERVICE);

      if (hmrDisabled || isCloudRunProxy) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
      if (el.getAttribute('data-vite-dev-id') === id) el.remove();
    });
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const {search, hash} = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
        return;
      }
      next();
    });

    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: hmrDisabled ? false : {server: httpServer},
        ...(hmrDisabled ? {hmr: false} : {}),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Kebun IRMA server listening on http://localhost:${PORT}`);
  });
}

startServer();
