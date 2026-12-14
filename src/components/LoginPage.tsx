import React, {useMemo, useState} from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Sprout,
  Upload,
  Users,
} from 'lucide-react';
import {
  OFFICIAL_IRMA_MEMBERS,
  parseBatchMemberPasswordsInput,
} from '../lib/memberRoster';
import {ALL_USER_ROLES, ROLE_DEFINITIONS} from '../lib/rbac';
import type {AuthStatus, GardenMetadata, PicketDay, UserRole} from '../types/garden';
import {LoginInstallCard} from './PWAInstallButton';

interface LoginPageProps {
  metadata: GardenMetadata;
  authStatus: AuthStatus;
  authError: string | null;
  onClearAuthError: () => void;
  onLoginWithPassword: (username: string, password: string) => Promise<void>;
  onSetupInitialPasswords: (
    passwords: Record<UserRole, string>,
    membersPassword?: string,
    memberPasswords?: Record<string, string>,
  ) => Promise<void>;
  onRestoreFromBackup?: (backup: unknown) => Promise<number>;
  onSyncDatabase?: () => Promise<{hasAccounts: boolean; count: number; message: string}>;
}

const ROLE_DEFAULT_USERNAMES: Record<UserRole, string> = {
  admin: 'admin',
  pembina: 'pembina',
  wakasek: 'wakasek',
  kepsek: 'kepsek',
  siswa: 'siswa',
};

const PICKET_DAYS: PicketDay[] = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'];

export const LoginPage: React.FC<LoginPageProps> = ({
  metadata,
  authStatus,
  authError,
  onClearAuthError,
  onLoginWithPassword,
  onSetupInitialPasswords,
  onRestoreFromBackup,
  onSyncDatabase,
}) => {
  // Always land directly on the Login form when opening the web app
  const [activeView, setActiveView] = useState<'login' | 'setup'>('login');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncingDb, setSyncingDb] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [setupDoneNotice, setSetupDoneNotice] = useState<string | null>(null);

  const [setupPasswords, setSetupPasswords] = useState<Record<UserRole, string>>({
    admin: '',
    pembina: '',
    wakasek: '',
    kepsek: '',
    siswa: '',
  });
  const [membersPassword, setMembersPassword] = useState('');
  const [showSetupPasswords, setShowSetupPasswords] = useState(false);
  const [showSetupRoster, setShowSetupRoster] = useState(false);

  const [showMemberPicker, setShowMemberPicker] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [memberDayFilter, setMemberDayFilter] = useState<'ALL' | PicketDay>('ALL');
  const backupInputRef = React.useRef<HTMLInputElement | null>(null);

  const configuredSet = useMemo(
    () => new Set(authStatus.configuredUsernames.map((u) => u.toLowerCase())),
    [authStatus.configuredUsernames],
  );

  const activeMembersCount = useMemo(
    () => OFFICIAL_IRMA_MEMBERS.filter((m) => configuredSet.has(m.username)).length,
    [configuredSet],
  );

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return OFFICIAL_IRMA_MEMBERS.filter((m) => {
      if (memberDayFilter !== 'ALL' && m.picketDay !== memberDayFilter) return false;
      if (!q) return true;
      return (
        m.displayName.toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q) ||
        m.className.toLowerCase().includes(q) ||
        m.picketDay.toLowerCase().includes(q)
      );
    });
  }, [memberDayFilter, memberSearch]);

  const parsedMembersBatch = useMemo(
    () => parseBatchMemberPasswordsInput(membersPassword, {allowEmpty: true}),
    [membersPassword],
  );

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearAuthError();
    setSubmitting(true);
    try {
      await onLoginWithPassword(username, password);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Gagal masuk dengan username & password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    onClearAuthError();
    for (const r of ALL_USER_ROLES) {
      if ((setupPasswords[r] || '').length < 6) {
        setLocalError(
          `Password untuk akun "${ROLE_DEFAULT_USERNAMES[r]}" (${ROLE_DEFINITIONS[r].shortLabel}) minimal 6 karakter.`,
        );
        return;
      }
    }
    if (!parsedMembersBatch.valid) {
      setLocalError(parsedMembersBatch.error);
      return;
    }
    setSubmitting(true);
    try {
      await onSetupInitialPasswords(
        setupPasswords,
        parsedMembersBatch.mode === 'single' ? parsedMembersBatch.sharedPassword : undefined,
        parsedMembersBatch.mode === 'comma' ? parsedMembersBatch.memberPasswords : undefined,
      );
      setSetupDoneNotice(
        `5 akun peran utama dan seluruh ${OFFICIAL_IRMA_MEMBERS.length} akun anggota siswa (Senin–Jumat) berhasil disimpan & disinkronkan ke database! Silakan login memakai username masing-masing.`,
      );
      setSetupPasswords({admin: '', pembina: '', wakasek: '', kepsek: '', siswa: ''});
      setMembersPassword('');
      setUsername('');
      setPassword('');
      setActiveView('login');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Gagal mengaktifkan password awal akun.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickMemberUsername = (memberUsername: string) => {
    setUsername(memberUsername);
    setLocalError(null);
    onClearAuthError();
  };

  const handleSyncDatabase = async () => {
    if (!onSyncDatabase) return;
    setLocalError(null);
    setSetupDoneNotice(null);
    onClearAuthError();
    setSyncingDb(true);
    try {
      const res = await onSyncDatabase();
      if (res.hasAccounts) {
        setSetupDoneNotice(res.message);
        setActiveView('login');
      } else {
        setSetupDoneNotice(res.message);
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Gagal menyinkronkan akun dari database cloud.',
      );
    } finally {
      setSyncingDb(false);
    }
  };

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onRestoreFromBackup) return;
    setLocalError(null);
    onClearAuthError();
    setRestoringBackup(true);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as unknown;
      const count = await onRestoreFromBackup(parsed);
      setSetupDoneNotice(
        `Berhasil memulihkan ${count} akun database & data kebun dari berkas backup! Silakan langsung masuk dengan username dan password Anda.`,
      );
      setActiveView('login');
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Gagal membaca berkas backup JSON. Pastikan formatnya valid.',
      );
    } finally {
      setRestoringBackup(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen bg-[#F4F7F4] text-slate-900 flex flex-col justify-between px-4 py-8 sm:py-12">
      <div className="w-full max-w-5xl mx-auto my-auto grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
        {/* Left Brand Card */}
        <section className="lg:col-span-5 rounded-3xl border border-emerald-900/10 bg-emerald-950 text-white p-6 sm:p-8 flex flex-col justify-between shadow-lg">
          <div className="space-y-6">
            <div className="inline-flex items-center gap-2.5 rounded-2xl bg-white px-3.5 py-2 shadow-sm">
              <img
                src="/assets/aistudio/images__1__848b234c.jpg"
                alt="Logo SMA Negeri 2 Ciamis"
                className="h-9 w-auto object-contain"
              />
              <span className="h-6 w-px bg-slate-200" aria-hidden="true" />
              <img
                src="/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png"
                alt="Logo IRMA Nurul Ihsan"
                className="h-9 w-auto object-contain"
              />
            </div>

            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                <Sprout className="w-4 h-4" aria-hidden="true" />
                {metadata.schoolName} · {metadata.academicYear}
              </div>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                KEMAS · Kebun Ekskul {metadata.clubName}
              </h1>
              <p className="mt-3 text-xs sm:text-sm text-emerald-100/85 leading-relaxed">
                Sistem Informasi Jurnal Harian, Jadwal Piket Penyiraman, Analisis Tahap Budidaya, Panen, Kas, Pengawasan, dan Laporan Resmi.
              </p>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/5 p-4 text-xs text-emerald-100/85 leading-relaxed space-y-2">
              <div className="font-semibold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
                Akses Terkendali Berbasis Peran
              </div>
              <p>
                Setiap pengguna—termasuk seluruh {OFFICIAL_IRMA_MEMBERS.length} anggota siswa piket Senin–Jumat—masuk menggunakan username &amp; password masing-masing dari database aplikasi sesuai pembagian kewenangan administrasi teknis, operasional kebun, pencatatan kelompok, dan pengawasan sekolah.
              </p>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-white/10 text-[11px] text-emerald-100/70 leading-relaxed">
            Pembina: {metadata.advisors.join(' · ')}
            <br />
            Lokasi: {metadata.locationName}
          </div>
        </section>

        {/* Right Auth Card */}
        <section className="lg:col-span-7 rounded-3xl border border-slate-200/90 bg-white p-6 sm:p-8 shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex flex-col justify-center space-y-5">
          {setupDoneNotice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{setupDoneNotice}</span>
            </div>
          )}

          {activeError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="leading-relaxed">{activeError}</span>
            </div>
          )}

          {activeView === 'setup' ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    Aktivasi Awal Akun Database (Sekali Pakai)
                  </div>
                  <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
                    Buat Password 5 Akun Peran &amp; {OFFICIAL_IRMA_MEMBERS.length} Anggota Siswa
                  </h2>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Tetapkan kata sandi masing-masing (minimal 6 karakter). Seluruh {OFFICIAL_IRMA_MEMBERS.length} akun anggota siswa piket (Senin–Jumat) akan otomatis disimpan ke database cloud Firestore &amp; lokal saat aktivasi ini disimpan.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    setActiveView('login');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 self-start cursor-pointer min-h-[36px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Kembali ke Login
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowSetupRoster((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 hover:text-emerald-950 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  {showSetupRoster
                    ? 'Sembunyikan 21 Username Siswa'
                    : 'Lihat 21 Username Siswa yang Akan Dibuat'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSetupPasswords((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  {showSetupPasswords ? (
                    <>
                      <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      Sembunyikan Password
                    </>
                  ) : (
                    <>
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      Tampilkan Password
                    </>
                  )}
                </button>
              </div>

              {showSetupRoster && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 max-h-48 overflow-y-auto">
                  <div className="text-[11px] font-semibold text-emerald-950 mb-2">
                    Urutan {OFFICIAL_IRMA_MEMBERS.length} Akun Anggota Siswa (1–{OFFICIAL_IRMA_MEMBERS.length}, Senin–Jumat)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                    {OFFICIAL_IRMA_MEMBERS.map((m, idx) => {
                      const slotVal =
                        parsedMembersBatch.mode === 'comma' ? parsedMembersBatch.slots[idx] : undefined;
                      const slotOk = typeof slotVal === 'string' && slotVal.length >= 6 && slotVal.length <= 128;
                      return (
                        <div
                          key={m.username}
                          className="flex items-center justify-between gap-2 rounded-lg border border-emerald-100 bg-white px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">
                              {idx + 1}. {m.displayName}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {m.picketDay} · {m.className}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {parsedMembersBatch.mode === 'comma' && (
                              <span
                                className={`font-mono text-[10px] rounded px-1.5 py-0.5 font-semibold ${
                                  slotOk
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                #{idx + 1}
                              </span>
                            )}
                            <span className="font-mono text-[10px] rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">
                              {m.username}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ALL_USER_ROLES.map((role) => {
                  const def = ROLE_DEFINITIONS[role];
                  const uname = ROLE_DEFAULT_USERNAMES[role];
                  return (
                    <label
                      key={role}
                      className="block rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="font-semibold text-slate-900">{def.label}</span>
                        <span className="font-mono text-[11px] rounded bg-white border border-slate-200 px-1.5 py-0.5 text-slate-700">
                          user: {uname}
                        </span>
                      </div>
                      <input
                        type={showSetupPasswords ? 'text' : 'password'}
                        required
                        minLength={6}
                        maxLength={128}
                        autoComplete="new-password"
                        placeholder={`Password ${def.shortLabel} (min. 6 karakter)`}
                        value={setupPasswords[role]}
                        onChange={(e) =>
                          setSetupPasswords((prev) => ({...prev, [role]: e.target.value}))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none min-h-[38px]"
                      />
                    </label>
                  );
                })}

                <label className="block rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 text-xs sm:col-span-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <span className="font-semibold text-emerald-950">
                      Password {OFFICIAL_IRMA_MEMBERS.length} Anggota Siswa
                    </span>
                    <span className="text-[10px] font-medium text-emerald-800">
                      {parsedMembersBatch.mode === 'comma'
                        ? `Pemisah koma: ${parsedMembersBatch.slots.filter((s) => s.length >= 6).length}/${OFFICIAL_IRMA_MEMBERS.length} siap`
                        : 'Opsional · 1 password atau 21 pisah koma (,)'}
                    </span>
                  </div>
                  <input
                    type={showSetupPasswords ? 'text' : 'password'}
                    maxLength={3500}
                    autoComplete="new-password"
                    placeholder="Kosongkan = samakan Siswa, atau isi 21 password pisah koma (pw1, pw2, ...)"
                    value={membersPassword}
                    onChange={(e) => setMembersPassword(e.target.value)}
                    className="w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none min-h-[38px]"
                  />
                  <p
                    className={`mt-1.5 text-[11px] leading-relaxed ${
                      parsedMembersBatch.mode === 'comma'
                        ? parsedMembersBatch.valid
                          ? 'text-emerald-800 font-medium'
                          : 'text-amber-800 font-medium'
                        : 'text-slate-500'
                    }`}
                  >
                    {parsedMembersBatch.mode === 'comma'
                      ? parsedMembersBatch.valid
                        ? `21/21 password siswa berbeda siap disimpan sesuai urutan daftar 1–${OFFICIAL_IRMA_MEMBERS.length}.`
                        : parsedMembersBatch.error
                      : `Kosongkan = samakan dengan password Siswa. Untuk password berbeda tiap akun, pisahkan tepat ${OFFICIAL_IRMA_MEMBERS.length} password dengan koma (,).`}
                  </p>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 transition-colors min-h-[46px] cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                {submitting
                  ? 'Mengaktifkan Akun...'
                  : `Simpan & Aktifkan 5 Peran + ${OFFICIAL_IRMA_MEMBERS.length} Akun Siswa`}
              </button>

              {onRestoreFromBackup && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 leading-relaxed">
                    Sudah pernah membuat password di perangkat lain atau punya file backup?
                  </span>
                  <input
                    ref={backupInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleRestoreBackupFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={restoringBackup}
                    onClick={() => backupInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer min-h-[34px]"
                  >
                    <Upload className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    {restoringBackup ? 'Memulihkan...' : 'Pulihkan Backup (.json)'}
                  </button>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div className="border-b border-slate-100 pb-4 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                      Masuk ke Aplikasi KEMAS
                    </h2>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Masukkan username dan password akun Anda yang terdaftar di database aplikasi.
                    </p>
                  </div>
                  {onSyncDatabase && (
                    <button
                      type="button"
                      disabled={syncingDb}
                      onClick={handleSyncDatabase}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-900 disabled:opacity-50 cursor-pointer min-h-[34px]"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-emerald-700 ${syncingDb ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      {syncingDb ? 'Menyinkronkan...' : 'Sinkronkan Database'}
                    </button>
                  )}
                </div>

                <label className="block text-xs font-medium text-slate-700">
                  Username
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    placeholder="Contoh: rifqii.nurfajar / pembina / admin"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none min-h-[44px]"
                  />
                </label>

                <label className="block text-xs font-medium text-slate-700">
                  Password
                  <div className="relative mt-1">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      placeholder="Masukkan password akun Anda"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-sm text-slate-900 focus:border-emerald-700 focus:outline-none min-h-[44px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 transition-colors min-h-[46px] cursor-pointer"
                >
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  {submitting ? 'Memverifikasi Akun...' : 'Masuk ke Aplikasi'}
                </button>
              </form>

              {/* Student Member Username Lookup */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowMemberPicker((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 text-left text-xs font-semibold text-slate-800 hover:text-emerald-900 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                    <span>
                      Cari Username Anggota Siswa ({activeMembersCount}/{OFFICIAL_IRMA_MEMBERS.length} Aktif)
                    </span>
                  </span>
                  {showMemberPicker ? (
                    <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                  )}
                </button>

                {showMemberPicker && (
                  <div className="space-y-2.5 pt-1 border-t border-slate-200/80">
                    {activeMembersCount < OFFICIAL_IRMA_MEMBERS.length && (
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
                        Sebagian akun anggota siswa belum diaktifkan. Admin dapat mengaktifkan seluruh 21 akun sekaligus melalui menu <strong>Akun &amp; Peran</strong>.
                      </p>
                    )}

                    <div className="flex flex-col sm:flex-row gap-2">
                      <label className="relative flex-1">
                        <Search
                          className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          placeholder="Cari nama, kelas, atau username..."
                          aria-label="Cari username anggota siswa"
                          className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-emerald-700 focus:outline-none min-h-[34px]"
                        />
                      </label>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setMemberDayFilter('ALL')}
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                            memberDayFilter === 'ALL'
                              ? 'bg-emerald-800 text-white'
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Semua
                        </button>
                        {PICKET_DAYS.map((day) => (
                          <button
                            key={day}
                            type="button"
                            onClick={() => setMemberDayFilter(day)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                              memberDayFilter === day
                                ? 'bg-emerald-800 text-white'
                                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {day}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {filteredMembers.map((m) => {
                        const isActive = configuredSet.has(m.username);
                        const isSelected = username.trim().toLowerCase() === m.username;
                        return (
                          <button
                            key={m.username}
                            type="button"
                            onClick={() => handlePickMemberUsername(m.username)}
                            className={`text-left rounded-lg border px-2.5 py-2 transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'border-emerald-700 bg-emerald-50'
                                : 'border-slate-200 bg-white hover:border-emerald-400 hover:bg-emerald-50/40'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-[11px] font-semibold text-slate-900 truncate">
                                {m.displayName}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {m.picketDay} · {m.className} ·{' '}
                                <span className="font-mono text-slate-700">{m.username}</span>
                              </div>
                            </div>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isActive
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {isActive ? 'Aktif' : 'Belum'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Hidden file input for .json backup recovery */}
              {onRestoreFromBackup && (
                <input
                  ref={backupInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleRestoreBackupFile}
                  className="hidden"
                />
              )}

              {/* Account sync / initial setup helper bar (non-blocking, below Login) */}
              {!authStatus.hasAccountsConfigured && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2 text-xs text-amber-950">
                    <Database className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="leading-relaxed">
                      <strong>Database akun di perangkat ini belum tersinkron.</strong> Jika password sudah pernah diisi, klik <em>Cek &amp; Sinkronkan Database</em> atau pulihkan file backup. Jika belum pernah dibuat sama sekali, aktifkan password awal.
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {onSyncDatabase && (
                      <button
                        type="button"
                        disabled={syncingDb}
                        onClick={handleSyncDatabase}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-700 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 cursor-pointer min-h-[36px]"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${syncingDb ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {syncingDb ? 'Memeriksa...' : 'Cek & Sinkronkan Database'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setLocalError(null);
                        setSetupDoneNotice(null);
                        setActiveView('setup');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer min-h-[36px]"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                      Buat / Aktivasi Password Awal
                    </button>
                    {onRestoreFromBackup && (
                      <button
                        type="button"
                        disabled={restoringBackup}
                        onClick={() => backupInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer min-h-[36px]"
                      >
                        <Upload className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                        {restoringBackup ? 'Memulihkan...' : 'Pulihkan Backup (.json)'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-slate-100">
            <LoginInstallCard />
          </div>
        </section>
      </div>
    </div>
  );
};
