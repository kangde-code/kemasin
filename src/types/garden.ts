export type GrowthStage =
  | 'Persiapan'
  | 'Semai'
  | 'Pindah tanam'
  | 'Pemeliharaan'
  | 'Panen'
  | 'Pengolahan/Pemasaran';

export type WeatherType = 'Cerah' | 'Berawan' | 'Hujan';

export type PicketDay =
  | 'Senin'
  | 'Selasa'
  | 'Rabu'
  | 'Kamis'
  | 'Jumat'
  | 'Sabtu'
  | 'Minggu';

export interface CultivationStep {
  tahap: string;
  hariKe: string;
  detail: string;
}

export interface PlantNutrition {
  phRange: string;
  fertilizer: string;
  wateringFrequency: string;
  sunlight: string;
  spacing: string;
  specialNotes: string;
}

export interface PlantProfile {
  id: string;
  slug: string;
  name: string;
  latinName: string;
  variety: string;
  plotName: string;
  imageUrl: string;
  plantedDate: string;
  cycleNumber: number;
  stage: GrowthStage;
  origin: string;
  cultivationProcess: CultivationStep[];
  utilization: string[];
  harvestCycleDays: number;
  germinationDays: string;
  transplantDays: string;
  nutritionNeeds: PlantNutrition;
}

export interface PicketScheduleItem {
  day: PicketDay;
  members: string[];
  wateringMorning: string;
  wateringEvening: string;
  fertilizingDay: boolean;
  fertilizingNote?: string;
}

export type UserRole = 'admin' | 'pembina' | 'wakasek' | 'kepsek' | 'siswa';

export type GardenGroup =
  | 'Kelompok Senin'
  | 'Kelompok Selasa'
  | 'Kelompok Rabu'
  | 'Kelompok Kamis'
  | 'Kelompok Jumat';

export interface UserRoleRecord {
  uid: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
  assignedByUid: string;
  createdAt?: string;
  updatedAt: string;
}

export interface RoleInviteRecord {
  email: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
  assignedByUid: string;
  createdAt?: string;
  updatedAt: string;
}

export type AuthMode = 'google' | 'password';

export interface LocalAuthUser {
  uid: string;
  username: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
}

export interface LocalAccountSummary {
  username: string;
  displayName: string;
  role: UserRole;
  jabatan?: string;
  groupId?: string;
  source: 'local' | 'env';
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthStatus {
  hasAccountsConfigured: boolean;
  configuredUsernames: string[];
  envConfiguredRoles: UserRole[];
  backendAvailable?: boolean;
}

export interface DailyJournalEntry {
  id: string;
  date: string;
  dayName: string;
  weekNumber: number;
  stage: GrowthStage;
  plantId: string;
  petugas: string[];
  weather: WeatherType;
  activities: {
    siramPagi: boolean;
    siramSore: boolean;
    gulma: boolean;
    pupuk: boolean;
    hama: boolean;
  };
  sample1Cm: number;
  sample2Cm: number;
  sample3Cm: number;
  leafCount: number;
  condition: string;
  issueAndAction: string;
  documented: boolean;
  photoId?: string;
  supervisorInitials: string;
  recorderName?: string;
  groupId?: string;
  authorUid?: string;
  createdAt: string;
}

export interface CareTaskReminder {
  id: string;
  type: 'Siram Pagi' | 'Siram Sore' | 'Pemupukan' | 'Cek Kesehatan Mingguan';
  plantId: string;
  plantName: string;
  plotName: string;
  dueTime: string;
  dueDate: string;
  frequencyLabel: string;
  completedToday: boolean;
  lastCompletedAt?: string;
}

export interface HarvestRecord {
  id: string;
  date: string;
  monthKey: string;
  cycle: number;
  plantId: string;
  plantName: string;
  quantityPlants: number;
  weightGrams: number;
  quality: 'Baik' | 'Sedang' | 'Kurang';
  utilization: 'Dijual' | 'Dibagikan' | 'Diolah';
  officer: string;
  notes: string;
  groupId?: string;
  authorUid?: string;
}

export interface FinanceRecord {
  id: string;
  date: string;
  description: string;
  quantity: number;
  unitPrice: number;
  income: number;
  expense: number;
  treasurerInitials: string;
  authorUid?: string;
}

export interface PhotoDocRecord {
  id: string;
  weekNumber: number;
  date: string;
  stage: GrowthStage;
  contentType: 'Foto' | 'Video' | 'Reels';
  officer: string;
  caption: string;
  imageUrl: string;
  instagramUrl: string;
  verifiedByAdvisor: boolean;
  groupId?: string;
  authorUid?: string;
}

export interface WeeklyReportLog {
  id: string;
  weekNumber: number;
  dateRange: string;
  recorderName?: string;
  pancaWaluyaReflection: string;
  instagramLink: string;
  summaryText: string;
  sentVia: string;
  sentAt: string;
  groupId?: string;
  authorUid?: string;
}

export interface CycleReflection {
  cageur: string;
  bageur: string;
  bener: string;
  pinter: string;
  singer: string;
  nilaiIslam: string;
  perbaikanBerikutnya: string;
}

export interface GardenPlotPin {
  id: string;
  name: string;
  label: string;
  category: 'bedengan' | 'fasilitas' | 'akses';
  plantSlug?: string;
  lat: number;
  lng: number;
  xPct: number;
  yPct: number;
  status: string;
  description: string;
}

export interface NotificationSettings {
  morningWateringTime: string;
  eveningWateringTime: string;
  fertilizerIntervalDays: number;
  weeklyHealthPushDay: PicketDay;
  pushEnabled: boolean;
  lastHealthPushSentAt?: string;
}

export interface GardenMetadata {
  clubName: string;
  schoolName: string;
  academicYear: string;
  advisors: string[];
  coordinator: string;
  secretary: string;
  treasurer: string;
  instagramTeam: string;
  locationName: string;
  coordinates: { lat: number; lng: number };
}

export interface GardenState {
  metadata: GardenMetadata;
  plants: PlantProfile[];
  picketSchedule: PicketScheduleItem[];
  journals: DailyJournalEntry[];
  careReminders: CareTaskReminder[];
  harvests: HarvestRecord[];
  finances: FinanceRecord[];
  photos: PhotoDocRecord[];
  weeklyReports: WeeklyReportLog[];
  cycleReflection: CycleReflection;
  plotPins: GardenPlotPin[];
  notificationSettings: NotificationSettings;
  updatedAt: string;
}

export type SupervisorNoteType = 'monitoring' | 'evaluasi';

export interface SupervisorNote {
  id: string;
  noteType: SupervisorNoteType;
  authorUid: string;
  authorName: string;
  authorRole: 'wakasek' | 'kepsek';
  targetArea: string;
  content: string;
  createdAt: string;
}

export type AuditLogCategory =
  | 'auth'
  | 'rbac'
  | 'operational'
  | 'supervision'
  | 'system_recovery';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUid: string;
  actorUsername?: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  category: AuditLogCategory;
  target: string;
  summary: string;
  emergency?: boolean;
}

export interface StudentGroupDirectoryEntry {
  key: string;
  username?: string;
  displayName: string;
  jabatan?: string;
  groupId: string;
  picketDay?: PicketDay;
  source: 'local' | 'google' | 'roster';
  accountActive?: boolean;
  totalJournals?: number;
  todayLogged?: boolean;
  todayParafed?: boolean;
  lastJournalDate?: string;
}

export interface SyncMutation {
  id: string;
  action:
    | 'ADD_JOURNAL'
    | 'UPDATE_JOURNAL'
    | 'DELETE_JOURNAL'
    | 'TOGGLE_JOURNAL_PARAF'
    | 'TOGGLE_REMINDER'
    | 'ADD_HARVEST'
    | 'DELETE_HARVEST'
    | 'ADD_FINANCE'
    | 'DELETE_FINANCE'
    | 'ADD_PHOTO'
    | 'DELETE_PHOTO'
    | 'TOGGLE_PHOTO_VERIFY'
    | 'ADD_PLANT'
    | 'DELETE_PLANT'
    | 'LOG_WEEKLY_REPORT'
    | 'DELETE_WEEKLY_REPORT'
    | 'UPDATE_REFLECTION'
    | 'UPDATE_NOTIF_SETTINGS'
    | 'REPLACE_STATE';
  payload: unknown;
  createdAt: string;
}
