import React, {useEffect, useMemo, useState} from 'react';
import QRCode from 'qrcode';
import {Copy, Download, ExternalLink, Globe, Plus, QrCode, Sprout, Trash2} from 'lucide-react';
import {
  AI_STUDIO_SHARED_URL,
  buildPlantQrUrl,
  getQrBaseUrl,
  isPrivatePreviewOrigin,
  PUBLIC_SITE_URL,
  saveQrBaseUrl,
} from '../lib/qrUrl';
import type {RolePermissions} from '../lib/rbac';
import type {GardenState, PlantProfile} from '../types/garden';

interface VegetableEncyclopediaProps {
  state: GardenState;
  permissions: RolePermissions;
  onOpenPassport: (plant: PlantProfile) => void;
  onAddPlant: (plant: PlantProfile) => Promise<void>;
  onDeletePlant: (id: string) => Promise<void>;
}

export const VegetableEncyclopedia: React.FC<VegetableEncyclopediaProps> = ({
  state,
  permissions,
  onOpenPassport,
  onAddPlant,
  onDeletePlant,
}) => {
  const [selectedPlantId, setSelectedPlantId] = useState<string>(state.plants[0]?.id ?? '');
  const [confirmDeletePlantId, setConfirmDeletePlantId] = useState<string | null>(null);
  const [deletingPlant, setDeletingPlant] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [showAddPlant, setShowAddPlant] = useState(false);
  const [qrBaseUrl, setQrBaseUrl] = useState<string>(() => getQrBaseUrl());
  const [showDomainEditor, setShowDomainEditor] = useState(false);
  const [domainDraft, setDomainDraft] = useState<string>(() => getQrBaseUrl());

  const [newName, setNewName] = useState('');
  const [newLatin, setNewLatin] = useState('');
  const [newPlot, setNewPlot] = useState('Bedengan D1');
  const [newOrigin, setNewOrigin] = useState('');
  const [newCycle, setNewCycle] = useState('35');
  const [newPh, setNewPh] = useState('6.0 – 6.8');
  const [newFertilizer, setNewFertilizer] = useState('POC organik 10 ml/L setiap 7 hari');
  const [newUtilization, setNewUtilization] = useState('');

  const selectedPlant = useMemo(
    () => state.plants.find((p) => p.id === selectedPlantId) ?? state.plants[0],
    [state.plants, selectedPlantId],
  );

  const qrTargetUrl = useMemo(() => {
    if (!selectedPlant) return '';
    return buildPlantQrUrl(selectedPlant.slug, qrBaseUrl);
  }, [selectedPlant, qrBaseUrl]);

  const handleSaveQrDomain = (nextUrl: string) => {
    const saved = saveQrBaseUrl(nextUrl);
    setQrBaseUrl(saved);
    setDomainDraft(saved);
    setShowDomainEditor(false);
  };

  useEffect(() => {
    if (!qrTargetUrl) return;
    QRCode.toDataURL(qrTargetUrl, {
      width: 280,
      margin: 2,
      color: {dark: '#14532D', light: '#FFFFFF'},
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [qrTargetUrl]);

  const handleDownloadQrPng = () => {
    if (!qrDataUrl || !selectedPlant) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `QR-Tanaman-${selectedPlant.slug}.png`;
    a.click();
  };

  const handleCopyQrLink = async () => {
    if (!qrTargetUrl) return;
    await navigator.clipboard.writeText(qrTargetUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const handleConfirmDeletePlant = async (plantId: string) => {
    setDeletingPlant(true);
    try {
      await onDeletePlant(plantId);
      setConfirmDeletePlantId(null);
    } finally {
      setDeletingPlant(false);
    }
  };

  const handleAddPlantSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = newName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const plant: PlantProfile = {
      id: `plant-${Date.now()}`,
      slug: slug || `tanaman-${Date.now()}`,
      name: newName,
      latinName: newLatin || 'Species sp.',
      variety: 'Organik Kebun IRMA',
      plotName: newPlot,
      imageUrl: '/src/assets/images/crop_selada_hijau_1796099022565.jpg',
      plantedDate: new Date().toISOString().slice(0, 10),
      cycleNumber: 2,
      stage: 'Semai',
      origin: newOrigin || 'Tanaman sayuran budidaya lokal kebun ekologi IRMA SMAN 2 Ciamis.',
      cultivationProcess: [
        {tahap: 'Persiapan & Semai', hariKe: 'Hari 1–10', detail: 'Siapkan media kompos gembur dan semai benih sehat.'},
        {tahap: 'Pemeliharaan', hariKe: 'Hari 11–25', detail: 'Siram pagi & sore serta pemupukan organik cair mingguan.'},
        {tahap: 'Panen', hariKe: `Hari ${newCycle}`, detail: 'Panen pagi hari, cuci bersih, timbang dalam gram.'},
      ],
      utilization: [
        newUtilization || 'Konsumsi pangan sehat sekolah dan pemberdayaan kas ekskul IRMA.',
      ],
      harvestCycleDays: parseInt(newCycle, 10) || 35,
      germinationDays: '3–6 hari',
      transplantDays: '10–14 HSS',
      nutritionNeeds: {
        phRange: newPh,
        fertilizer: newFertilizer,
        wateringFrequency: '2× sehari (pagi dan sore)',
        sunlight: '5–6 jam sinar matahari per hari',
        spacing: '20 × 20 cm',
        specialNotes: 'Pantau kelembapan tanah dan hama ulat daun secara berkala.',
      },
    };
    await onAddPlant(plant);
    setSelectedPlantId(plant.id);
    setShowAddPlant(false);
    setNewName('');
    setNewLatin('');
    setNewOrigin('');
    setNewUtilization('');
  };

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <Sprout className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
            Ensiklopedia Sayuran Kebun & Label QR Siap Pindai
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Data lengkap asal-usul, proses budidaya, pemanfaatan, siklus panen, kebutuhan nutrisi khusus, dan kode QR papan nama tanaman
          </p>
        </div>
        {permissions.canManagePlants && (
          <button
            type="button"
            onClick={() => setShowAddPlant(!showAddPlant)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap self-start sm:self-auto min-h-[40px]"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Tambah Data Tanaman
          </button>
        )}
      </div>

      {permissions.canManagePlants && showAddPlant && (
        <form
          onSubmit={handleAddPlantSubmit}
          className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
          <label className="text-xs font-medium text-slate-700">
            Nama Sayuran
            <input
              type="text"
              required
              placeholder="Contoh: Bayam Hijau"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Nama Latin
            <input
              type="text"
              required
              placeholder="Contoh: Amaranthus tricolor"
              value={newLatin}
              onChange={(e) => setNewLatin(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm italic"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Lokasi Bedengan
            <input
              type="text"
              required
              value={newPlot}
              onChange={(e) => setNewPlot(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Siklus Panen (Hari)
            <input
              type="number"
              min={10}
              required
              value={newCycle}
              onChange={(e) => setNewCycle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Kebutuhan pH Media
            <input
              type="text"
              value={newPh}
              onChange={(e) => setNewPh(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="text-xs font-medium text-slate-700">
            Kebutuhan Nutrisi & Pupuk Khusus
            <input
              type="text"
              value={newFertilizer}
              onChange={(e) => setNewFertilizer(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="sm:col-span-2 text-xs font-medium text-slate-700">
            Asal-Usul & Sejarah
            <textarea
              rows={2}
              required
              value={newOrigin}
              onChange={(e) => setNewOrigin(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <label className="sm:col-span-2 text-xs font-medium text-slate-700">
            Pemanfaatan & Kandungan Gizi
            <input
              type="text"
              required
              value={newUtilization}
              onChange={(e) => setNewUtilization(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddPlant(false)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900"
            >
              Simpan & Buat QR
            </button>
          </div>
        </form>
      )}

      {/* Plant Selector Tabs */}
      <div className="mt-4 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {state.plants.map((plant) => (
          <button
            key={plant.id}
            type="button"
            onClick={() => {
              setSelectedPlantId(plant.id);
              setConfirmDeletePlantId(null);
            }}
            className={`rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer ${
              selectedPlant?.id === plant.id
                ? 'border-emerald-700 bg-emerald-50 text-emerald-900 font-semibold'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {plant.name} · {plant.plotName}
          </button>
        ))}
      </div>

      {state.plants.length === 0 && (
        <div className="mt-5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
          Belum ada data tanaman pada ensiklopedia kebun.
        </div>
      )}

      {selectedPlant && (
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-start">
              <div className="sm:col-span-5 aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 bg-emerald-50">
                <img
                  src={selectedPlant.imageUrl}
                  alt={selectedPlant.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="sm:col-span-7 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs text-slate-500">
                    {selectedPlant.plotName} · Siklus ke-{selectedPlant.cycleNumber} · {selectedPlant.stage}
                  </div>
                  {permissions.canDeletePlants && (
                    <div className="flex items-center gap-1.5">
                      {confirmDeletePlantId === selectedPlant.id ? (
                        <>
                          <button
                            type="button"
                            disabled={deletingPlant}
                            onClick={() => void handleConfirmDeletePlant(selectedPlant.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            {deletingPlant ? 'Menghapus...' : 'Ya, Hapus Tanaman'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingPlant}
                            onClick={() => setConfirmDeletePlantId(null)}
                            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Batal
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeletePlantId(selectedPlant.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          Hapus Data Tanaman
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <h3 className="text-xl font-bold text-slate-900">
                  {selectedPlant.name}{' '}
                  <span className="italic font-normal text-slate-600 text-base">
                    ({selectedPlant.latinName})
                  </span>
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">{selectedPlant.origin}</p>
                <div className="pt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-slate-700">
                  <span>Kecambah: {selectedPlant.germinationDays}</span>
                  <span>Pindah tanam: {selectedPlant.transplantDays}</span>
                  <span className="font-semibold text-emerald-800">
                    Panen: {selectedPlant.harvestCycleDays} hari
                  </span>
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <h4 className="text-sm font-semibold text-slate-900 mb-2">
                Kebutuhan Nutrisi Khusus & Perawatan
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700">
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="font-semibold text-slate-900">pH Tanah & Pemupukan</div>
                  <p className="mt-1">
                    pH {selectedPlant.nutritionNeeds.phRange}. {selectedPlant.nutritionNeeds.fertilizer}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="font-semibold text-slate-900">Air, Cahaya & Jarak Tanam</div>
                  <p className="mt-1">
                    {selectedPlant.nutritionNeeds.wateringFrequency}. Cahaya: {selectedPlant.nutritionNeeds.sunlight} (
                    {selectedPlant.nutritionNeeds.spacing}).
                  </p>
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-600">
                <strong>Catatan Khusus:</strong> {selectedPlant.nutritionNeeds.specialNotes}
              </p>
            </div>

            <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 mb-2">
                  Tahapan Proses Budidaya
                </h4>
                <div className="space-y-2">
                  {selectedPlant.cultivationProcess.map((step, i) => (
                    <div key={i} className="text-xs">
                      <span className="font-mono font-semibold text-emerald-800">
                        {step.hariKe}
                      </span>{' '}
                      <span className="font-semibold text-slate-900">· {step.tahap}</span>
                      <p className="text-slate-600 mt-0.5 leading-relaxed">{step.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900 mb-2">
                  Pemanfaatan & Nilai Tambah
                </h4>
                <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
                  {selectedPlant.utilization.map((u, idx) => (
                    <li key={idx}>{u}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-col items-center text-center">
            <div className="text-xs font-semibold text-emerald-900">
              Papan Nama QR Kebun IRMA
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {selectedPlant.name} ({selectedPlant.latinName})
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code untuk ${selectedPlant.name}`}
                  className="w-44 h-44"
                />
              ) : (
                <div className="w-44 h-44 flex items-center justify-center">
                  <QrCode className="w-12 h-12 text-emerald-800" />
                </div>
              )}
            </div>

            <p className="mt-3 text-xs text-slate-600 leading-relaxed">
              Tempelkan QR ini pada patok {selectedPlant.plotName}. Pengunjung atau siswa yang memindai akan langsung membuka paspor tanaman ini.
            </p>

            <div className="mt-2.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                  <Globe className="w-3 h-3 text-emerald-700" aria-hidden="true" />
                  Alamat Tujuan QR
                </span>
                {permissions.canEditQrDomain && (
                  <button
                    type="button"
                    onClick={() => {
                      setDomainDraft(qrBaseUrl);
                      setShowDomainEditor(!showDomainEditor);
                    }}
                    className="text-emerald-800 font-medium hover:underline"
                  >
                    {showDomainEditor ? 'Tutup' : 'Ubah Domain'}
                  </button>
                )}
              </div>
              <div
                className="mt-1 font-mono text-[11px] text-slate-700 truncate"
                title={qrTargetUrl}
              >
                {qrTargetUrl}
              </div>
              {isPrivatePreviewOrigin() && qrBaseUrl === PUBLIC_SITE_URL && (
                <div className="mt-1 text-[10px] text-emerald-800 leading-snug">
                  Otomatis diarahkan ke domain resmi sekolah (kemas.sman2ciamis.sch.id) agar HP siswa dapat memindai QR dengan aman.
                </div>
              )}

              {permissions.canEditQrDomain && showDomainEditor && (
                <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSaveQrDomain(PUBLIC_SITE_URL)}
                      className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                    >
                      Domain Resmi Sekolah
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveQrDomain(AI_STUDIO_SHARED_URL)}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Link Shared AI Studio
                    </button>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="url"
                      value={domainDraft}
                      onChange={(e) => setDomainDraft(e.target.value)}
                      placeholder="https://kemas.sman2ciamis.sch.id"
                      className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveQrDomain(domainDraft)}
                      className="rounded bg-emerald-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-900 shrink-0 cursor-pointer"
                    >
                      Simpan
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 w-full space-y-2">
              <button
                type="button"
                onClick={() => onOpenPassport(selectedPlant)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-3 py-2.5 text-xs font-medium text-white hover:bg-emerald-900 min-h-[44px]"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                Buka Halaman Scan QR
              </button>
              <button
                type="button"
                onClick={handleDownloadQrPng}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 min-h-[44px]"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Unduh Gambar QR (PNG)
              </button>
              <button
                type="button"
                onClick={handleCopyQrLink}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 min-h-[44px]"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                {copiedLink ? 'Tautan QR Tersalin!' : 'Salin Tautan QR'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
