import React, {useState} from 'react';
import {
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import {ROLE_DEFINITIONS} from '../lib/rbac';
import type {UserRole} from '../types/garden';

export const PWAInstallButton: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        Instal Aplikasi Offline
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Instal di iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl bg-white p-6 border border-slate-200 shadow-lg">
              <h3 className="text-lg font-semibold text-slate-900">Instal di iPhone / iPad</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                1. Ketuk tombol <strong>Bagikan (Share)</strong> pada bilah Safari.
                <br />
                2. Gulir ke bawah lalu pilih{' '}
                <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-emerald-800 py-2.5 text-sm font-medium text-white hover:bg-emerald-900 cursor-pointer"
              >
                Mengerti
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const LoginInstallCard: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, isAndroid, isEmbeddedIframe, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [installNotice, setInstallNotice] = useState<string | null>(null);

  const handleInstallClick = async () => {
    setInstallNotice(null);
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        setInstallNotice('Aplikasi KEMAS sedang dipasang ke perangkat Anda.');
        return;
      }
    }
    setShowGuide(true);
  };

  if (isInstalled) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-center gap-3 text-xs text-emerald-950">
        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
        <div>
          <div className="font-semibold">Aplikasi KEMAS Sudah Terinstal di Perangkat</div>
          <div className="text-[11px] text-emerald-800/85">
            Mode aplikasi layar penuh (PWA/APK Web) dan penyimpanan offline aktif.
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/60 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-800 text-white shadow-xs">
            <Smartphone className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-emerald-950">
              Instal Aplikasi KEMAS di HP / Desktop
            </div>
            <p className="text-[11px] text-emerald-900/80 leading-relaxed mt-0.5">
              Pasang seperti aplikasi APK (WebAPK/PWA) agar bisa dibuka langsung dari layar utama,
              mendukung mode offline, dan menerima pengingat piket.
            </p>
            {installNotice && (
              <p className="text-[11px] font-medium text-emerald-800 mt-1">{installNotice}</p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleInstallClick}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 min-h-[42px] cursor-pointer shadow-xs"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          {isInstallable
            ? 'Instal Aplikasi / APK'
            : isIOS
              ? 'Cara Instal di iPhone'
              : 'Instal Aplikasi (APK)'}
        </button>
      </div>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 sm:p-6 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800 shrink-0">
                  <Smartphone className="w-5 h-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 id="install-guide-title" className="text-base font-bold text-slate-900">
                    Pasang Aplikasi KEMAS (WebAPK / PWA)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {isAndroid
                      ? 'Perangkat Android terdeteksi'
                      : isIOS
                        ? 'Perangkat iPhone / iPad terdeteksi'
                        : 'Panduan instalasi di Android, iOS, & Desktop'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup panduan instalasi"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isEmbeddedIframe && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 leading-relaxed flex items-start gap-2">
                <ExternalLink className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Aplikasi sedang dibuka di dalam bingkai pratinjau. Untuk memasang sebagai aplikasi
                  Android/APK, buka langsung alamat{' '}
                  <strong className="font-mono">kemas.sman2ciamis.sch.id</strong> di Google Chrome
                  atau Safari.
                </span>
              </div>
            )}

            <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
              {isIOS ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                  <div className="font-semibold text-slate-900">Langkah di iPhone / iPad (Safari):</div>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>
                      Ketuk ikon <strong>Bagikan (Share)</strong> di bagian bawah/atas Safari.
                    </li>
                    <li>
                      Pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                    </li>
                    <li>
                      Ketuk <strong>Tambah</strong>, lalu buka aplikasi <strong>Kebun IRMA</strong> dari layar utama.
                    </li>
                  </ol>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Langkah di HP Android (Google Chrome / Edge):
                  </div>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>
                      Pastikan halaman dibuka langsung di <strong>Google Chrome</strong> (bukan browser
                      dalam WhatsApp).
                    </li>
                    <li>
                      Ketuk menu titik tiga <strong>(⋮)</strong> di pojok kanan atas Chrome.
                    </li>
                    <li>
                      Pilih <strong>Instal aplikasi</strong> atau{' '}
                      <strong>Tambahkan ke layar utama</strong>, lalu tekan <strong>Instal</strong>.
                    </li>
                    <li>
                      Chrome akan mengemas KEMAS menjadi <strong>WebAPK</strong> dengan ikon Kebun IRMA
                      langsung di menu aplikasi HP Anda.
                    </li>
                  </ol>
                </div>
              )}

              {!isIOS && !isAndroid && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                  <div className="font-semibold text-slate-900">Di Laptop / PC (Chrome / Edge):</div>
                  <p>
                    Klik ikon <strong>Instal (⊕)</strong> di sisi kanan bilah alamat URL, atau buka
                    menu <strong>⋮ → Simpan dan bagikan → Instal Kebun Ekskul IRMA</strong>.
                  </p>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-emerald-800 py-2.5 text-xs font-semibold text-white hover:bg-emerald-900 transition-colors min-h-[42px] cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};

interface SyncToolbarProps {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncMessage: string | null;
  onSyncNow: () => void;
  isCloudConnected: boolean;
  isAuthenticated: boolean;
  activeDisplayName: string;
  activeUsername: string | null;
  activeGroupId?: string;
  userRole: UserRole | null;
  authLoading: boolean;
  roleLoading: boolean;
  onOpenAccessModal: () => void;
}

export const SyncStatusBar: React.FC<SyncToolbarProps> = ({
  isOnline,
  pendingCount,
  isSyncing,
  lastSyncMessage,
  onSyncNow,
  isCloudConnected,
  isAuthenticated,
  activeDisplayName,
  activeUsername,
  activeGroupId,
  userRole,
  authLoading,
  roleLoading,
  onOpenAccessModal,
}) => {
  const roleDef = userRole ? ROLE_DEFINITIONS[userRole] : null;

  return (
    <div className="border-b border-slate-200/80 bg-white/90 px-4 sm:px-6 lg:px-8 py-2 text-xs">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-slate-600 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 shrink-0">
            {isOnline ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {isOnline ? 'Sinkronisasi Otomatis Aktif' : 'Mode Offline Aktif'}
            </span>
            <span className="sm:hidden">{isOnline ? 'Online' : 'Offline'}</span>
          </span>
          <span aria-hidden="true" className="text-slate-300 shrink-0">
            ·
          </span>
          <span className="truncate tabular-nums">
            {lastSyncMessage ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{lastSyncMessage}</span>
              </span>
            ) : pendingCount > 0 ? (
              `${pendingCount} perubahan menunggu sinkron`
            ) : isCloudConnected ? (
              'Server & IndexedDB sinkron'
            ) : (
              'Tersimpan otomatis di perangkat'
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!authLoading && !isAuthenticated && (
            <button
              type="button"
              onClick={onOpenAccessModal}
              aria-label="Info Hak Akses RBAC"
              className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[32px]"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
              Hak Akses
            </button>
          )}

          {isAuthenticated && (
            <button
              type="button"
              onClick={onOpenAccessModal}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[32px] ${
                roleDef
                  ? roleDef.badgeClass
                  : 'border-slate-300 bg-slate-50 text-slate-700'
              }`}
              title="Kelola akun & lihat hak akses peran"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {roleLoading
                  ? 'Memuat peran...'
                  : roleDef
                    ? roleDef.shortLabel
                    : 'Akun'}
              </span>
              {(activeUsername || activeDisplayName) && (
                <span className="hidden md:inline font-normal opacity-80 max-w-[200px] truncate">
                  · {activeUsername ? `@${activeUsername}` : activeDisplayName.split(' ')[0]}
                  {userRole === 'siswa' && activeGroupId ? ` (${activeGroupId})` : ''}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onSyncNow}
            disabled={!isOnline || isSyncing}
            aria-label="Sinkronkan Sekarang"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 min-h-[32px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">
              {isSyncing ? 'Menyinkronkan...' : 'Sinkronkan'}
            </span>
          </button>
          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
};
