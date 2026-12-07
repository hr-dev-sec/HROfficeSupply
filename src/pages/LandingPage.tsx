import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  BookOpenCheck,
  Box,
  Building2,
  ClipboardList,
  HeartPulse,
  PenLine,
  Share2,
  SlidersHorizontal,
} from 'lucide-react';
import { AppearanceControls } from '../components/common/AppearanceControls';
import { AjiuLogoBadge, AjinomotoLogoTile, HseLogoBadge } from '../components/common/BrandEmblems';
import { RequestSopModal } from '../components/common/RequestSopModal';
import { ShareAccessModal } from '../components/common/ShareAccessModal';
import { InteractiveIsoBackground } from '../components/landing/InteractiveIsoBackground';
import {
  type HubScopeId,
  type HubScopeMeta,
  IsometricSupplyHub,
} from '../components/landing/IsometricSupplyHub';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';

export const LandingPage: React.FC = () => {
  const { user } = useAuth();
  const { theme, isDuoMode, colorTheme, activePreset } = useTheme();
  const { tr } = useLanguage();
  const navigate = useNavigate();

  const [sopOpen, setSopOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [mobilePrefsOpen, setMobilePrefsOpen] = useState(false);
  const [activeScope, setActiveScope] = useState<HubScopeId>('pkk');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [mousePos, setMousePos] = useState({ x: 0.62, y: 0.42 });
  const mobilePrefsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (mobilePrefsRef.current && !mobilePrefsRef.current.contains(e.target as Node)) {
        setMobilePrefsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Both Dark Mode and Duo-Tone (Perpaduan) showcase the deep atmospheric stage
  const darkBackdrop = theme === 'dark' || isDuoMode;

  const goldOrAccentMap: Record<string, { kicker: string; highlight: string; ctaBg: string; ctaText: string }> = {
    crimson: { kicker: '#2AD8A6', highlight: '#F7C948', ctaBg: '#F7C948', ctaText: '#111317' },
    ocean: { kicker: '#38BDF8', highlight: '#7DD3FC', ctaBg: '#38BDF8', ctaText: '#082032' },
    emerald: { kicker: '#34D399', highlight: '#F7C948', ctaBg: '#34D399', ctaText: '#052E16' },
    amber: { kicker: '#FBBF24', highlight: '#FDE68A', ctaBg: '#FBBF24', ctaText: '#1C1206' },
    slate: { kicker: '#A5B4FC', highlight: '#F7C948', ctaBg: '#F7C948', ctaText: '#111317' },
  };
  const darkPalette = goldOrAccentMap[colorTheme] || goldOrAccentMap.crimson;

  const scopes: Array<
    HubScopeMeta & { icon: React.FC<{ className?: string }> }
  > = [
    {
      id: 'office',
      num: '01',
      label: 'Office Supplies',
      caption: tr('ATK, Kertas & Kebutuhan Kerja HR', 'HR Stationery & Desk Supplies'),
      badgeColor: '#F7C948',
      badgeText: '#111317',
      icon: PenLine,
    },
    {
      id: 'overhead',
      num: '02',
      label: 'Overhead Goods',
      caption: tr('Distribusi Barang Operasional & Pantry', 'Operational & Pantry Goods'),
      badgeColor: '#2AD8A6',
      badgeText: '#06281E',
      icon: Box,
    },
    {
      id: 'assets',
      num: '03',
      label: tr('Inventaris Overhead', 'Overhead Inventory'),
      caption: tr('Pemantauan Aset MCH, ELC & Peralatan', 'MCH, ELC & Equipment Tracking'),
      badgeColor: '#9068FF',
      badgeText: '#FFFFFF',
      icon: ClipboardList,
    },
    {
      id: 'pkk',
      num: '04',
      label: tr('Operasional PKK', 'PKK Operations'),
      caption: tr('Obat Klinik PKK, ED & Order Medis', 'PKK Clinic Medicine, Expiry & Orders'),
      badgeColor: activePreset.primary,
      badgeText: '#FFFFFF',
      icon: HeartPulse,
    },
  ];

  const currentScope = scopes.find((s) => s.id === activeScope) || scopes[3];
  const CurrentScopeIcon = currentScope.icon;

  const handlePageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    setMousePos({
      x: e.clientX / Math.max(window.innerWidth, 1),
      y: e.clientY / Math.max(window.innerHeight, 1),
    });
  };

  const iconCircleBtnClass = darkBackdrop
    ? 'w-9 h-9 rounded-full border border-white/20 bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 backdrop-blur-md'
    : 'w-9 h-9 rounded-full border border-neutral-200/90 bg-white/95 hover:border-theme-primary hover:bg-neutral-50 text-neutral-700 flex items-center justify-center transition-colors cursor-pointer shrink-0 shadow-xs';

  return (
    <div
      onMouseMove={handlePageMouseMove}
      className={`relative min-h-[100dvh] flex flex-col overflow-x-clip transition-colors duration-300 ${
        isDuoMode
          ? 'text-white'
          : theme === 'dark'
          ? 'bg-theme-canvas text-[#F4F5F7]'
          : 'bg-theme-canvas text-[#111317]'
      }`}
      style={
        isDuoMode
          ? {
              background: `radial-gradient(120% 90% at 80% 18%, rgba(var(--brand-primary-rgb), 0.22), transparent 55%), linear-gradient(145deg, #0E0E38 0%, #121242 52%, #08091E 100%)`,
            }
          : undefined
      }
    >
      {/* Animated Interactive Background Canvas & Volumetric Glows */}
      <InteractiveIsoBackground
        primaryColor={activePreset.primary}
        accentColor={activePreset.accent}
        darkBackdrop={darkBackdrop}
        mouseNormX={mousePos.x}
        mouseNormY={mousePos.y}
      />

      {/* Minimal Header */}
      <header className="relative z-40 px-4 sm:px-6 lg:px-10 pt-3 sm:pt-4">
        <div
          className={`w-full max-w-[1380px] mx-auto transition-all duration-300 ${
            isDuoMode
              ? 'rounded-2xl border border-white/12 bg-[#0B0C26]/70 backdrop-blur-xl px-4 sm:px-5'
              : ''
          }`}
        >
          <div className="h-14 sm:h-15 flex items-center justify-between gap-3">
            {/* Brand Wordmark */}
            <Link
              to="/"
              className="group flex items-center gap-2.5 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-primary rounded-xl"
            >
              <AjinomotoLogoTile
                size="sm"
                className="transition-transform duration-200 group-hover:scale-105"
              />
              <span
                className={`font-display font-extrabold text-[15px] sm:text-[17px] tracking-tight ${
                  darkBackdrop ? 'text-white' : 'text-[#111317]'
                }`}
              >
                HR SupplyHub
              </span>
            </Link>

            {/* Compact Right Utilities & Sign In Pill */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden md:flex items-center">
                <AppearanceControls compact variant="pill" onDarkSurface={darkBackdrop} />
              </div>

              {/* Mobile Compact Preferences Popover */}
              <div ref={mobilePrefsRef} className="relative md:hidden">
                <button
                  type="button"
                  onClick={() => setMobilePrefsOpen((v) => !v)}
                  aria-label={tr('Bahasa & Tema', 'Language & Theme')}
                  title={tr('Bahasa & Tema', 'Language & Theme')}
                  className={iconCircleBtnClass}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
                {mobilePrefsOpen && (
                  <div className="absolute right-0 mt-2 p-2.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#161920] text-[#111317] dark:text-white shadow-2xl z-50">
                    <AppearanceControls compact variant="pill" />
                  </div>
                )}
              </div>

              {/* Icon-Only SOP / WI Button */}
              <button
                type="button"
                onClick={() => setSopOpen(true)}
                aria-label={tr('Panduan SOP / WI', 'SOP / Work Instruction')}
                title={tr('Panduan SOP / WI', 'SOP / Work Instruction')}
                className={iconCircleBtnClass}
              >
                <BookOpenCheck className="w-4 h-4" />
              </button>

              {/* Icon-Only Share Button */}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                aria-label={tr('Bagikan tautan & kode QR', 'Share link & QR code')}
                title={tr('Bagikan Akses & QR Code', 'Share Access & QR Code')}
                className={iconCircleBtnClass}
              >
                <Share2 className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => navigate(user ? '/app/dashboard' : '/login')}
                style={
                  darkBackdrop
                    ? { backgroundColor: darkPalette.ctaBg, color: darkPalette.ctaText }
                    : { backgroundColor: activePreset.primary, color: '#FFFFFF' }
                }
                className="inline-flex items-center gap-1.5 h-9 px-4 sm:px-5 rounded-full text-xs sm:text-[13px] font-bold shadow-md hover:-translate-y-0.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{user ? tr('Dashboard', 'Dashboard') : tr('Masuk', 'Sign In')}</span>
                <ArrowRight className="w-3.5 h-3.5 hidden sm:inline" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Focal Hero & Isometric Interactive Hub */}
      <main className="relative z-10 flex-1 flex items-center py-6 sm:py-8 lg:py-10 px-4 sm:px-6 lg:px-10">
        <div className="w-full max-w-[1380px] mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-8 xl:gap-12 items-center">
            {/* Left Column: Editorial Headline & Direct Actions */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-5 min-w-0 space-y-6"
            >
              <div className="space-y-1.5">
                <div
                  className="text-[11px] font-bold tracking-[0.16em] uppercase"
                  style={{ color: darkBackdrop ? darkPalette.kicker : activePreset.primary }}
                >
                  {tr('Departemen Human Resources', 'Human Resources Department')}
                </div>
                <p
                  className={`text-xs sm:text-[13px] font-medium leading-snug ${
                    darkBackdrop ? 'text-white/75' : 'text-neutral-600'
                  }`}
                >
                  PT Ajinomoto Indonesia – PT Ajinex International · Mojokerto Factory
                </p>
              </div>

              <h1
                className={`font-display font-extrabold tracking-[-0.03em] leading-[1.03] ${
                  darkBackdrop ? 'text-white' : 'text-[#111317]'
                }`}
                style={{ fontSize: 'clamp(2.35rem, 4.15vw, 3.9rem)', textWrap: 'balance' }}
              >
                {tr('Kendali Persediaan, Aset &', 'Supply Control, Assets &')}
                <span
                  className="block mt-1"
                  style={{ color: darkBackdrop ? darkPalette.highlight : activePreset.primary }}
                >
                  {tr('Operasional Klinik PKK', 'PKK Clinic Operations')}
                </span>
              </h1>

              <p
                className={`text-sm sm:text-[15.5px] leading-[1.68] max-w-md ${
                  darkBackdrop ? 'text-white/78' : 'text-neutral-600'
                }`}
              >
                {tr(
                  'Portal terpadu untuk Office Supplies, Overhead Goods, Inventaris Overhead, serta Operasional Obat Klinik PKK.',
                  'Unified portal for Office Supplies, Overhead Goods, Overhead Inventory, and PKK Clinic Medicine Operations.'
                )}
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate(user ? '/app/dashboard' : '/login')}
                  style={
                    darkBackdrop
                      ? { backgroundColor: darkPalette.ctaBg, color: darkPalette.ctaText }
                      : { backgroundColor: activePreset.primary, color: '#FFFFFF' }
                  }
                  className="group inline-flex items-center gap-2.5 px-6 py-3.5 rounded-xl text-xs sm:text-sm font-bold shadow-lg hover:-translate-y-0.5 transition-all whitespace-nowrap cursor-pointer"
                >
                  <span>
                    {user
                      ? tr('Masuk ke Workspace', 'Enter Workspace')
                      : tr('Masuk ke Sistem', 'Sign In to System')}
                  </span>
                  <ArrowRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/pengambilan')}
                  className={`inline-flex items-center gap-2.5 px-5 py-3.5 rounded-xl border text-xs sm:text-sm font-semibold hover:-translate-y-0.5 transition-all whitespace-nowrap cursor-pointer ${
                    darkBackdrop
                      ? 'border-white/25 bg-white/5 hover:bg-white/12 text-white backdrop-blur-md'
                      : 'border-neutral-300 bg-white/90 hover:border-theme-primary hover:bg-white text-[#111317] shadow-xs'
                  }`}
                >
                  <ClipboardList className="w-4 h-4 shrink-0" />
                  <span>{tr('Form Pengambilan Karyawan', 'Employee Supply Request')}</span>
                </button>
              </div>
            </motion.div>

            {/* Right Column: Interactive Isometric 3D Diagram + Floating Mojokerto Factory Card */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.52, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-7 min-w-0 space-y-4"
            >
              {/* 3D Isometric Interactive Platform Network */}
              <IsometricSupplyHub
                activeScope={activeScope}
                onSelectScope={setActiveScope}
                scopes={scopes}
                darkBackdrop={darkBackdrop}
                primaryColor={activePreset.primary}
              />

              {/* Mobile Node Selector Strip (<sm) */}
              <div className="grid grid-cols-2 sm:hidden gap-2">
                {scopes.map((sc) => {
                  const isActive = sc.id === activeScope;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setActiveScope(sc.id)}
                      className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold border text-left transition-all cursor-pointer ${
                        isActive
                          ? darkBackdrop
                            ? 'bg-white text-[#111317] border-white shadow-md'
                            : 'bg-[#111317] text-white border-[#111317] shadow-md'
                          : darkBackdrop
                          ? 'bg-white/10 text-white border-white/15'
                          : 'bg-white text-[#111317] border-neutral-200'
                      }`}
                    >
                      <span
                        className="w-5 h-5 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center shrink-0"
                        style={{ backgroundColor: sc.badgeColor, color: sc.badgeText }}
                      >
                        {sc.num}
                      </span>
                      <span className="truncate">{sc.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Mojokerto Factory & Active Scope Horizontal Card */}
              <div
                className={`rounded-2xl overflow-hidden grid grid-cols-1 sm:grid-cols-12 border transition-colors duration-300 ${
                  theme === 'dark' && !isDuoMode
                    ? 'bg-[#151824]/95 text-white border-white/12 shadow-[0_24px_56px_-18px_rgba(0,0,0,0.65)]'
                    : 'bg-white text-[#111317] border-neutral-200/80 shadow-[0_24px_56px_-18px_rgba(7,9,28,0.42)]'
                }`}
              >
                {/* Left Photo */}
                <div className="sm:col-span-6 relative min-h-[155px] sm:min-h-[168px] overflow-hidden bg-neutral-900">
                  {!heroImgFailed ? (
                    <img
                      src="/assets/aistudio/grup_ajinomoto_indonesia-dmQw_large_0e1fe3a6.jpeg"
                      alt="PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover absolute inset-0"
                    />
                  ) : (
                    <div
                      className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-white"
                      style={{
                        background: `linear-gradient(135deg, ${activePreset.loginFrom}, ${activePreset.loginTo})`,
                      }}
                    >
                      <Building2 className="w-8 h-8 mb-1.5 opacity-85" />
                      <div className="font-display font-bold text-sm">Mojokerto Factory</div>
                    </div>
                  )}
                  <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/95 shadow-sm">
                    <AjiuLogoBadge size="sm" />
                    <HseLogoBadge size="sm" />
                  </div>
                </div>

                {/* Right Facility Identity & Active Selected Module Detail */}
                <div className="sm:col-span-6 p-4 sm:p-5 flex flex-col justify-between gap-3">
                  <div>
                    <div
                      className="text-[10px] font-bold tracking-[0.16em] uppercase"
                      style={{
                        color:
                          theme === 'dark' && !isDuoMode ? darkPalette.kicker : activePreset.primary,
                      }}
                    >
                      MOJOKERTO FACTORY
                    </div>
                    <div className="font-display font-extrabold text-sm sm:text-[15px] leading-snug mt-0.5">
                      PT Ajinomoto Indonesia – PT Ajinex International
                    </div>
                  </div>

                  <div
                    className={`pt-3 border-t ${
                      theme === 'dark' && !isDuoMode ? 'border-white/10' : 'border-neutral-200/80'
                    }`}
                  >
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={currentScope.id}
                        initial={{ opacity: 0, y: 5 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -5 }}
                        transition={{ duration: 0.18 }}
                        className="flex items-center gap-2.5"
                      >
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                          style={{
                            backgroundColor: currentScope.badgeColor,
                            color: currentScope.badgeText,
                          }}
                        >
                          <CurrentScopeIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">
                            {currentScope.num} · {currentScope.label}
                          </div>
                          <div
                            className={`text-[11px] truncate ${
                              theme === 'dark' && !isDuoMode ? 'text-neutral-400' : 'text-neutral-500'
                            }`}
                          >
                            {currentScope.caption}
                          </div>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </main>

      {/* Quiet Corporate Footer */}
      <footer className="relative z-10 py-5 px-4 sm:px-6 lg:px-10">
        <div
          className={`w-full max-w-[1380px] mx-auto pt-4 border-t flex flex-col sm:flex-row items-center justify-between gap-3 ${
            darkBackdrop ? 'border-white/10' : 'border-neutral-200/80'
          }`}
        >
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <AjinomotoLogoTile size="sm" />
            <AjiuLogoBadge size="sm" />
            <HseLogoBadge size="sm" />
            <span
              className={`text-xs font-semibold pl-1 ${
                darkBackdrop ? 'text-white/85' : 'text-neutral-700'
              }`}
            >
              HR SupplyHub · {tr('Departemen Human Resources', 'Human Resources Department')}
            </span>
          </div>
          <div
            className={`text-xs text-center sm:text-right ${
              darkBackdrop ? 'text-white/60' : 'text-neutral-500'
            }`}
          >
            © 2026 PT Ajinomoto Indonesia – PT Ajinex International, Mojokerto Factory
          </div>
        </div>
      </footer>

      {/* SOP / Work Instruction Modal */}
      <RequestSopModal
        open={sopOpen}
        onClose={() => setSopOpen(false)}
        onStartRequest={() => navigate('/pengambilan')}
      />

      {/* Share & Multi-Device Access Modal */}
      <ShareAccessModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        defaultTarget="PORTAL"
      />
    </div>
  );
};
