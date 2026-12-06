import type {
  DailyJournalEntry,
  GardenGroup,
  PhotoDocRecord,
  SyncMutation,
  UserRole,
} from '../types/garden';

export const BOOTSTRAP_ADMIN_EMAIL = 'kangdedecms@gmail.com';

export const ALL_USER_ROLES: UserRole[] = [
  'admin',
  'pembina',
  'wakasek',
  'kepsek',
  'siswa',
];

export const GARDEN_GROUPS: GardenGroup[] = [
  'Kelompok Senin',
  'Kelompok Selasa',
  'Kelompok Rabu',
  'Kelompok Kamis',
  'Kelompok Jumat',
];

export const DEFAULT_STUDENT_GROUP: GardenGroup = 'Kelompok Senin';

export function isValidGardenGroup(value: unknown): value is GardenGroup {
  return typeof value === 'string' && (GARDEN_GROUPS as string[]).includes(value);
}

export function normalizeGardenGroup(value: unknown): GardenGroup {
  return isValidGardenGroup(value) ? value : DEFAULT_STUDENT_GROUP;
}

export function isValidUserRole(value: unknown): value is UserRole {
  return (
    value === 'admin' ||
    value === 'pembina' ||
    value === 'wakasek' ||
    value === 'kepsek' ||
    value === 'siswa'
  );
}

export interface RoleDefinition {
  role: UserRole;
  label: string;
  shortLabel: string;
  unitLabel: string;
  summary: string;
  badgeClass: string;
  capabilities: string[];
  restrictions: string[];
}

export const ROLE_DEFINITIONS: Record<UserRole, RoleDefinition> = {
  admin: {
    role: 'admin',
    label: 'Admin Sistem (Teknis)',
    shortLabel: 'Admin',
    unitLabel: 'Administrator Teknis Aplikasi',
    summary:
      'Administrator teknis aplikasi (bukan pengelola kebun): fokus pada akun, peran RBAC, keamanan, konfigurasi teknis, backup, audit log, dan pemulihan darurat tercatat.',
    badgeClass: 'border-slate-300 bg-slate-100 text-slate-900',
    capabilities: [
      'Mengelola akun pengguna, penetapan peran RBAC (Admin, Pembina, Wakasek, Kepsek, Siswa), & keamanan akses',
      'Mengelola konfigurasi teknis domain QR, penghapusan data tanaman, backup penuh sistem, & pemantauan Audit Log',
      'Melakukan pemulihan teknis darurat (Emergency Restore) dengan alasan wajib tercatat di Audit Log',
    ],
    restrictions: [
      'Dilarang mengubah, memaraf, memverifikasi, atau menghapus jurnal maupun data operasional kebun secara rutin',
    ],
  },
  pembina: {
    role: 'pembina',
    label: 'Pembina IRMA (Operasional)',
    shortLabel: 'Pembina',
    unitLabel: 'Penanggung Jawab Operasional Kebun',
    summary:
      'Pemegang kendali penuh operasional kebun: mengelola tanaman, lahan, kelompok piket siswa, verifikasi & paraf jurnal/foto, pemeliharaan, panen/kas, refleksi, serta laporan resmi.',
    badgeClass: 'border-sky-300 bg-sky-50 text-sky-900',
    capabilities: [
      'Mengelola seluruh data tanaman ensiklopedia, tahap budidaya, kelompok piket siswa, & aturan jadwal perawatan',
      'Memeriksa, memberi/membatalkan Paraf Pembina pada jurnal harian, memverifikasi foto galeri, & menghapus catatan bermasalah',
      'Mengelola data panen, kas, refleksi akhir siklus Panca Waluya, & mencetak laporan resmi PDF/Excel (.xlsx)',
    ],
    restrictions: [
      'Tidak dapat mengubah konfigurasi teknis sistem, akun/password, maupun hak akses peran (RBAC)',
    ],
  },
  wakasek: {
    role: 'wakasek',
    label: 'Wakasek (Pengawas Program)',
    shortLabel: 'Wakasek',
    unitLabel: 'Pengawas Program',
    summary:
      'Pengawas program kebun dengan akses baca terhadap seluruh data operasional serta kewenangan memberikan catatan monitoring tanpa mengubah data operasional.',
    badgeClass: 'border-indigo-300 bg-indigo-50 text-indigo-900',
    capabilities: [
      'Membaca dashboard, analisis tahap budidaya, jurnal, jadwal, panen, kas, galeri, laporan, & audit log',
      'Memberikan Catatan Monitoring pengawasan program serta mengunduh laporan PDF/Excel (.xlsx)',
    ],
    restrictions: [
      'Mode Pengawas (Tanpa CRUD Operasional): tidak dapat menambah, mengubah, memaraf, atau menghapus data kebun',
    ],
  },
  kepsek: {
    role: 'kepsek',
    label: 'Kepala Sekolah (Evaluator)',
    shortLabel: 'Kepsek',
    unitLabel: 'Evaluator & Pengambil Kebijakan',
    summary:
      'Evaluator dan pengambil kebijakan dengan akses baca terhadap dashboard, laporan, dokumentasi, capaian program, serta kewenangan memberikan arahan evaluasi.',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
    capabilities: [
      'Membaca dashboard capaian program, laporan resmi, dokumentasi, & audit log',
      'Memberikan Arahan Evaluasi Kebijakan tanpa mengubah data operasional, serta mengunduh laporan PDF/Excel (.xlsx)',
    ],
    restrictions: [
      'Mode Evaluator (Tanpa CRUD Operasional): tidak dapat menambah, mengubah, memaraf, atau menghapus data kebun',
    ],
  },
  siswa: {
    role: 'siswa',
    label: 'Siswa / Anggota IRMA',
    shortLabel: 'Siswa',
    unitLabel: 'Pelaksana & Pencatat Kelompok',
    summary:
      'Pelaksana dan pencatat kegiatan kebun: menginput dan memperbaiki jurnal kelompoknya sendiri sebelum diverifikasi Pembina, serta mencatat siram/panen/kas kelompok.',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    capabilities: [
      'Mengisi Catat Jurnal & Dokumentasi Terpadu untuk kelompok piketnya sendiri',
      'Memperbaiki jurnal kelompoknya sendiri selama belum diverifikasi / diberi Paraf oleh Pembina',
      'Menandai tugas siram/pupuk serta mencatat hasil panen, kas kelompok, & laporan mingguan',
    ],
    restrictions: [
      'Dilarang mengakses data kelompok lain, mengubah jurnal setelah diparaf Pembina, atau memberi Paraf/Verifikasi',
    ],
  },
};

export interface RolePermissions {
  role: UserRole | null;
  isAuthenticated: boolean;
  isReadOnlySupervisor: boolean;
  canCreateJournal: boolean;
  canEditOwnJournal: boolean;
  canParafJournal: boolean;
  canVerifyPhoto: boolean;
  canToggleReminder: boolean;
  canEditScheduleSettings: boolean;
  canCreateHarvest: boolean;
  canCreateFinance: boolean;
  canLogWeeklyReport: boolean;
  canEditReflection: boolean;
  canExportReports: boolean;
  canManagePlants: boolean;
  canDeletePlants: boolean;
  canManageGroups: boolean;
  canEditQrDomain: boolean;
  canDeleteJournalOrPhoto: boolean;
  canDeleteHarvestOrFinance: boolean;
  canDeleteWeeklyReport: boolean;
  canManageRoles: boolean;
  canManageSystem: boolean;
  canViewAuditLog: boolean;
  canAddMonitoringNote: boolean;
  canAddEvaluationDirection: boolean;
}

export function getPermissionsForRole(role: UserRole | null): RolePermissions {
  if (!role) {
    return {
      role: null,
      isAuthenticated: false,
      isReadOnlySupervisor: false,
      canCreateJournal: false,
      canEditOwnJournal: false,
      canParafJournal: false,
      canVerifyPhoto: false,
      canToggleReminder: false,
      canEditScheduleSettings: false,
      canCreateHarvest: false,
      canCreateFinance: false,
      canLogWeeklyReport: false,
      canEditReflection: false,
      canExportReports: false,
      canManagePlants: false,
      canDeletePlants: false,
      canManageGroups: false,
      canEditQrDomain: false,
      canDeleteJournalOrPhoto: false,
      canDeleteHarvestOrFinance: false,
      canDeleteWeeklyReport: false,
      canManageRoles: false,
      canManageSystem: false,
      canViewAuditLog: false,
      canAddMonitoringNote: false,
      canAddEvaluationDirection: false,
    };
  }

  const isAdmin = role === 'admin';
  const isPembina = role === 'pembina';
  const isWakasek = role === 'wakasek';
  const isKepsek = role === 'kepsek';
  const isSupervisor = isWakasek || isKepsek;
  const isSiswa = role === 'siswa';

  return {
    role,
    isAuthenticated: true,
    isReadOnlySupervisor: isSupervisor,
    canCreateJournal: isSiswa,
    canEditOwnJournal: isSiswa,
    canParafJournal: isPembina,
    canVerifyPhoto: isPembina,
    canToggleReminder: isPembina || isSiswa,
    canEditScheduleSettings: isPembina,
    canCreateHarvest: isPembina || isSiswa,
    canCreateFinance: isPembina || isSiswa,
    canLogWeeklyReport: isPembina || isSiswa,
    canEditReflection: isPembina,
    canExportReports: isPembina || isSupervisor || isAdmin,
    canManagePlants: isPembina,
    canDeletePlants: isAdmin || isPembina,
    canManageGroups: isPembina,
    canEditQrDomain: isAdmin,
    canDeleteJournalOrPhoto: isPembina,
    canDeleteHarvestOrFinance: isPembina,
    canDeleteWeeklyReport: isPembina,
    canManageRoles: isAdmin,
    canManageSystem: isAdmin,
    canViewAuditLog: isAdmin || isPembina || isSupervisor,
    canAddMonitoringNote: isWakasek,
    canAddEvaluationDirection: isKepsek,
  };
}

export function canApplyServerMutation(
  role: UserRole,
  action: SyncMutation['action'],
  payload?: unknown,
): {allowed: boolean; reason?: string} {
  if (role === 'admin') {
    if (action === 'DELETE_PLANT') {
      return {allowed: true};
    }
    return {
      allowed: false,
      reason:
        'Pemisahan kewenangan: Admin hanya mengelola teknis aplikasi, akun, keamanan, domain QR, backup, pemulihan darurat, serta penghapusan data tanaman — bukan perubahan jurnal operasional.',
    };
  }

  const perms = getPermissionsForRole(role);
  const canWriteOperationalState = role === 'pembina' || role === 'siswa';

  switch (action) {
    case 'ADD_JOURNAL': {
      if (!perms.canCreateJournal) {
        return {
          allowed: false,
          reason: 'Formulir Catat Jurnal hanya tersedia untuk akun Siswa (Pelaksana Kegiatan).',
        };
      }
      const entry = payload as Partial<DailyJournalEntry> | undefined;
      if (entry?.supervisorInitials) {
        return {allowed: false, reason: 'Hanya Pembina yang dapat mengisi Paraf Pembina.'};
      }
      return {allowed: true};
    }
    case 'UPDATE_JOURNAL': {
      if (!perms.canEditOwnJournal) {
        return {
          allowed: false,
          reason: 'Hanya Siswa yang dapat memperbaiki jurnal kelompoknya sebelum diverifikasi Pembina.',
        };
      }
      const entry = payload as Partial<DailyJournalEntry> | undefined;
      if (entry?.supervisorInitials) {
        return {allowed: false, reason: 'Siswa tidak diperbolehkan mengubah Paraf Pembina.'};
      }
      return {allowed: true};
    }
    case 'DELETE_JOURNAL':
      return perms.canDeleteJournalOrPhoto
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menghapus catatan jurnal operasional.'};
    case 'TOGGLE_JOURNAL_PARAF':
      return perms.canParafJournal
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat memberi atau membatalkan Paraf Pembina.'};
    case 'TOGGLE_REMINDER':
      return perms.canToggleReminder
        ? {allowed: true}
        : {allowed: false, reason: 'Peran Anda bersifat baca-saja untuk jadwal perawatan.'};
    case 'ADD_HARVEST':
      return perms.canCreateHarvest
        ? {allowed: true}
        : {allowed: false, reason: 'Peran Anda tidak memiliki hak mencatat panen.'};
    case 'DELETE_HARVEST':
      return perms.canDeleteHarvestOrFinance
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menghapus data panen.'};
    case 'ADD_FINANCE':
      return perms.canCreateFinance
        ? {allowed: true}
        : {allowed: false, reason: 'Peran Anda tidak memiliki izin mencatat kas.'};
    case 'DELETE_FINANCE':
      return perms.canDeleteHarvestOrFinance
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menghapus data kas.'};
    case 'ADD_PHOTO': {
      if (!perms.canCreateJournal) {
        return {
          allowed: false,
          reason: 'Unggah dokumentasi melalui Catat Jurnal hanya tersedia untuk akun Siswa.',
        };
      }
      const photo = payload as Partial<PhotoDocRecord> | undefined;
      if (photo?.verifiedByAdvisor) {
        return {allowed: false, reason: 'Hanya Pembina yang dapat memverifikasi dokumentasi foto.'};
      }
      return {allowed: true};
    }
    case 'DELETE_PHOTO':
      return perms.canDeleteJournalOrPhoto
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menghapus foto galeri.'};
    case 'TOGGLE_PHOTO_VERIFY':
      return perms.canVerifyPhoto
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat memverifikasi dokumentasi foto.'};
    case 'ADD_PLANT':
      return perms.canManagePlants
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menambah data tanaman & lahan.'};
    case 'DELETE_PLANT':
      return perms.canDeletePlants
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Admin atau Pembina yang dapat menghapus data tanaman.'};
    case 'LOG_WEEKLY_REPORT':
      return perms.canLogWeeklyReport
        ? {allowed: true}
        : {allowed: false, reason: 'Peran Anda tidak dapat mencatat laporan mingguan operasional.'};
    case 'DELETE_WEEKLY_REPORT':
      return perms.canDeleteWeeklyReport
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat menghapus riwayat laporan mingguan.'};
    case 'UPDATE_REFLECTION':
      return perms.canEditReflection
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat mengubah refleksi siklus operasional.'};
    case 'UPDATE_NOTIF_SETTINGS':
      return perms.canEditScheduleSettings
        ? {allowed: true}
        : {allowed: false, reason: 'Hanya Pembina yang dapat mengubah aturan jadwal kebun.'};
    case 'REPLACE_STATE':
      return canWriteOperationalState
        ? {allowed: true}
        : {allowed: false, reason: 'Peran Anda tidak dapat mengubah data operasional kebun.'};
    default:
      return {allowed: false, reason: 'Aksi sinkronisasi tidak dikenali.'};
  }
}
