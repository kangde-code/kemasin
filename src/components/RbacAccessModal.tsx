import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DatabaseBackup,
  Download,
  History,
  KeyRound,
  LogOut,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  OFFICIAL_IRMA_MEMBERS,
  parseBatchMemberPasswordsInput,
} from '../lib/memberRoster';
import {getIndonesianDayName} from '../lib/notifications';
import {
  ALL_USER_ROLES,
  DEFAULT_STUDENT_GROUP,
  GARDEN_GROUPS,
  normalizeGardenGroup,
  ROLE_DEFINITIONS,
  type RolePermissions,
} from '../lib/rbac';
import type {
  AuditLogCategory,
  AuditLogEntry,
  GardenGroup,
  LocalAccountSummary,
  LocalAuthUser,
  PicketDay,
  StudentGroupDirectoryEntry,
  UserRole,
} from '../types/garden';
import {StyledSelect} from './ui/StyledSelect';

interface RbacAccessModalProps {
  open: boolean;
  onClose: () => void;
  localUser: LocalAuthUser | null;
  isAuthenticated: boolean;
  activeDisplayName: string;
  activeUsername: string | null;
  activeGroupId?: GardenGroup;
  userRole: UserRole | null;
  permissions: RolePermissions;
  authLoading: boolean;
  roleLoading: boolean;
  localAccountsList: LocalAccountSummary[];
  auditLogs: AuditLogEntry[];
  studentGroupsList: StudentGroupDirectoryEntry[];
  onSignOut: () => Promise<void>;
  onUpsertLocalAccount: (input: {
    username: string;
    displayName: string;
    role: UserRole;
    jabatan?: string;
    groupId?: string;
    password?: string;
  }) => Promise<void>;
  onDeleteLocalAccount: (username: string) => Promise<void>;
  onProvisionMemberAccounts?: (
    initialPassword: string,
    overwriteExisting?: boolean,
    memberPasswords?: Record<string, string>,
  ) => Promise<{createdCount: number; updatedCount: number; skippedCount: number}>;
  onAssignStudentGroup: (key: string, groupId: GardenGroup) => Promise<void>;
  onRefreshAuditLogs: () => Promise<void>;
  onDownloadBackup: () => Promise<Record<string, unknown>>;
  onExecuteEmergencyRestore: (reason: string, backup: unknown) => Promise<void>;
}

type ModalTab = 'account' | 'groups' | 'audit' | 'recovery';

const AUDIT_CATEGORY_LABELS: Record<'ALL' | AuditLogCategory, string> = {
  ALL: 'Semua',
  auth: 'Autentikasi',
  rbac: 'Hak Akses',
  operational: 'Operasional',
  supervision: 'Pengawasan',
  system_recovery: 'Pemulihan Darurat',
};

export const RbacAccessModal: React.FC<RbacAccessModalProps> = ({
  open,
  onClose,
  localUser,
  isAuthenticated,
  activeDisplayName,
  activeUsername,
  activeGroupId,
  userRole,
  permissions,
  authLoading,
  roleLoading,
  localAccountsList,
  auditLogs,
  studentGroupsList,
  onSignOut,
  onUpsertLocalAccount,
  onDeleteLocalAccount,
  onProvisionMemberAccounts,
  onAssignStudentGroup,
  onRefreshAuditLogs,
  onDownloadBackup,
  onExecuteEmergencyRestore,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('account');

  // Database Username + Password Account form state (Admin only)
  const [accUsername, setAccUsername] = useState('');
  const [accName, setAccName] = useState('');
  const [accRole, setAccRole] = useState<UserRole>('siswa');
  const [accJabatan, setAccJabatan] = useState('');
  const [accGroupId, setAccGroupId] = useState<GardenGroup>(DEFAULT_STUDENT_GROUP);
  const [accPassword, setAccPassword] = useState('');
  const [savingAccount, setSavingAccount] = useState(false);
  const [deletingUsername, setDeletingUsername] = useState<string | null>(null);

  // Batch 21-member provisioning state (Admin only)
  const [batchPassword, setBatchPassword] = useState('');
  const [batchOverwrite, setBatchOverwrite] = useState(false);
  const [provisioningBatch, setProvisioningBatch] = useState(false);
  const [showMemberDirectory, setShowMemberDirectory] = useState(true);

  // Student group & daily picket monitoring (Pembina)
  const [updatingGroupKey, setUpdatingGroupKey] = useState<string | null>(null);
  const [picketFilterDay, setPicketFilterDay] = useState<'TODAY' | 'ALL' | PicketDay>('TODAY');

  // Audit Log state
  const [auditFilter, setAuditFilter] = useState<'ALL' | AuditLogCategory>('ALL');
  const [refreshingAudit, setRefreshingAudit] = useState(false);

  // Backup & Emergency Restore state (Admin only)
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restoreParsedJson, setRestoreParsedJson] = useState<unknown>(null);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoring, setRestoring] = useState(false);

  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const todayIndonesianDay = useMemo(() => getIndonesianDayName(new Date()), []);
  const filteredStudentGroups = useMemo(() => {
    const targetDay: PicketDay | null =
      picketFilterDay === 'ALL'
        ? null
        : picketFilterDay === 'TODAY'
          ? todayIndonesianDay
          : picketFilterDay;
    if (!targetDay) return studentGroupsList;
    return studentGroupsList.filter(
      (s) =>
        (s.picketDay || s.groupId.replace(/^Kelompok\s+/i, '').trim()) === targetDay,
    );
  }, [studentGroupsList, picketFilterDay, todayIndonesianDay]);

  const groupMonitoringStats = useMemo(() => {
    const loggedToday = studentGroupsList.filter((s) => s.todayLogged).length;
    const parafedToday = studentGroupsList.filter((s) => s.todayParafed).length;
    const activeAccounts = studentGroupsList.filter((s) => s.accountActive).length;
    return {
      total: studentGroupsList.length,
      loggedToday,
      parafedToday,
      activeAccounts,
    };
  }, [studentGroupsList]);

  if (!open) return null;

  const activeRoleDef = userRole ? ROLE_DEFINITIONS[userRole] : null;

  const resolvedTab: ModalTab =
    activeTab === 'groups' && !permissions.canManageGroups
      ? 'account'
      : activeTab === 'audit' && !permissions.canViewAuditLog
        ? 'account'
        : activeTab === 'recovery' && !permissions.canManageSystem
          ? 'account'
          : activeTab;

  const filteredAuditLogs = auditLogs.filter(
    (entry) => auditFilter === 'ALL' || entry.category === auditFilter,
  );

  const handleLocalAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingAccount(true);
    try {
      await onUpsertLocalAccount({
        username: accUsername,
        displayName: accName,
        role: accRole,
        jabatan: accJabatan,
        ...(accRole === 'siswa' ? {groupId: accGroupId} : {}),
        ...(accPassword ? {password: accPassword} : {}),
      });
      setFeedback({
        type: 'ok',
        text: `Akun "${accUsername.trim().toLowerCase()}" (${ROLE_DEFINITIONS[accRole].shortLabel}) berhasil disimpan.`,
      });
      setAccUsername('');
      setAccName('');
      setAccJabatan('');
      setAccGroupId(DEFAULT_STUDENT_GROUP);
      setAccPassword('');
      setAccRole('siswa');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menyimpan akun username/password.',
      });
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSelectAccountForEdit = (acc: LocalAccountSummary) => {
    setAccUsername(acc.username);
    setAccName(acc.displayName);
    setAccRole(acc.role);
    setAccJabatan(acc.jabatan || '');
    setAccGroupId(normalizeGardenGroup(acc.groupId));
    setAccPassword('');
    setFeedback(null);
  };

  const handleDeleteAccount = async (uname: string) => {
    setFeedback(null);
    setDeletingUsername(uname);
    try {
      await onDeleteLocalAccount(uname);
      setFeedback({
        type: 'ok',
        text: `Akun lokal "${uname}" telah dihapus.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menghapus akun lokal.',
      });
    } finally {
      setDeletingUsername(null);
    }
  };

  const parsedBatchProvision = useMemo(
    () => parseBatchMemberPasswordsInput(batchPassword, {allowEmpty: false}),
    [batchPassword],
  );

  const handleProvisionBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onProvisionMemberAccounts) return;
    setFeedback(null);
    if (!parsedBatchProvision.valid) {
      setFeedback({type: 'err', text: parsedBatchProvision.error});
      return;
    }
    setProvisioningBatch(true);
    try {
      const result = await onProvisionMemberAccounts(
        parsedBatchProvision.mode === 'single' ? parsedBatchProvision.sharedPassword : '',
        batchOverwrite,
        parsedBatchProvision.mode === 'comma' ? parsedBatchProvision.memberPasswords : undefined,
      );
      setFeedback({
        type: 'ok',
        text: `Aktivasi 21 akun anggota piket selesai: ${result.createdCount} dibuat, ${result.updatedCount} diperbarui, ${result.skippedCount} sudah aktif dilewati.`,
      });
      setBatchPassword('');
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengaktivasi akun seluruh anggota.',
      });
    } finally {
      setProvisioningBatch(false);
    }
  };

  const handleSelectOfficialMemberForEdit = (
    member: (typeof OFFICIAL_IRMA_MEMBERS)[number],
  ) => {
    const existing = localAccountsList.find((a) => a.username === member.username);
    setAccUsername(member.username);
    setAccName(existing?.displayName || member.displayName);
    setAccRole('siswa');
    setAccJabatan(existing?.jabatan || member.jabatan);
    setAccGroupId(normalizeGardenGroup(existing?.groupId || member.groupId));
    setAccPassword('');
    setFeedback({
      type: 'ok',
      text: `Akun @${member.username} (${member.displayName}) dimuat ke formulir di atas — masukkan password baru lalu klik Simpan / Reset Akun.`,
    });
  };

  const handleDownloadMemberUsernamesCsv = () => {
    const escapeCsv = (val: string) => `"${String(val).replace(/"/g, '""')}"`;
    const rows = [
      ['No', 'Nama Lengkap', 'Kelas', 'Hari Piket', 'Kelompok', 'Username', 'Status Akun'],
      ...OFFICIAL_IRMA_MEMBERS.map((m, idx) => {
        const isActive = localAccountsList.some((a) => a.username === m.username);
        return [
          String(idx + 1),
          m.displayName,
          m.className,
          m.picketDay,
          m.groupId,
          m.username,
          isActive ? 'Aktif' : 'Belum Diaktifkan',
        ];
      }),
    ];
    const csvContent = '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\r\n');
    const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `daftar-username-21-anggota-kemas-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAssignGroup = async (key: string, nextGroup: GardenGroup) => {
    setFeedback(null);
    setUpdatingGroupKey(key);
    try {
      await onAssignStudentGroup(key, nextGroup);
      setFeedback({
        type: 'ok',
        text: `Kelompok piket siswa berhasil ditetapkan ke ${nextGroup}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal memperbarui kelompok piket siswa.',
      });
    } finally {
      setUpdatingGroupKey(null);
    }
  };

  const handleRefreshAudit = async () => {
    setRefreshingAudit(true);
    try {
      await onRefreshAuditLogs();
    } finally {
      setRefreshingAudit(false);
    }
  };

  const handleDownloadBackup = async () => {
    setFeedback(null);
    setDownloadingBackup(true);
    try {
      const payload = await onDownloadBackup();
      const jsonString = JSON.stringify(payload, null, 2);
      const blob = new Blob([jsonString], {type: 'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `kemas-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'ok',
        text: 'File cadangan sistem (JSON) berhasil diunduh dan tercatat dalam Audit Log.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal mengunduh cadangan sistem.',
      });
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleSelectBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      setRestoreParsedJson(parsed);
      setRestoreFileName(file.name);
    } catch {
      setRestoreParsedJson(null);
      setRestoreFileName('');
      setFeedback({
        type: 'err',
        text: 'File JSON cadangan tidak valid atau rusak.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleEmergencyRestoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!restoreParsedJson) {
      setFeedback({
        type: 'err',
        text: 'Pilih file backup JSON yang valid terlebih dahulu.',
      });
      return;
    }
    if (restoreReason.trim().length < 10) {
      setFeedback({
        type: 'err',
        text: 'Alasan keadaan darurat wajib diisi minimal 10 karakter.',
      });
      return;
    }
    setRestoring(true);
    try {
      await onExecuteEmergencyRestore(restoreReason.trim(), restoreParsedJson);
      setRestoreReason('');
      setRestoreFileName('');
      setRestoreParsedJson(null);
      setFeedback({
        type: 'ok',
        text: 'Pemulihan teknis darurat berhasil dijalankan dan dicatat permanen dalam Audit Log.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Gagal menjalankan pemulihan teknis darurat.',
      });
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[2px] p-0 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rbac-modal-title"
        className="w-full sm:max-w-4xl bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto border border-slate-200 shadow-xl p-5 sm:p-6 space-y-5"
      >
        <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto sm:hidden" aria-hidden="true" />

        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="min-w-0">
            <h2
              id="rbac-modal-title"
              className="text-lg font-semibold text-slate-900 flex items-center gap-2"
            >
              <Shield className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
              Tata Kelola Akun, Peran &amp; Keamanan KEMAS
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pemisahan tegas kewenangan teknis (Admin), operasional kebun (Pembina), pengawasan (Wakasek &amp; Kepsek), dan pelaksana kelompok (Siswa)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela akun dan hak akses"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs inside Governance Modal */}
        <div
          role="tablist"
          aria-label="Menu tata kelola keamanan dan operasional"
          className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={resolvedTab === 'account'}
            onClick={() => setActiveTab('account')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
              resolvedTab === 'account'
                ? 'bg-emerald-800 text-white shadow-sm font-semibold'
                : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
            }`}
          >
            <Shield className="w-3.5 h-3.5" aria-hidden="true" />
            Akun &amp; Peran
          </button>

          {permissions.canManageGroups && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'groups'}
              onClick={() => setActiveTab('groups')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                resolvedTab === 'groups'
                  ? 'bg-emerald-800 text-white shadow-sm font-semibold'
                  : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              Kelompok Piket ({studentGroupsList.length})
            </button>
          )}

          {permissions.canViewAuditLog && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'audit'}
              onClick={() => {
                setActiveTab('audit');
                void handleRefreshAudit();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                resolvedTab === 'audit'
                  ? 'bg-emerald-800 text-white shadow-sm font-semibold'
                  : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              Audit Log ({auditLogs.length})
            </button>
          )}

          {permissions.canManageSystem && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'recovery'}
              onClick={() => setActiveTab('recovery')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                resolvedTab === 'recovery'
                  ? 'bg-emerald-800 text-white shadow-sm font-semibold'
                  : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
              }`}
            >
              <DatabaseBackup className="w-3.5 h-3.5" aria-hidden="true" />
              Backup &amp; Pemulihan Darurat
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* TAB 1: ACCOUNT & RBAC */}
        {resolvedTab === 'account' && (
          <div className="space-y-5">
            {authLoading || roleLoading ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                Memeriksa status akun dan hak akses Anda...
              </div>
            ) : !isAuthenticated ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-emerald-950">Belum Masuk Akun</div>
                  <p className="text-xs text-emerald-900/90 leading-relaxed">
                    Silakan masuk menggunakan Username &amp; Password akun database pada halaman masuk.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {activeDisplayName || 'Pengguna Terdaftar'}
                      </span>
                      {activeRoleDef && (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${activeRoleDef.badgeClass}`}
                        >
                          {activeRoleDef.label}
                        </span>
                      )}
                      {userRole === 'siswa' && activeGroupId && (
                        <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                          {activeGroupId}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {activeUsername
                        ? `Akun Database: @${activeUsername}${localUser?.jabatan ? ` · ${localUser.jabatan}` : ''}`
                        : 'Sesi Database Aktif'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void onSignOut();
                      onClose();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 min-h-[38px]"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Keluar Akun
                  </button>
                </div>

                {activeRoleDef && (
                  <div className="border-t border-slate-200/80 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-800 mb-1">Wewenang Peran Anda:</div>
                      <ul className="space-y-1 text-slate-600">
                        {activeRoleDef.capabilities.map((cap) => (
                          <li key={cap} className="flex items-start gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                            <span>{cap}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {activeRoleDef.restrictions.length > 0 && (
                      <div>
                        <div className="font-semibold text-slate-800 mb-1">Batasan Keamanan:</div>
                        <ul className="space-y-1 text-slate-600 list-disc pl-4">
                          {activeRoleDef.restrictions.map((res) => (
                            <li key={res}>{res}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Admin-Only RBAC Management Panel */}
            {permissions.canManageRoles && (
              <section className="space-y-6 border-t border-slate-200 pt-5">
                <div className="space-y-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                      Kelola Akun Username &amp; Password (Khusus Admin Teknis)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Tambah akun atau reset password serta peran akses. Admin mengelola teknis akun, sedangkan operasional kebun tetap dipegang Pembina.
                    </p>
                  </div>

                  <form
                    onSubmit={handleLocalAccountSubmit}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                  >
                    <label className="sm:col-span-3 text-xs font-medium text-slate-700">
                      Username
                      <input
                        type="text"
                        required
                        pattern="[a-z0-9._-]{3,40}"
                        placeholder="Contoh: siswa.senin"
                        value={accUsername}
                        onChange={(e) => setAccUsername(e.target.value.toLowerCase())}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs min-h-[38px]"
                      />
                    </label>
                    <label className="sm:col-span-3 text-xs font-medium text-slate-700">
                      Nama Lengkap
                      <input
                        type="text"
                        required
                        placeholder="Nama Pengguna"
                        value={accName}
                        onChange={(e) => setAccName(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs min-h-[38px]"
                      />
                    </label>
                    <label className="sm:col-span-3 text-xs font-medium text-slate-700">
                      Peran Akses
                      <StyledSelect
                        compact
                        wrapperClassName="mt-1"
                        value={accRole}
                        onChange={(e) => setAccRole(e.target.value as UserRole)}
                      >
                        {ALL_USER_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_DEFINITIONS[r].label}
                          </option>
                        ))}
                      </StyledSelect>
                    </label>
                    <label className="sm:col-span-3 text-xs font-medium text-slate-700">
                      Password{' '}
                      {localAccountsList.some((a) => a.username === accUsername.trim().toLowerCase())
                        ? '(Opsional Reset)'
                        : '(Wajib)'}
                      <input
                        type="password"
                        minLength={6}
                        maxLength={128}
                        autoComplete="new-password"
                        placeholder="Min. 6 karakter"
                        value={accPassword}
                        onChange={(e) => setAccPassword(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs min-h-[38px]"
                      />
                    </label>
                    <label
                      className={`${accRole === 'siswa' ? 'sm:col-span-4' : 'sm:col-span-6'} text-xs font-medium text-slate-700`}
                    >
                      Jabatan / Kelas (Opsional)
                      <input
                        type="text"
                        placeholder="Contoh: XII F6 / Pembina IRMA"
                        value={accJabatan}
                        onChange={(e) => setAccJabatan(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs min-h-[38px]"
                      />
                    </label>
                    {accRole === 'siswa' && (
                      <label className="sm:col-span-4 text-xs font-medium text-slate-700">
                        Kelompok Awal Siswa
                        <StyledSelect
                          compact
                          wrapperClassName="mt-1"
                          value={accGroupId}
                          onChange={(e) => setAccGroupId(e.target.value as GardenGroup)}
                        >
                          {GARDEN_GROUPS.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </StyledSelect>
                      </label>
                    )}
                    <div
                      className={`${accRole === 'siswa' ? 'sm:col-span-4' : 'sm:col-span-6'} flex justify-end gap-2`}
                    >
                      <button
                        type="submit"
                        disabled={savingAccount}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 min-h-[38px]"
                      >
                        <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                        {savingAccount ? 'Menyimpan...' : 'Simpan / Reset Akun'}
                      </button>
                    </div>
                  </form>

                  {onProvisionMemberAccounts && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-emerald-950 flex flex-wrap items-center gap-2">
                            <UserCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                            <span>Aktivasi Massal Akun 21 Anggota Piket IRMA (Senin–Jumat)</span>
                            <span className="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-mono text-emerald-900">
                              {
                                OFFICIAL_IRMA_MEMBERS.filter((m) =>
                                  localAccountsList.some((a) => a.username === m.username),
                                ).length
                              }
                              /{OFFICIAL_IRMA_MEMBERS.length} Aktif
                            </span>
                          </div>
                          <p className="text-[11px] text-emerald-900/85 mt-0.5">
                            Buat atau reset password sekaligus untuk seluruh 21 anggota agar Pembina dapat memantau catatan piket harian per anggota secara akurat.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
                          <button
                            type="button"
                            onClick={handleDownloadMemberUsernamesCsv}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            Unduh Daftar Username (.csv)
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowMemberDirectory((prev) => !prev)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                          >
                            {showMemberDirectory ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                                Sembunyikan Daftar
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                Lihat 21 Username Anggota
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={handleProvisionBatchSubmit}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
                      >
                        <label className="sm:col-span-5 text-xs font-medium text-slate-700">
                          Password Awal Massal (1 sama, atau 21 pisah koma)
                          <input
                            type="password"
                            required
                            maxLength={3500}
                            autoComplete="new-password"
                            placeholder="1 password atau 21 password pisah koma (,)"
                            value={batchPassword}
                            onChange={(e) => setBatchPassword(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs min-h-[38px]"
                          />
                          {parsedBatchProvision.mode === 'comma' && (
                            <span
                              className={`block mt-1 text-[11px] ${
                                parsedBatchProvision.valid ? 'text-emerald-800' : 'text-amber-800'
                              }`}
                            >
                              {parsedBatchProvision.valid
                                ? '21/21 password siswa valid sesuai urutan daftar.'
                                : parsedBatchProvision.error}
                            </span>
                          )}
                        </label>
                        <label className="sm:col-span-4 inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pb-2">
                          <input
                            type="checkbox"
                            checked={batchOverwrite}
                            onChange={(e) => setBatchOverwrite(e.target.checked)}
                            className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                          />
                          <span>Timpa password akun anggota yang sudah ada</span>
                        </label>
                        <div className="sm:col-span-3 flex justify-end">
                          <button
                            type="submit"
                            disabled={provisioningBatch || !parsedBatchProvision.valid}
                            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 min-h-[38px] whitespace-nowrap cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            {provisioningBatch ? 'Memproses...' : 'Aktifkan 21 Akun'}
                          </button>
                        </div>
                      </form>

                      {showMemberDirectory && (
                        <div className="rounded-lg border border-emerald-200 bg-white p-3 max-h-60 overflow-y-auto">
                          <div className="text-[11px] font-semibold text-slate-800 mb-2">
                            Daftar Username Resmi 21 Anggota IRMA (Senin–Jumat) — Klik &quot;Atur&quot; untuk reset password per anggota
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            {OFFICIAL_IRMA_MEMBERS.map((m) => {
                              const isActive = localAccountsList.some((a) => a.username === m.username);
                              return (
                                <div
                                  key={m.username}
                                  className="flex items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50/80 px-2.5 py-1.5"
                                >
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 truncate">
                                      {m.displayName}{' '}
                                      <span className="text-slate-500 font-normal">({m.className})</span>
                                    </div>
                                    <div className="text-[10px] text-slate-500">{m.groupId}</div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="font-mono text-slate-800 bg-white border border-slate-200 rounded px-1.5 py-0.5">
                                      {m.username}
                                    </span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                        isActive
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-slate-200 text-slate-600'
                                      }`}
                                    >
                                      {isActive ? 'Aktif' : 'Belum'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleSelectOfficialMemberForEdit(m)}
                                      className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                                    >
                                      Atur
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-800">
                      Daftar Akun Login Password Aktif ({localAccountsList.length})
                    </div>
                    {localAccountsList.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 p-4 text-xs text-slate-500 text-center">
                        Belum ada akun login password tersimpan di server.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                        {localAccountsList.map((acc) => {
                          const def = ROLE_DEFINITIONS[acc.role];
                          const isCurrentAcc = activeUsername === acc.username;
                          return (
                            <div
                              key={acc.username}
                              className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900">
                                    {acc.displayName}
                                  </span>
                                  <span className="font-mono text-[11px] rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                                    @{acc.username}
                                  </span>
                                  {acc.role === 'siswa' && acc.groupId && (
                                    <span className="rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                      {acc.groupId}
                                    </span>
                                  )}
                                  {isCurrentAcc && (
                                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                      Akun Anda
                                    </span>
                                  )}
                                  {acc.jabatan && (
                                    <span className="text-slate-500">· {acc.jabatan}</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${def.badgeClass}`}
                                >
                                  {def.shortLabel}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleSelectAccountForEdit(acc)}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Ubah / Reset
                                </button>
                                {!isCurrentAcc && acc.source === 'local' && (
                                  <button
                                    type="button"
                                    disabled={deletingUsername === acc.username}
                                    onClick={() => void handleDeleteAccount(acc.username)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                                    Hapus
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}

            {/* 5-Role Overview Reference Matrix */}
            <section className="border-t border-slate-100 pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-800">
                Struktur Pemisahan Kewenangan Aplikasi KEMAS
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {ALL_USER_ROLES.map((r) => {
                  const def = ROLE_DEFINITIONS[r];
                  const isCurrent = userRole === r;
                  return (
                    <div
                      key={r}
                      className={`rounded-xl border p-3 text-xs space-y-1 ${
                        isCurrent ? 'border-emerald-600 bg-emerald-50/50' : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${def.badgeClass}`}
                        >
                          {def.shortLabel}
                        </span>
                        <span className="text-[10px] text-slate-500">{def.unitLabel}</span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">{def.summary}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: STUDENT GROUPS & DAILY PICKET MONITORING (PEMBINA ONLY) */}
        {resolvedTab === 'groups' && permissions.canManageGroups && (
          <div className="space-y-4">
            <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <CalendarDays className="w-4 h-4 text-sky-800" aria-hidden="true" />
                Kendali Kelompok &amp; Pemantauan Petugas Piket Harian (Pembina IRMA)
              </div>
              <p className="text-sky-900/90 leading-relaxed">
                Pantau kepatuhan piket harian setiap anggota (Senin–Jumat), status Paraf Pembina hari ini, total catatan jurnal, dan atur perpindahan kelompok bila diperlukan.
              </p>
            </div>

            {/* Monitoring KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500">Total Anggota Terdaftar</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {groupMonitoringStats.total}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                <div className="text-[11px] text-emerald-900">Lapor Piket Hari Ini</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-800 mt-0.5">
                  {groupMonitoringStats.loggedToday}
                </div>
              </div>
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3">
                <div className="text-[11px] text-sky-900">Sudah Paraf Pembina</div>
                <div className="text-lg font-bold font-mono tabular-nums text-sky-900 mt-0.5">
                  {groupMonitoringStats.parafedToday}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-[11px] text-slate-500">Akun Login Aktif</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {groupMonitoringStats.activeAccounts}/{groupMonitoringStats.total}
                </div>
              </div>
            </div>

            {/* Day Filter Bar */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  {id: 'TODAY', label: `Hari Ini (${todayIndonesianDay})`},
                  {id: 'ALL', label: `Semua (${studentGroupsList.length})`},
                  {id: 'Senin', label: 'Senin'},
                  {id: 'Selasa', label: 'Selasa'},
                  {id: 'Rabu', label: 'Rabu'},
                  {id: 'Kamis', label: 'Kamis'},
                  {id: 'Jumat', label: 'Jumat'},
                ] as {id: 'TODAY' | 'ALL' | PicketDay; label: string}[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPicketFilterDay(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    picketFilterDay === tab.id
                      ? 'bg-emerald-800 text-white shadow-sm font-semibold'
                      : 'text-slate-600 hover:bg-white/80 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredStudentGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                Tidak ada petugas piket terjadwal untuk filter hari ini ({todayIndonesianDay}). Pilih tab &quot;Semua&quot; atau hari piket Senin–Jumat untuk melihat semua 21 anggota.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white max-h-[420px] overflow-y-auto">
                {filteredStudentGroups.map((student) => (
                  <div
                    key={student.key}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-slate-900">{student.displayName}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                          @{student.username || student.key}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            student.accountActive
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {student.accountActive ? 'Akun Aktif' : 'Belum Aktivasi'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        {student.jabatan && <span>{student.jabatan}</span>}
                        <span>·</span>
                        <span className="font-mono tabular-nums">
                          Total {student.totalJournals ?? 0} jurnal
                        </span>
                        {student.lastJournalDate && (
                          <>
                            <span>·</span>
                            <span className="font-mono tabular-nums">
                              Terakhir: {student.lastJournalDate}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {student.todayLogged ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${
                            student.todayParafed
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-sky-200 bg-sky-50 text-sky-800'
                          }`}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {student.todayParafed ? 'Diparaf Pembina' : 'Sudah Lapor Hari Ini'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          Belum Lapor Hari Ini
                        </span>
                      )}

                      <StyledSelect
                        compact
                        aria-label={`Kelompok piket untuk ${student.displayName}`}
                        value={normalizeGardenGroup(student.groupId)}
                        disabled={updatingGroupKey === student.key}
                        onChange={(e) =>
                          void handleAssignGroup(student.key, e.target.value as GardenGroup)
                        }
                      >
                        {GARDEN_GROUPS.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </StyledSelect>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: AUDIT LOG (ADMIN, PEMBINA, WAKASEK, KEPSEK) */}
        {resolvedTab === 'audit' && permissions.canViewAuditLog && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl">
                {(Object.keys(AUDIT_CATEGORY_LABELS) as ('ALL' | AuditLogCategory)[]).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setAuditFilter(cat)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                      auditFilter === cat
                        ? 'bg-white text-slate-900 shadow-sm font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {AUDIT_CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={refreshingAudit}
                onClick={() => void handleRefreshAudit()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 self-start sm:self-auto"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshingAudit ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Muat Ulang Log
              </button>
            </div>

            {filteredAuditLogs.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
                Belum ada catatan Audit Log untuk kategori ini.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white max-h-[420px] overflow-y-auto">
                {filteredAuditLogs.map((log) => {
                  const roleDef = ROLE_DEFINITIONS[log.actorRole];
                  return (
                    <div
                      key={log.id}
                      className={`p-3.5 text-xs space-y-1 ${
                        log.emergency ? 'bg-red-50/70' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {log.emergency && (
                            <span className="inline-flex items-center gap-1 rounded bg-red-700 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                              PEMULIHAN DARURAT
                            </span>
                          )}
                          <span className="font-mono font-semibold text-slate-900">
                            {log.action}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${roleDef.badgeClass}`}
                          >
                            {roleDef.shortLabel}
                          </span>
                          <span className="text-slate-600">{log.actorName}</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {log.timestamp.slice(0, 19).replace('T', ' ')}
                        </span>
                      </div>
                      <p className="text-slate-700">{log.summary}</p>
                      <div className="text-[11px] font-mono text-slate-400">
                        Target: {log.target} · Kategori: {AUDIT_CATEGORY_LABELS[log.category]}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: BACKUP & EMERGENCY RECOVERY (ADMIN ONLY) */}
        {resolvedTab === 'recovery' && permissions.canManageSystem && (
          <div className="space-y-5">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700 space-y-1">
              <div className="font-semibold text-slate-900">
                Pemeliharaan Sistem &amp; Pemulihan Teknis Darurat (Khusus Admin)
              </div>
              <p className="leading-relaxed">
                Admin bertindak sebagai administrator teknis aplikasi, bukan pengelola harian kebun. Ekspor cadangan rutin aman dilakukan kapan saja; sedangkan pemulihan teknis darurat (restore) hanya untuk keadaan darurat dan mewajibkan alasan yang dicatat permanen pada Audit Log.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  1. Cadangan Penuh Sistem (JSON)
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mengunduh snapshot lengkap data kebun, catatan pengawasan, pembagian kelompok siswa, dan peran RBAC.
                </p>
              </div>
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <DatabaseBackup className="w-4 h-4" aria-hidden="true" />
                {downloadingBackup ? 'Menyiapkan...' : 'Unduh Cadangan Penuh (.json)'}
              </button>
            </div>

            <form
              onSubmit={handleEmergencyRestoreSubmit}
              className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-red-950">
                    2. Pemulihan Teknis Darurat (Emergency Restore)
                  </div>
                  <p className="text-xs text-red-900/90 mt-0.5">
                    Aksi ini menimpa data operasional dengan snapshot cadangan dan akan ditandai merah sebagai PEMULIHAN DARURAT dalam Audit Log.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-medium text-slate-800">
                  Pilih File Cadangan (.json)
                  <div className="mt-1 flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      Pilih File Backup
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={(e) => void handleSelectBackupFile(e)}
                        className="sr-only"
                      />
                    </label>
                    <span className="text-xs font-mono text-slate-600 truncate">
                      {restoreFileName || 'Belum ada file dipilih'}
                    </span>
                  </div>
                </label>

                <label className="block text-xs font-medium text-slate-800">
                  Alasan Keadaan Darurat (Wajib, minimal 10 karakter)
                  <textarea
                    rows={2}
                    required
                    minLength={10}
                    maxLength={400}
                    value={restoreReason}
                    onChange={(e) => setRestoreReason(e.target.value)}
                    placeholder="Contoh: Pemulihan database akibat gangguan sinkronisasi server tanggal ..."
                    className="mt-1 w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-xs"
                  />
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={restoring || !restoreParsedJson || restoreReason.trim().length < 10}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50 min-h-[38px]"
                >
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  {restoring ? 'Memulihkan Sistem...' : 'Jalankan Pemulihan Darurat'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
