import React from 'react';
import {
  Droplets,
  CheckCircle2,
  Circle,
  Bell,
  NotebookPen,
  Sprout,
  ArrowRight,
  Calendar,
} from 'lucide-react';
import {computeActiveAlerts, getIndonesianDayName} from '../lib/notifications';
import type {RolePermissions} from '../lib/rbac';
import type {
  GardenState,
  PlantProfile,
  SupervisorNote,
  SupervisorNoteType,
  UserRole,
} from '../types/garden';
import {GrowthCharts} from './GrowthCharts';
import {StageAnalysisDashboard} from './StageAnalysisDashboard';
import {SupervisorNotesPanel} from './SupervisorNotesPanel';
import {VegetableEncyclopedia} from './VegetableEncyclopedia';

interface OverviewSectionProps {
  state: GardenState;
  permissions: RolePermissions;
  userRole: UserRole | null;
  supervisorNotes: SupervisorNote[];
  onAddSupervisorNote: (input: {
    targetArea: string;
    content: string;
    noteType?: SupervisorNoteType;
  }) => Promise<void>;
  isOnline: boolean;
  pendingCount: number;
  onToggleReminder: (id: string) => Promise<void>;
  onOpenQuickLog: () => void;
  onNavigateTab: (
    tab: 'journal' | 'schedule' | 'harvest' | 'finance' | 'gallery' | 'report' | 'map',
  ) => void;
  onOpenPassport: (plant: PlantProfile) => void;
  onAddPlant: (plant: PlantProfile) => Promise<void>;
  onDeletePlant: (id: string) => Promise<void>;
}

export const OverviewSection: React.FC<OverviewSectionProps> = ({
  state,
  permissions,
  userRole,
  supervisorNotes,
  onAddSupervisorNote,
  isOnline,
  pendingCount,
  onToggleReminder,
  onOpenQuickLog,
  onNavigateTab,
  onOpenPassport,
  onAddPlant,
  onDeletePlant,
}) => {
  const todayDay = getIndonesianDayName();
  const todayPicket = state.picketSchedule.find((p) => p.day === todayDay);
  const alerts = computeActiveAlerts(state, pendingCount, isOnline);

  const latestJournal = [...state.journals].sort((a, b) => b.date.localeCompare(a.date))[0];
  const latestAvgHeight = latestJournal
    ? ((latestJournal.sample1Cm + latestJournal.sample2Cm + latestJournal.sample3Cm) / 3).toFixed(1)
    : '0.0';

  const totalHarvestGrams = state.harvests.reduce((acc, h) => acc + h.weightGrams, 0);
  const totalBalance = state.finances.reduce((acc, f) => acc + f.income - f.expense, 0);
  const completedReminders = state.careReminders.filter((r) => r.completedToday).length;

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-stretch">
        <div className="lg:col-span-7 rounded-2xl overflow-hidden border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex flex-col justify-between">
          <div className="aspect-[16/10] sm:aspect-[16/9] bg-emerald-950 overflow-hidden">
            <img
              src="/assets/aistudio/Kebun_IRMA__Menanam_Selada__Menuai_Manfaat_8495c91c.png"
              alt="Pengurus dan Pembina Kebun IRMA SMA Negeri 2 Ciamis di depan bedengan Selada — Menanam Selada, Menuai Manfaat"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-[center_30%]"
            />
          </div>
          <div className="p-5 sm:p-7 flex flex-col justify-between flex-1">
            <div>
              <div className="flex flex-wrap items-center gap-3 mb-3 pb-3 border-b border-slate-100">
                <div className="inline-flex items-center gap-2.5 rounded-xl bg-white border border-slate-200/90 px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                  <img
                    src="/assets/aistudio/images__1__848b234c.jpg"
                    alt="Logo SMA Negeri 2 Ciamis"
                    className="h-10 w-auto object-contain"
                  />
                  <span className="h-7 w-px bg-slate-200" aria-hidden="true" />
                  <img
                    src="/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png"
                    alt="Logo IRMA Nurul Ihsan"
                    className="h-10 w-auto object-contain"
                  />
                </div>
                <div className="text-xs leading-snug">
                  <div className="font-semibold text-slate-800">{state.metadata.schoolName}</div>
                  <div className="text-emerald-800 font-medium">
                    Aksi Ekologi {state.metadata.clubName} · {state.metadata.academicYear}
                  </div>
                </div>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Menanam Selada, Menuai Manfaat
              </h1>
              <p className="mt-2 text-sm text-slate-600 max-w-xl leading-relaxed">
                Pantau pertumbuhan tanaman sampel, jadwalkan penyiraman dan pemupukan, catat hasil panen otomatis, serta pindai QR ensiklopedia sayuran kebun.
              </p>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {permissions.canCreateJournal ? (
                <button
                  type="button"
                  onClick={onOpenQuickLog}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-800 to-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:from-emerald-900 hover:to-emerald-800 transition-all whitespace-nowrap shrink-0 min-h-[44px] cursor-pointer"
                >
                  <NotebookPen className="w-4 h-4" aria-hidden="true" />
                  Catat Jurnal Sore
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : permissions.canExportReports ? (
                <button
                  type="button"
                  onClick={() => onNavigateTab('report')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
                >
                  Lihat &amp; Cetak Laporan
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onNavigateTab('map')}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
              >
                Peta Lokasi Kebun
              </button>
            </div>
          </div>
        </div>

        {/* Today's Picket & Daily Water/Fertilizer Check-in */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  Jadwal Piket Hari Ini · {todayDay}
                </div>
                <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
                  Tugas Perawatan Kebun
                </h2>
              </div>
              <span className="text-xs font-mono tabular-nums text-emerald-800 font-semibold">
                {completedReminders}/{state.careReminders.length} selesai
              </span>
            </div>

            <div className="mt-3 text-xs text-slate-600">
              <span className="font-medium text-slate-800">Petugas Piket: </span>
              {todayPicket?.members.join(', ')}
            </div>

            <div className="mt-4 divide-y divide-slate-100">
              {state.careReminders.map((task) => {
                const content = (
                  <>
                    {task.completedToday ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <Circle className="w-5 h-5 text-slate-300 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-sm font-medium ${
                          task.completedToday ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {task.type} · {task.plotName}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        Pukul {task.dueTime} WIB · {task.frequencyLabel}
                      </div>
                    </div>
                  </>
                );

                return permissions.canToggleReminder ? (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => onToggleReminder(task.id)}
                    className="w-full py-3 flex items-start gap-3 text-left hover:bg-slate-50/80 rounded-lg px-2 -mx-2 transition-colors min-h-[48px]"
                  >
                    {content}
                  </button>
                ) : (
                  <div
                    key={task.id}
                    className="w-full py-3 flex items-start gap-3 text-left px-2 -mx-2 min-h-[48px]"
                  >
                    {content}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span>Ingat membaca basmalah sebelum merawat kebun.</span>
            <button
              type="button"
              onClick={() => onNavigateTab('schedule')}
              className="text-emerald-800 font-medium hover:underline whitespace-nowrap shrink-0"
            >
              Atur Pengingat →
            </button>
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 sm:p-5">
          <div className="text-xs text-slate-500">Tinggi Rata-rata Sampel</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {latestAvgHeight} cm
          </div>
          <div className="mt-1 text-xs text-emerald-700 font-mono tabular-nums">
            {latestJournal ? `${latestJournal.leafCount} daun · Minggu ke-${latestJournal.weekNumber}` : 'Belum ada data'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 sm:p-5">
          <div className="text-xs text-slate-500">Total Akumulasi Panen</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {(totalHarvestGrams / 1000).toFixed(2)} kg
          </div>
          <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
            {state.harvests.length} kali panen · {totalHarvestGrams.toLocaleString('id-ID')} g
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 sm:p-5">
          <div className="text-xs text-slate-500">Saldo Kas Kebun IRMA</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 break-words">
            Rp {totalBalance.toLocaleString('id-ID')}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-600">
            <span>Dikelola Bendahara</span>
            <button
              type="button"
              onClick={() => onNavigateTab('finance')}
              className="text-emerald-800 font-medium hover:underline whitespace-nowrap shrink-0"
            >
              Buku Kas →
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 sm:p-5">
          <div className="text-xs text-slate-500">Varietas Aktif di Lahan</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
            {state.plants.length} jenis
          </div>
          <div className="mt-1 text-xs text-slate-600">
            Selada, Pakcoy, Kangkung · QR Siap Pindai
          </div>
        </div>
      </section>

      {/* Dashboard Analisis Perkembangan Tahapan Proses Budidaya */}
      <StageAnalysisDashboard state={state} onNavigateTab={onNavigateTab} />

      {/* Catatan Monitoring Wakasek & Arahan Evaluasi Kepala Sekolah */}
      <SupervisorNotesPanel
        notes={supervisorNotes}
        permissions={permissions}
        userRole={userRole}
        onAddNote={onAddSupervisorNote}
      />

      {/* Ensiklopedia Sayuran Kebun placed directly on the front page */}
      <VegetableEncyclopedia
        state={state}
        permissions={permissions}
        onOpenPassport={onOpenPassport}
        onAddPlant={onAddPlant}
        onDeletePlant={onDeletePlant}
      />

      {/* Real-time Growth Chart */}
      <GrowthCharts journals={state.journals} plants={state.plants} />

      {/* Active Alerts & Reminders */}
      <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-700" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-900">
              Pusat Pengingat Perawatan & Kesehatan Tanaman
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('schedule')}
            className="text-xs font-medium text-emerald-800 hover:underline self-start sm:self-auto"
          >
            Kelola Notifikasi & Jadwal Piket →
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="rounded-xl border border-slate-200 p-4 flex items-start justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
                  {alert.category === 'Penyiraman' ? (
                    <Droplets className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  ) : (
                    <Sprout className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  )}
                  <span
                    className={
                      alert.severity === 'urgent'
                        ? 'text-red-700 font-semibold'
                        : alert.severity === 'warning'
                          ? 'text-amber-700 font-semibold'
                          : 'text-emerald-800 font-semibold'
                    }
                  >
                    {alert.category}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-900">{alert.title}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{alert.description}</p>
              </div>
              {alert.actionLabel && permissions.canToggleReminder && (
                <button
                  type="button"
                  onClick={() => {
                    const target = state.careReminders.find(
                      (r) =>
                        (alert.id.includes('morning') && r.type === 'Siram Pagi') ||
                        (alert.id.includes('evening') && r.type === 'Siram Sore') ||
                        (alert.id.includes('fertilize') && r.type === 'Pemupukan'),
                    );
                    if (target) onToggleReminder(target.id);
                  }}
                  className="rounded-lg border border-emerald-700 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap shrink-0"
                >
                  {alert.actionLabel}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
