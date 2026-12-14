import React, {useState} from 'react';
import {Check, Download, RefreshCw, ShieldCheck, Wifi, WifiOff} from 'lucide-react';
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
        className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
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
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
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
                2. Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-lg bg-emerald-800 py-2.5 text-sm font-medium text-white hover:bg-emerald-900"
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
