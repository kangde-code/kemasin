import React, {useEffect, useRef, useState} from 'react';
import {
  AlertCircle,
  CalendarClock,
  Camera,
  ClipboardList,
  Eye,
  FileText,
  LayoutDashboard,
  LogIn,
  MapPin,
  NotebookPen,
  ShieldCheck,
  Sprout,
  Wallet,
  X,
} from 'lucide-react';
import {FinanceSection} from './components/FinanceSection';
import {GallerySection} from './components/GallerySection';
import {GardenMapSection} from './components/GardenMapSection';
import {HarvestSection} from './components/HarvestSection';
import {JournalSection} from './components/JournalSection';
import {LoginPage} from './components/LoginPage';
import {OverviewSection} from './components/OverviewSection';
import {PlantPassportModal} from './components/PlantPassportModal';
import {SyncStatusBar} from './components/PWAInstallButton';
import {QuickLogDrawer} from './components/QuickLogDrawer';
import {RbacAccessModal} from './components/RbacAccessModal';
import {ReportSection} from './components/ReportSection';
import {ScheduleSection} from './components/ScheduleSection';
import {useGardenStore} from './hooks/useGardenStore';
import {useMobileNotifications} from './hooks/useMobileNotifications';
import {ROLE_DEFINITIONS} from './lib/rbac';
import type {DailyJournalEntry, PlantProfile} from './types/garden';

type NavTab =
  | 'overview'
  | 'journal'
  | 'schedule'
  | 'harvest'
  | 'finance'
  | 'gallery'
  | 'report'
  | 'map';

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{className?: string}>;
}[] = [
  {id: 'overview', label: 'Ringkasan', shortLabel: 'Beranda', icon: LayoutDashboard},
  {id: 'journal', label: 'Jurnal', shortLabel: 'Jurnal', icon: ClipboardList},
  {id: 'schedule', label: 'Jadwal', shortLabel: 'Jadwal', icon: CalendarClock},
  {id: 'harvest', label: 'Panen', shortLabel: 'Panen', icon: Sprout},
  {id: 'finance', label: 'Kas', shortLabel: 'Kas', icon: Wallet},
  {id: 'gallery', label: 'Galeri', shortLabel: 'Galeri', icon: Camera},
  {id: 'report', label: 'Laporan', shortLabel: 'Laporan', icon: FileText},
  {id: 'map', label: 'Peta Lahan', shortLabel: 'Peta', icon: MapPin},
];

export default function App() {
  const {
    state,
    user,
    localUser,
    authMode,
    isAuthenticated,
    activeUsername,
    activeDisplayName,
    activeGroupId,
    authStatus,
    userRole,
    permissions,
    authLoading,
    roleLoading,
    authError,
    clearAuthError,
    userRolesList,
    roleInvitesList,
    localAccountsList,
    auditLogs,
    supervisorNotes,
    studentGroupsList,
    isCloudConnected,
    isOnline,
    pendingCount,
    isSyncing,
    lastSyncMessage,
    syncNow,
    fetchAuditLogs,
    addSupervisorNote,
    assignStudentGroup,
    downloadAdminBackup,
    executeEmergencyRestore,
    setupInitialPasswords,
    loginWithPassword,
    upsertLocalAccount,
    deleteLocalAccount,
    provisionAllMemberAccounts,
    signIn,
    signOut,
    inviteUserRole,
    updateUserRole,
    removeRoleInvite,
    addJournal,
    editJournal,
    deleteJournal,
    toggleJournalParaf,
    toggleReminder,
    completeRemindersByTypes,
    addHarvest,
    deleteHarvest,
    addFinance,
    deleteFinance,
    addPhoto,
    deletePhoto,
    togglePhotoVerified,
    addPlant,
    deletePlant,
    logWeeklyReport,
    deleteWeeklyReport,
    updateCycleReflection,
    updateNotificationSettings,
  } = useGardenStore();

  const mobileNotif = useMobileNotifications(state, isAuthenticated);

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [quickLogOpen, setQuickLogOpen] = useState(false);
  const [editingJournal, setEditingJournal] = useState<DailyJournalEntry | null>(null);
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [passportPlant, setPassportPlant] = useState<PlantProfile | null>(null);
  const mobileTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const handleSelectTab = (tab: NavTab) => {
    setActiveTab(tab);
    window.scrollTo({top: 0, behavior: 'smooth'});
    const btn = mobileTabRefs.current[tab];
    if (btn) {
      btn.scrollIntoView({behavior: 'smooth', inline: 'center', block: 'nearest'});
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashSlug = window.location.hash.startsWith('#tanaman=')
      ? decodeURIComponent(window.location.hash.slice('#tanaman='.length))
      : null;
    const slug = params.get('tanaman') || hashSlug;
    if (slug) {
      const matched = state.plants.find((p) => p.slug === slug);
      if (matched) {
        setPassportPlant(matched);
      }
    }
  }, [state.plants]);

  const handleClosePassport = () => {
    setPassportPlant(null);
    const url = new URL(window.location.href);
    let changed = false;
    if (url.searchParams.has('tanaman')) {
      url.searchParams.delete('tanaman');
      changed = true;
    }
    if (url.hash.startsWith('#tanaman=')) {
      url.hash = '';
      changed = true;
    }
    if (changed) {
      window.history.replaceState({}, '', url.toString());
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F4F7F4] flex items-center justify-center p-6">
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-5 shadow-sm flex items-center gap-3 text-xs text-slate-600">
          <img
            src="/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png"
            alt="Logo IRMA Nurul Ihsan"
            className="h-7 w-auto object-contain"
          />
          <span>Memuat sistem autentikasi Kebun IRMA...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        <LoginPage
          metadata={state.metadata}
          authStatus={authStatus}
          authError={authError}
          onClearAuthError={clearAuthError}
          onLoginWithPassword={loginWithPassword}
          onSetupInitialPasswords={setupInitialPasswords}
          onSignInGoogle={signIn}
        />
        <PlantPassportModal
          plant={passportPlant}
          journals={state.journals}
          onClose={handleClosePassport}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F4] text-slate-900 pb-20 md:pb-0">
      {/* Top Bar strictly following 3-zone contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-[0_1px_3px_rgba(15,23,42,0.03)] px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 lg:gap-5">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleSelectTab('overview');
          }}
          className="flex items-center gap-2.5 shrink-0 min-w-0 group cursor-pointer"
          aria-label="Beranda Kebun IRMA SMA Negeri 2 Ciamis"
        >
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-slate-200/90 px-2 py-1 shadow-[0_1px_2px_rgba(15,23,42,0.04)] shrink-0">
            <img
              src="/assets/aistudio/images__1__848b234c.jpg"
              alt="Logo SMA Negeri 2 Ciamis"
              className="h-7 w-auto object-contain"
            />
            <span className="h-5 w-px bg-slate-200" aria-hidden="true" />
            <img
              src="/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png"
              alt="Logo IRMA Nurul Ihsan"
              className="h-7 w-auto object-contain"
            />
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block font-display text-base sm:text-lg font-bold tracking-tight text-emerald-950 whitespace-nowrap group-hover:text-emerald-800 transition-colors">
              Kebun IRMA
            </span>
            <span className="hidden sm:block text-[10px] font-medium text-slate-500 whitespace-nowrap">
              SMAN 2 Ciamis
            </span>
          </span>
        </a>

        <nav
          aria-label="Navigasi utama"
          className="hidden md:flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/80 p-1 text-xs font-medium text-slate-600 overflow-x-auto no-scrollbar"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleSelectTab(item.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 lg:px-3 py-2 rounded-lg transition-all duration-150 ${
                  isActive
                    ? 'bg-gradient-to-r from-emerald-800 to-emerald-700 text-white font-semibold shadow-sm cursor-default'
                    : 'text-slate-600 cursor-pointer hover:text-emerald-950 hover:bg-white hover:shadow-[0_1px_2px_rgba(15,23,42,0.05)] active:cursor-grabbing active:bg-emerald-700 active:text-white active:scale-[0.97]'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                  aria-hidden="true"
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          {permissions.canCreateJournal ? (
            <button
              type="button"
              onClick={() => {
                setEditingJournal(null);
                setQuickLogOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-800 to-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:from-emerald-900 hover:to-emerald-800 hover:shadow active:scale-[0.98] transition-all whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
            >
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-white/15">
                <NotebookPen className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              Catat Jurnal
            </button>
          ) : isAuthenticated ? (
            <button
              type="button"
              onClick={() => setAccessModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-all whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              {userRole ? ROLE_DEFINITIONS[userRole].shortLabel : 'Akun'}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signIn()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              Masuk Akun
            </button>
          )}
        </div>
      </header>

      {/* Workspace Automatic Sync & PWA Install Toolbar */}
      <SyncStatusBar
        isOnline={isOnline}
        pendingCount={pendingCount}
        isSyncing={isSyncing}
        lastSyncMessage={lastSyncMessage}
        onSyncNow={syncNow}
        isCloudConnected={isCloudConnected}
        isAuthenticated={isAuthenticated}
        activeDisplayName={activeDisplayName}
        activeUsername={activeUsername}
        activeGroupId={activeGroupId}
        userRole={userRole}
        authLoading={authLoading}
        roleLoading={roleLoading}
        onOpenAccessModal={() => setAccessModalOpen(true)}
        onSignIn={() => void signIn()}
      />

      {/* Main Content Container */}
      <main
        key={activeTab}
        className="flex-1 w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8 tab-panel-enter space-y-5"
      >
        {authError && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
              {authError}
            </span>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Tutup pesan kesalahan"
              className="p-1 rounded hover:bg-red-100 text-red-700 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {isAuthenticated && userRole === 'admin' && (
          <div className="rounded-xl border border-slate-300 bg-slate-100/80 px-4 py-2.5 text-xs text-slate-900 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
              <span>
                <strong>Mode Administrator Teknis</strong> — Admin fokus pada pengelolaan akun, hak akses RBAC, keamanan, konfigurasi domain QR, backup, audit log, dan pemulihan darurat (kendali operasional kebun dipegang Pembina).
              </span>
            </span>
          </div>
        )}

        {isAuthenticated && permissions.isReadOnlySupervisor && userRole && (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-950 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <Eye className="w-4 h-4 text-indigo-700 shrink-0" aria-hidden="true" />
              <span>
                <strong>{ROLE_DEFINITIONS[userRole].label}</strong> — Mode pengawasan baca-saja aktif. Anda dapat memantau seluruh data program, mengirim{' '}
                {userRole === 'kepsek' ? 'Arahan Evaluasi Kebijakan' : 'Catatan Monitoring'}, memantau Audit Log, dan mengunduh laporan PDF/Excel (.xlsx).
              </span>
            </span>
          </div>
        )}

        {activeTab === 'overview' && (
          <OverviewSection
            state={state}
            permissions={permissions}
            userRole={userRole}
            supervisorNotes={supervisorNotes}
            onAddSupervisorNote={addSupervisorNote}
            isOnline={isOnline}
            pendingCount={pendingCount}
            onToggleReminder={toggleReminder}
            onOpenQuickLog={() => {
              setEditingJournal(null);
              setQuickLogOpen(true);
            }}
            onNavigateTab={handleSelectTab}
            onOpenPassport={(plant) => setPassportPlant(plant)}
            onAddPlant={addPlant}
            onDeletePlant={deletePlant}
          />
        )}

        {activeTab === 'journal' && (
          <JournalSection
            state={state}
            permissions={permissions}
            onOpenQuickLog={() => {
              setEditingJournal(null);
              setQuickLogOpen(true);
            }}
            onEditJournal={(entry) => {
              setEditingJournal(entry);
              setQuickLogOpen(true);
            }}
            onDeleteJournal={deleteJournal}
            onToggleJournalParaf={toggleJournalParaf}
            onOpenGallery={() => handleSelectTab('gallery')}
          />
        )}

        {activeTab === 'schedule' && (
          <ScheduleSection
            state={state}
            permissions={permissions}
            onToggleReminder={toggleReminder}
            onUpdateNotifSettings={updateNotificationSettings}
            mobileNotifEnabled={mobileNotif.enabled}
            mobileNotifPermission={mobileNotif.permission}
            onToggleMobileNotif={mobileNotif.toggleDeviceNotifications}
            onSendTestMobileNotif={mobileNotif.sendTestReminder}
          />
        )}

        {activeTab === 'harvest' && (
          <HarvestSection
            state={state}
            permissions={permissions}
            onAddHarvest={addHarvest}
            onDeleteHarvest={deleteHarvest}
            onOpenFinance={() => handleSelectTab('finance')}
          />
        )}

        {activeTab === 'finance' && (
          <FinanceSection
            state={state}
            permissions={permissions}
            onAddFinance={addFinance}
            onDeleteFinance={deleteFinance}
          />
        )}

        {activeTab === 'gallery' && (
          <GallerySection
            state={state}
            permissions={permissions}
            onDeletePhoto={deletePhoto}
            onTogglePhotoVerified={togglePhotoVerified}
          />
        )}

        {activeTab === 'report' && (
          <ReportSection
            state={state}
            permissions={permissions}
            userRole={userRole}
            supervisorNotes={supervisorNotes}
            onAddSupervisorNote={addSupervisorNote}
            onLogWeeklyReport={logWeeklyReport}
            onDeleteWeeklyReport={deleteWeeklyReport}
            onUpdateReflection={updateCycleReflection}
          />
        )}

        {activeTab === 'map' && (
          <GardenMapSection state={state} isOnline={isOnline} />
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-slate-200/80 bg-white px-4 sm:px-6 lg:px-8 py-5 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 leading-relaxed">
          <div className="flex items-center gap-3">
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-200/80 px-2 py-1 shrink-0">
              <img
                src="/assets/aistudio/images__1__848b234c.jpg"
                alt="Logo SMA Negeri 2 Ciamis"
                className="h-6 w-auto object-contain"
              />
              <span className="h-4 w-px bg-slate-200" aria-hidden="true" />
              <img
                src="/assets/aistudio/logo_irma_nurul_ihsan_72c5b009.png"
                alt="Logo IRMA Nurul Ihsan"
                className="h-6 w-auto object-contain"
              />
            </div>
            <div>
              Aksi Ekologi {state.metadata.clubName} · {state.metadata.schoolName} ({state.metadata.academicYear})
            </div>
          </div>
          <div>
            Pembina: {state.metadata.advisors.join(' · ')} · Koordinator: {state.metadata.coordinator}
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Thumb-Zone Navigation (smooth scrollable across 8 separated tabs) */}
      <nav
        aria-label="Navigasi utama ponsel"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-2px_10px_rgba(15,23,42,0.06)] flex items-center overflow-x-auto no-scrollbar h-16 px-2 gap-1"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                mobileTabRefs.current[item.id] = el;
              }}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => handleSelectTab(item.id)}
              className={`relative flex flex-col items-center justify-center h-12 min-w-[60px] flex-1 shrink-0 rounded-xl text-[10px] font-medium transition-all duration-150 px-1.5 ${
                active
                  ? 'bg-gradient-to-b from-emerald-800 to-emerald-700 text-white font-semibold shadow-sm cursor-default'
                  : 'text-slate-500 cursor-pointer hover:text-emerald-900 hover:bg-emerald-50/80 active:cursor-grabbing active:bg-emerald-700 active:text-white active:scale-[0.95]'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" aria-hidden="true" />
              <span className="truncate max-w-[54px]">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Drawers & Modals */}
      <QuickLogDrawer
        open={quickLogOpen}
        onClose={() => {
          setQuickLogOpen(false);
          setEditingJournal(null);
        }}
        state={state}
        permissions={permissions}
        editingJournal={editingJournal}
        onSaveJournal={addJournal}
        onUpdateJournal={editJournal}
        onSavePhoto={addPhoto}
        onSaveHarvest={addHarvest}
        onCompleteReminders={completeRemindersByTypes}
      />

      <RbacAccessModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        user={user}
        localUser={localUser}
        authMode={authMode}
        isAuthenticated={isAuthenticated}
        activeDisplayName={activeDisplayName}
        activeUsername={activeUsername}
        activeGroupId={activeGroupId}
        userRole={userRole}
        permissions={permissions}
        authLoading={authLoading}
        roleLoading={roleLoading}
        userRolesList={userRolesList}
        roleInvitesList={roleInvitesList}
        localAccountsList={localAccountsList}
        auditLogs={auditLogs}
        studentGroupsList={studentGroupsList}
        onSignIn={signIn}
        onSignOut={signOut}
        onInviteUserRole={inviteUserRole}
        onUpdateUserRole={updateUserRole}
        onRemoveRoleInvite={removeRoleInvite}
        onUpsertLocalAccount={upsertLocalAccount}
        onDeleteLocalAccount={deleteLocalAccount}
        onProvisionMemberAccounts={provisionAllMemberAccounts}
        onAssignStudentGroup={assignStudentGroup}
        onRefreshAuditLogs={fetchAuditLogs}
        onDownloadBackup={downloadAdminBackup}
        onExecuteEmergencyRestore={executeEmergencyRestore}
      />

      <PlantPassportModal
        plant={passportPlant}
        journals={state.journals}
        onClose={handleClosePassport}
      />
    </div>
  );
}
