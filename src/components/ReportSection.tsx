import React, {useEffect, useMemo, useState} from 'react';
import {
  Camera,
  Check,
  Copy,
  FileDown,
  FileSpreadsheet,
  FileText,
  ListChecks,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  collectJournalPhotoAttachments,
  exportFinancesExcel,
  exportHarvestsExcel,
  exportJournalsExcel,
  exportMonthlyProgressPdf,
  exportOfficialJournalPdf,
  type JournalPhotoAttachment,
} from '../lib/exports';
import {
  buildDynamicReflectionFromState,
  REFLECTION_FIELD_OPTIONS,
  REFLECTION_PACKETS,
} from '../lib/reflectionPresets';
import {getIrmaRosterGroups} from '../lib/roster';
import type {RolePermissions} from '../lib/rbac';
import type {
  CycleReflection,
  GardenState,
  SupervisorNote,
  SupervisorNoteType,
  UserRole,
  WeeklyReportLog,
} from '../types/garden';
import {SupervisorNotesPanel} from './SupervisorNotesPanel';
import {StyledSelect} from './ui/StyledSelect';

interface ReportSectionProps {
  state: GardenState;
  permissions: RolePermissions;
  userRole: UserRole | null;
  supervisorNotes: SupervisorNote[];
  onAddSupervisorNote: (input: {
    targetArea: string;
    content: string;
    noteType?: SupervisorNoteType;
  }) => Promise<void>;
  onLogWeeklyReport: (report: WeeklyReportLog) => Promise<void>;
  onDeleteWeeklyReport: (id: string) => Promise<void>;
  onUpdateReflection: (reflection: CycleReflection) => Promise<void>;
}

export const ReportSection: React.FC<ReportSectionProps> = ({
  state,
  permissions,
  userRole,
  supervisorNotes,
  onAddSupervisorNote,
  onLogWeeklyReport,
  onDeleteWeeklyReport,
  onUpdateReflection,
}) => {
  const rosterGroups = useMemo(() => getIrmaRosterGroups(state), [state]);
  const defaultRecorder =
    rosterGroups[1]?.options[0] ?? rosterGroups[0]?.options[0] ?? 'Rifqii Nadhir F. N. (XII F6)';

  const [rWeek, setRWeek] = useState(() =>
    Math.max(1, ...state.journals.map((j) => j.weekNumber)),
  );
  const [rDateRange, setRDateRange] = useState(() => new Date().toISOString().slice(0, 10));
  const [rRecorder, setRRecorder] = useState<string>(defaultRecorder);
  const [customRecorder, setCustomRecorder] = useState<string>('');
  const [rReflection, setRReflection] = useState(
    'Anggota piket aktif menyiram pagi/sore dan mencatat pengukuran sampel dengan jujur (Bener & Singer).',
  );
  const [rIgLink, setRIgLink] = useState('https://instagram.com/irma.sman2ciamis');
  const [copiedReport, setCopiedReport] = useState(false);
  const [savedLogFeedback, setSavedLogFeedback] = useState(false);
  const [selectedPdfMonth, setSelectedPdfMonth] = useState('ALL');
  const pdfMonthOptions = useMemo(() => {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const set = new Set<string>([
      currentMonth,
      ...state.harvests.map((h) => h.monthKey).filter(Boolean),
      ...state.journals.map((j) => j.date.slice(0, 7)).filter(Boolean),
    ]);
    return Array.from(set).sort().reverse();
  }, [state.harvests, state.journals]);

  const [cycleForm, setCycleForm] = useState<CycleReflection>(state.cycleReflection);
  const [savedReflection, setSavedReflection] = useState(false);
  const [confirmDeleteReportId, setConfirmDeleteReportId] = useState<string | null>(null);
  const [deletingReportId, setDeletingReportId] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState<'official' | 'monthly' | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<JournalPhotoAttachment | null>(null);

  const allJournalPhotos = useMemo(() => collectJournalPhotoAttachments(state), [state]);
  const filteredJournalPhotos = useMemo(() => {
    const items = collectJournalPhotoAttachments(
      state,
      selectedPdfMonth === 'ALL' ? undefined : selectedPdfMonth,
    );
    return [...items].reverse();
  }, [state, selectedPdfMonth]);

  useEffect(() => {
    setCycleForm(state.cycleReflection);
  }, [state.cycleReflection]);

  const handleExportOfficialPdf = async () => {
    setExportingPdf('official');
    try {
      await exportOfficialJournalPdf(state);
    } finally {
      setExportingPdf(null);
    }
  };

  const handleExportMonthlyPdf = async () => {
    setExportingPdf('monthly');
    try {
      await exportMonthlyProgressPdf(state, selectedPdfMonth);
    } finally {
      setExportingPdf(null);
    }
  };

  const handleConfirmDeleteReport = async (id: string) => {
    setDeletingReportId(id);
    try {
      await onDeleteWeeklyReport(id);
      setConfirmDeleteReportId(null);
    } finally {
      setDeletingReportId(null);
    }
  };

  const effectiveRecorder = rRecorder === '__OTHER__' ? customRecorder.trim() || 'Anggota IRMA' : rRecorder;

  const generatedReportText = useMemo(() => {
    const weekLogs = state.journals.filter((j) => j.weekNumber === rWeek);
    const latest = weekLogs[weekLogs.length - 1] ?? state.journals[state.journals.length - 1];
    const avgHeight = latest
      ? ((latest.sample1Cm + latest.sample2Cm + latest.sample3Cm) / 3).toFixed(1)
      : '-';
    const totalBalance = state.finances.reduce((acc, f) => acc + f.income - f.expense, 0);
    const totalHarvestKg = (
      state.harvests.reduce((acc, h) => acc + h.weightGrams, 0) / 1000
    ).toFixed(2);

    return [
      `*LAPORAN MINGGUAN KEBUN EKSKUL IRMA NURUL IHSAN*`,
      `SMA Negeri 2 Ciamis · Minggu ke-${rWeek} (${rDateRange})`,
      `Nama Pencatat: ${effectiveRecorder}`,
      ``,
      `*1. Perkembangan Tanaman:*`,
      `- Pengamatan minggu ini: ${weekLogs.length} catatan jurnal`,
      `- Tinggi rata-rata sampel terakhir: ${avgHeight} cm (${latest?.leafCount ?? '-'} helai daun)`,
      `- Kondisi terakhir: ${latest?.condition ?? 'Terpantau baik'}`,
      `- Masalah & Tindakan: ${latest?.issueAndAction ?? 'Nihil'}`,
      ``,
      `*2. Produktivitas & Kas:*`,
      `- Akumulasi panen: ${totalHarvestKg} kg (${state.harvests.length} kali panen)`,
      `- Saldo kas kebun saat ini: Rp ${totalBalance.toLocaleString('id-ID')}`,
      ``,
      `*3. Refleksi Panca Waluya:*`,
      `${rReflection}`,
      ``,
      `Dokumentasi IG: ${rIgLink}`,
      `Pembina: ${state.metadata.advisors.join(', ')}`,
    ].join('\n');
  }, [state, rWeek, rDateRange, effectiveRecorder, rReflection, rIgLink]);

  const buildReportRecord = (sentVia: string): WeeklyReportLog => ({
    id: `wr-${Date.now()}`,
    weekNumber: rWeek,
    dateRange: rDateRange,
    recorderName: effectiveRecorder,
    pancaWaluyaReflection: rReflection,
    instagramLink: rIgLink,
    summaryText: generatedReportText.slice(0, 220),
    sentVia,
    sentAt: new Date().toISOString(),
  });

  const handleSaveReportOnly = async () => {
    await onLogWeeklyReport(buildReportRecord('Tercatat di Jurnal Aplikasi'));
    setSavedLogFeedback(true);
    setTimeout(() => setSavedLogFeedback(false), 3000);
  };

  const handleDispatchWhatsApp = async () => {
    const encoded = encodeURIComponent(generatedReportText);
    const waUrl = `https://wa.me/?text=${encoded}`;
    await onLogWeeklyReport(buildReportRecord('WhatsApp Grup Koordinasi'));
    window.open(waUrl, '_blank', 'noopener,noreferrer');
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Laporan Mingguan Kebun IRMA - Minggu ke-${rWeek}`,
          text: generatedReportText,
        });
        await onLogWeeklyReport(buildReportRecord('Bagikan Perangkat'));
      } catch {
        // cancelled
      }
    } else {
      await handleCopyReport();
    }
  };

  const handleCopyReport = async () => {
    await navigator.clipboard.writeText(generatedReportText);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 3000);
  };

  const handleSaveReflection = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateReflection(cycleForm);
    setSavedReflection(true);
    setTimeout(() => setSavedReflection(false), 3000);
  };

  const applyReflectionPreset = async (next: CycleReflection) => {
    setCycleForm(next);
    await onUpdateReflection(next);
    setSavedReflection(true);
    setTimeout(() => setSavedReflection(false), 3000);
  };

  const handleFieldPresetSelect = async (key: keyof CycleReflection, value: string) => {
    if (!value) return;
    const next = {...cycleForm, [key]: value};
    setCycleForm(next);
    await onUpdateReflection(next);
    setSavedReflection(true);
    setTimeout(() => setSavedReflection(false), 2500);
  };

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* Output PDF Jurnal Resmi Format Upload + Laporan Bulanan + Excel (.xlsx) */}
      {permissions.canExportReports && (
        <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <FileText className="w-5 h-5 text-emerald-700" aria-hidden="true" />
                Unduh Output Jurnal Resmi IRMA (PDF) &amp; Ekspor Excel (.xlsx)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Menghasilkan buku PDF lengkap beserta lampiran foto hasil input jurnal ({allJournalPhotos.length} foto tersedia) atau ekspor Excel (.xlsx)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={exportingPdf !== null}
                onClick={() => void handleExportOfficialPdf()}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <FileDown className="w-4 h-4" aria-hidden="true" />
                {exportingPdf === 'official'
                  ? 'Menyiapkan PDF & Foto...'
                  : 'Unduh PDF Jurnal Resmi IRMA'}
              </button>

              <div className="flex items-center gap-1.5">
                <StyledSelect
                  compact
                  value={selectedPdfMonth}
                  onChange={(e) => setSelectedPdfMonth(e.target.value)}
                  aria-label="Pilih bulan laporan progres"
                  className="font-mono"
                >
                  <option value="ALL">Semua Periode</option>
                  {pdfMonthOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </StyledSelect>
                <button
                  type="button"
                  disabled={exportingPdf !== null}
                  onClick={() => void handleExportMonthlyPdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                  {exportingPdf === 'monthly' ? 'Menyiapkan...' : 'PDF Bulanan'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => exportJournalsExcel(state)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                Excel Jurnal
              </button>
              <button
                type="button"
                onClick={() => exportHarvestsExcel(state)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                Excel Panen
              </button>
              <button
                type="button"
                onClick={() => exportFinancesExcel(state)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                Excel Kas
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Lampiran Dokumentasi Jurnal */}
      <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Camera className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              Lampiran Dokumentasi Jurnal
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Seluruh foto yang diunggah saat pencatatan jurnal otomatis terlampir pada output PDF Jurnal Resmi dan PDF Progres Bulanan
            </p>
          </div>
          <span className="text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 self-start sm:self-auto shrink-0 font-mono tabular-nums">
            {filteredJournalPhotos.length} foto{selectedPdfMonth !== 'ALL' ? ` (${selectedPdfMonth})` : ''}
          </span>
        </div>

        {filteredJournalPhotos.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
            Belum ada foto dokumentasi dari input jurnal{selectedPdfMonth !== 'ALL' ? ` untuk periode ${selectedPdfMonth}` : ''}. Foto yang diunggah melalui menu Catat Jurnal akan otomatis tampil di sini dan ikut tercetak dalam file PDF laporan.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredJournalPhotos.map((att) => (
              <article
                key={att.id}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
              >
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(att)}
                  className="block w-full bg-slate-100 aspect-[4/3] overflow-hidden cursor-pointer group"
                >
                  <img
                    src={att.imageUrl}
                    alt={att.caption}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                    loading="lazy"
                  />
                </button>
                <div className="p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
                    <span>
                      {att.date} · M-{att.weekNumber}
                    </span>
                    <span
                      className={`font-sans font-semibold rounded px-1.5 py-0.5 text-[10px] ${
                        att.supervisorInitials || att.verifiedByAdvisor
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {att.supervisorInitials
                        ? `Paraf (${att.supervisorInitials})`
                        : att.verifiedByAdvisor
                          ? 'Terverifikasi'
                          : 'Menunggu Paraf'}
                    </span>
                  </div>
                  <div className="font-semibold text-slate-900">
                    {att.plantName} · {att.stage}
                  </div>
                  <p className="text-slate-600 line-clamp-2 leading-relaxed">{att.caption}</p>
                  <div className="pt-1 text-[11px] text-slate-500">
                    Pencatat: <span className="font-medium text-slate-700">{att.recorderName}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Weekly Report Form with Nama Pencatat Dropdown (Members & Pembina) */}
      <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6">
        <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Send className="w-5 h-5 text-emerald-700" aria-hidden="true" />
              Input Laporan Mingguan & Kirim ke Grup Koordinasi
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih nama pencatat dari daftar anggota IRMA atau Pembina, simpan ke jurnal PDF, atau kirim langsung ke WhatsApp grup
            </p>
          </div>
          {savedLogFeedback && (
            <span className="text-xs font-medium text-emerald-700">
              Laporan mingguan tersimpan ke jurnal
            </span>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {permissions.canLogWeeklyReport && (
            <div className="lg:col-span-5 space-y-3">
            <label className="block text-xs font-medium text-slate-700">
              Nama Pencatat Laporan (Anggota IRMA / Pembina)
              <StyledSelect
                wrapperClassName="mt-1"
                value={rRecorder}
                onChange={(e) => setRRecorder(e.target.value)}
              >
                {rosterGroups.map((group) => (
                  <optgroup key={group.groupLabel} label={group.groupLabel}>
                    {group.options.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="__OTHER__">Lainnya (Ketik nama manual)</option>
              </StyledSelect>
            </label>

            {rRecorder === '__OTHER__' && (
              <label className="block text-xs font-medium text-slate-700">
                Ketik Nama Pencatat
                <input
                  type="text"
                  required
                  placeholder="Nama lengkap & kelas/jabatan"
                  value={customRecorder}
                  onChange={(e) => setCustomRecorder(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-medium text-slate-700">
                Minggu ke-
                <input
                  type="number"
                  min={1}
                  value={rWeek}
                  onChange={(e) => setRWeek(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </label>
              <label className="text-xs font-medium text-slate-700">
                Rentang Tanggal
                <input
                  type="text"
                  value={rDateRange}
                  onChange={(e) => setRDateRange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </label>
            </div>

            <label className="block text-xs font-medium text-slate-700">
              Refleksi Mingguan (Panca Waluya)
              <textarea
                rows={3}
                value={rReflection}
                onChange={(e) => setRReflection(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700">
              Tautan Unggahan Instagram Mingguan
              <input
                type="url"
                value={rIgLink}
                onChange={(e) => setRIgLink(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>

            <div className="pt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleSaveReportOnly}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Simpan ke Jurnal
              </button>
              <button
                type="button"
                onClick={handleDispatchWhatsApp}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-xs font-medium text-white hover:bg-emerald-900"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Kirim ke Grup WhatsApp
              </button>
              <button
                type="button"
                onClick={handleNativeShare}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                Bagikan
              </button>
              <button
                type="button"
                onClick={handleCopyReport}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {copiedReport ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedReport ? 'Tersalin' : 'Salin Teks'}
              </button>
            </div>
          </div>
          )}

          <div className={`${permissions.canLogWeeklyReport ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
            {permissions.canLogWeeklyReport && (
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">
                  Pratinjau Pesan Grup Koordinasi
                </div>
                <pre className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-800 font-sans leading-relaxed">
                  {generatedReportText}
                </pre>
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Riwayat Laporan Mingguan Tercatat
              </div>
              {state.weeklyReports.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center text-xs text-slate-500">
                  Belum ada riwayat laporan mingguan tercatat. Simpan laporan baru melalui formulir di samping.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl px-4">
                  {state.weeklyReports.map((rep) => (
                    <div
                      key={rep.id}
                      className="py-3 text-xs flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold text-slate-900">
                          Minggu ke-{rep.weekNumber} ({rep.dateRange})
                        </span>
                        <span className="text-slate-600">
                          {' '}
                          · Pencatat: {rep.recorderName || 'Sekretaris IRMA'}
                        </span>
                        <span className="text-slate-500"> · {rep.sentVia}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {rep.sentAt.slice(0, 10)}
                        </span>
                        {permissions.canDeleteWeeklyReport &&
                          (confirmDeleteReportId === rep.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingReportId === rep.id}
                                onClick={() => void handleConfirmDeleteReport(rep.id)}
                                className="rounded bg-red-700 px-2 py-1 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                              >
                                {deletingReportId === rep.id ? '...' : 'Yakin Hapus'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteReportId(null)}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteReportId(rep.id)}
                              aria-label={`Hapus laporan minggu ke-${rep.weekNumber}`}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50/70 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 transition-colors whitespace-nowrap"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Hapus
                            </button>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Catatan Monitoring Wakasek & Arahan Evaluasi Kepala Sekolah */}
      <SupervisorNotesPanel
        notes={supervisorNotes}
        permissions={permissions}
        userRole={userRole}
        onAddNote={onAddSupervisorNote}
      />

      {/* Refleksi Akhir Siklus */}
      <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6">
        <div className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Refleksi Akhir Siklus (Nilai Panca Waluya & Nilai Islam)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pilih isian otomatis per butir atau terapkan satu paket lengkap tanpa perlu mengetik manual, lalu otomatis tercetak di halaman akhir PDF Jurnal Resmi
            </p>
          </div>
          {savedReflection && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap shrink-0">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Refleksi tersimpan ke PDF & Cloud
            </span>
          )}
        </div>

        {/* 1-Click Automatic Reflection Presets (Admin & Pembina only) */}
        {permissions.canEditReflection && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <ListChecks className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              Isian Otomatis Cepat (1 Klik Langsung Terisi & Tersimpan)
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void applyReflectionPreset(buildDynamicReflectionFromState(state))}
                className="rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 transition-colors min-h-[40px]"
              >
                Isi Otomatis dari Data Kebun Saat Ini
              </button>
              {REFLECTION_PACKETS.map((packet) => (
                <button
                  key={packet.id}
                  type="button"
                  title={packet.description}
                  onClick={() => void applyReflectionPreset(packet.values)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-emerald-700 hover:text-emerald-900 transition-colors min-h-[40px] text-left"
                >
                  {packet.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {permissions.canEditReflection ? (
          <form onSubmit={handleSaveReflection} className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            {REFLECTION_FIELD_OPTIONS.map((item) => {
              const currentValue = cycleForm[item.key];
              const matchedPreset = item.options.find((opt) => opt.value === currentValue);
              const isFullWidth = item.key === 'perbaikanBerikutnya';

              return (
                <div
                  key={item.key}
                  className={isFullWidth ? 'md:col-span-2 space-y-1.5' : 'space-y-1.5'}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                    <label
                      htmlFor={`refl-${item.key}`}
                      className="text-xs font-medium text-slate-700"
                    >
                      {item.label}
                    </label>
                  </div>

                  <StyledSelect
                    compact
                    tone="emerald"
                    aria-label={`Pilihan otomatis ${item.label}`}
                    value={matchedPreset ? matchedPreset.value : '__CUSTOM__'}
                    onChange={(e) => {
                      if (e.target.value !== '__CUSTOM__') {
                        void handleFieldPresetSelect(item.key, e.target.value);
                      }
                    }}
                  >
                    <option value="__CUSTOM__">
                      Pilih isian otomatis (atau ubah teks manual di bawah)...
                    </option>
                    {item.options.map((opt) => (
                      <option key={opt.label} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </StyledSelect>

                  <textarea
                    id={`refl-${item.key}`}
                    rows={2}
                    value={currentValue}
                    onChange={(e) =>
                      setCycleForm({...cycleForm, [item.key]: e.target.value})
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-800"
                  />
                </div>
              );
            })}
            <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <span className="text-xs text-slate-500">
                Jika mengedit teks secara manual, tekan tombol simpan agar perubahan ikut tercetak di PDF.
              </span>
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                Simpan Refleksi Siklus
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            {REFLECTION_FIELD_OPTIONS.map((item) => {
              const isFullWidth = item.key === 'perbaikanBerikutnya';
              return (
                <div
                  key={item.key}
                  className={`${
                    isFullWidth ? 'md:col-span-2 ' : ''
                  }rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-1`}
                >
                  <div className="text-xs font-semibold text-slate-800">{item.label}</div>
                  <p className="text-xs text-slate-700 leading-relaxed">
                    {cycleForm[item.key] || '-'}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {previewAttachment && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setPreviewAttachment(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="text-xs font-semibold text-slate-900">
                {previewAttachment.plantName} · {previewAttachment.date} (Minggu ke-
                {previewAttachment.weekNumber})
              </div>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                aria-label="Tutup pratinjau foto"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="bg-slate-900 flex items-center justify-center max-h-[70vh]">
              <img
                src={previewAttachment.imageUrl}
                alt={previewAttachment.caption}
                className="max-h-[70vh] w-auto object-contain"
              />
            </div>
            <div className="p-4 text-xs space-y-1">
              <p className="text-slate-800 font-medium">{previewAttachment.caption}</p>
              <p className="text-slate-500">
                Tahap: {previewAttachment.stage} · Pencatat: {previewAttachment.recorderName}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
