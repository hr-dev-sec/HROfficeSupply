import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useMotionTemplate, useMotionValue, useSpring } from 'framer-motion';
import {
  ArrowRight,
  BookOpenCheck,
  Building2,
  ClipboardList,
  HeartPulse,
  Layers,
  PackageCheck,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { AppearanceControls } from '../components/common/AppearanceControls';
import { AjiuLogoBadge, AjinomotoLogoTile, HseLogoBadge } from '../components/common/BrandEmblems';
import { RequestSopModal } from '../components/common/RequestSopModal';
import { ShareAccessModal } from '../components/common/ShareAccessModal';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';

type ScopeId = 'office' | 'overhead' | 'assets' | 'pkk';

export const LandingPage: React.FC = () => {
  const { user } = useAuth();
  const { activePreset } = useTheme();
  const { tr } = useLanguage();
  const navigate = useNavigate();

  const [sopOpen, setSopOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [mobilePrefsOpen, setMobilePrefsOpen] = useState(false);
  const [activeScope, setActiveScope] = useState<ScopeId>('pkk');
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const mobilePrefsRef = useRef<HTMLDivElement>(null);

  // Smooth interactive ambient spotlight
  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.35);
  const smoothX = useSpring(mouseX, { stiffness: 55, damping: 24 });
  const smoothY = useSpring(mouseY, { stiffness: 55, damping: 24 });

  // Tactile 3D tilt on showcase frame
  const frameRef = useRef<HTMLDivElement>(null);
  const tiltX = useSpring(0, { stiffness: 130, damping: 20 });
  const tiltY = useSpring(0, { stiffness: 130, damping: 20 });

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (mobilePrefsRef.current && !mobilePrefsRef.current.contains(e.target as Node)) {
        setMobilePrefsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const handlePageMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    mouseX.set(e.clientX / window.innerWidth);
    mouseY.set(e.clientY / window.innerHeight);
  };

  const handleFrameMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    tiltX.set(-py * 5.5);
    tiltY.set(px * 5.5);
  };

  const handleFrameMouseLeave = () => {
    tiltX.set(0);
    tiltY.set(0);
  };

  const spotlightBg = useMotionTemplate`radial-gradient(720px circle at calc(${smoothX} * 100%) calc(${smoothY} * 100%), rgba(var(--brand-accent-rgb), 0.14), rgba(var(--brand-primary-rgb), 0.06) 42%, transparent 74%)`;

  const scopes: Array<{
    id: ScopeId;
    num: string;
    label: string;
    caption: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'office',
      num: '01',
      label: 'Office Supplies',
      caption: tr('Kendali ATK & Kebutuhan Kerja HR', 'HR Stationery & Desk Supply Control'),
      icon: PackageCheck,
    },
    {
      id: 'overhead',
      num: '02',
      label: 'Overhead Goods',
      caption: tr('Distribusi Barang Operasional & Pantry', 'Operational & Pantry Goods Distribution'),
      icon: Layers,
    },
    {
      id: 'assets',
      num: '03',
      label: tr('Inventaris Overhead', 'Overhead Inventory'),
      caption: tr('Pemantauan Aset MCH, ELC & ATK Pabrik', 'Factory MCH, ELC & Tool Asset Tracking'),
      icon: ShieldCheck,
    },
    {
      id: 'pkk',
      num: '04',
      label: tr('Operasional PKK', 'PKK Operations'),
      caption: tr('Obat Klinik PKK, ED & Request Medis', 'PKK Clinic Medicine, Expiry & Orders'),
      icon: HeartPulse,
    },
  ];

  const currentScope = scopes.find((s) => s.id === activeScope) || scopes[3];
  const ScopeIcon = currentScope.icon;

  return (
    <div
      onMouseMove={handlePageMouseMove}
      className="relative min-h-[100dvh] flex flex-col overflow-x-clip bg-theme-canvas text-[#1A1D21] dark:text-[#F4F5F7] transition-colors duration-300"
    >
      {/* Atmospheric Architectural Grid & Interactive Theme Light Fields */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.46] dark:opacity-[0.18]"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148, 152, 160, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 152, 160, 0.14) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
            maskImage: 'radial-gradient(ellipse 88% 80% at 50% 44%, black 28%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 88% 80% at 50% 44%, black 28%, transparent 100%)',
          }}
        />
        <motion.div className="absolute inset-0" style={{ background: spotlightBg }} />
        <motion.div
          animate={{ x: [0, 28, 0], y: [0, -18, 0], scale: [1, 1.06, 1] }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -top-44 right-[-8%] w-[600px] h-[600px] rounded-full blur-[135px] opacity-[0.16] dark:opacity-[0.22]"
          style={{ backgroundColor: activePreset.primary }}
        />
        <motion.div
          animate={{ x: [0, -24, 0], y: [0, 22, 0], scale: [1, 1.07, 1] }}
          transition={{ duration: 20, repeat: Infinity, ease: 'easeInOut' }}
          className="absolute -bottom-48 -left-24 w-[560px] h-[560px] rounded-full blur-[135px] opacity-[0.15] dark:opacity-[0.14]"
          style={{ backgroundColor: activePreset.accent }}
        />
      </div>

      {/* Minimal Floating Header — Brand + Icon Utilities + Primary CTA */}
      <header className="sticky top-0 z-40 px-3 sm:px-6 lg:px-10 pt-3">
        <div
          className="w-full max-w-[1440px] mx-auto rounded-2xl border bg-white/82 dark:bg-[#11151C]/84 backdrop-blur-2xl shadow-[0_12px_36px_-14px_rgba(24,26,32,0.12)] dark:shadow-[0_16px_42px_-12px_rgba(0,0,0,0.65)]"
          style={{ borderColor: `rgba(var(--brand-accent-rgb), 0.24)` }}
        >
          <div className="px-3.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
            {/* Brand Wordmark */}
            <Link
              to="/"
              className="group flex items-center gap-2.5 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-theme-primary rounded-lg"
            >
              <AjinomotoLogoTile
                size="sm"
                className="transition-transform duration-300 group-hover:scale-105"
              />
              <span className="font-display font-extrabold text-[15px] sm:text-[17px] tracking-tight text-[#181B20] dark:text-white">
                HR SupplyHub
              </span>
            </Link>

            {/* Compact Utility Icons & Single Primary CTA */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden md:flex items-center">
                <AppearanceControls compact />
              </div>

              {/* Mobile Compact Appearance Switcher Popover */}
              <div ref={mobilePrefsRef} className="relative md:hidden">
                <button
                  type="button"
                  onClick={() => setMobilePrefsOpen((v) => !v)}
                  aria-label={tr('Bahasa & Tema', 'Language & Theme')}
                  title={tr('Bahasa & Tema', 'Language & Theme')}
                  className="w-10 h-10 rounded-xl border border-neutral-200/90 dark:border-white/15 bg-white/85 dark:bg-white/5 hover:bg-neutral-100 dark:hover:bg-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>
                {mobilePrefsOpen && (
                  <div className="absolute right-0 mt-2 p-2.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#161920] shadow-2xl z-50">
                    <AppearanceControls compact />
                  </div>
                )}
              </div>

              {/* Icon-Only SOP / WI Button */}
              <button
                type="button"
                onClick={() => setSopOpen(true)}
                aria-label={tr('Panduan SOP / WI', 'SOP / Work Instruction')}
                title={tr('Panduan SOP / WI', 'SOP / Work Instruction')}
                className="w-10 h-10 rounded-xl border border-neutral-200/90 dark:border-white/15 bg-white/85 dark:bg-white/5 hover:border-theme-primary hover:bg-neutral-50 dark:hover:bg-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <BookOpenCheck className="w-4 h-4 text-theme-primary" />
              </button>

              {/* Icon-Only Share Button */}
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                aria-label={tr('Bagikan tautan & kode QR', 'Share link & QR code')}
                title={tr('Bagikan Akses & QR Code', 'Share Access & QR Code')}
                className="w-10 h-10 rounded-xl border border-neutral-200/90 dark:border-white/15 bg-white/85 dark:bg-white/5 hover:border-theme-primary hover:bg-neutral-50 dark:hover:bg-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <Share2 className="w-4 h-4 text-theme-primary" />
              </button>

              <button
                type="button"
                onClick={() => navigate(user ? '/app/dashboard' : '/login')}
                className="group relative overflow-hidden inline-flex items-center gap-1.5 h-10 px-4 sm:px-5 rounded-xl text-white text-xs sm:text-sm font-semibold hover:-translate-y-0.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  background: `linear-gradient(to bottom, ${activePreset.primary}, ${activePreset.primaryHover})`,
                  boxShadow: `0 10px 24px -8px rgba(var(--brand-primary-rgb), 0.52)`,
                }}
              >
                <span>{user ? tr('Dashboard', 'Dashboard') : tr('Masuk', 'Sign In')}</span>
                <ArrowRight className="w-3.5 h-3.5 hidden sm:inline transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Focal Hero Canvas — High-Craft Kinetic Showcase */}
      <main className="relative z-10 flex-1 flex items-center py-8 sm:py-10 lg:py-12">
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 xl:gap-14 items-center">
            {/* Left Column: Sharp Editorial Statement & Direct Entry */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-5 min-w-0 space-y-6"
            >
              {/* Clean Facility Lockup (Unboxed, no pills) */}
              <div className="space-y-1.5">
                <div className="flex items-center gap-3">
                  <span
                    className="h-[1.5px] w-9 shrink-0"
                    style={{
                      background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.accent})`,
                    }}
                  />
                  <span className="text-[11px] font-bold tracking-[0.16em] uppercase text-theme-accent">
                    {tr('Departemen Human Resources', 'Human Resources Department')}
                  </span>
                </div>
                <p className="pl-12 text-xs sm:text-[13px] font-semibold text-neutral-600 dark:text-neutral-300 leading-snug">
                  PT Ajinomoto Indonesia - PT Ajinex International · Mojokerto Factory
                </p>
              </div>

              {/* Bold Balanced Display Headline */}
              <h1
                className="font-display font-extrabold tracking-[-0.03em] leading-[1.06] text-[#181B20] dark:text-white"
                style={{ fontSize: 'clamp(2.25rem, 3.85vw, 3.85rem)', textWrap: 'balance' }}
              >
                {tr('Kendali Persediaan, Aset & ', 'Supply Control, Assets & ')}
                <span
                  className="block mt-1 text-transparent bg-clip-text"
                  style={{
                    backgroundImage: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.accent})`,
                  }}
                >
                  {tr('Operasional Klinik PKK', 'PKK Clinic Operations')}
                </span>
              </h1>

              {/* Crisp Single-Sentence Subtitle */}
              <p className="text-sm sm:text-base xl:text-[17px] text-neutral-600 dark:text-neutral-300/90 leading-[1.68] max-w-xl">
                {tr(
                  'Portal terpadu pengelolaan Office Supplies, Overhead Goods, Inventaris Overhead, serta Operasional Obat dan Pengadaan Klinik PKK.',
                  'Unified portal for Office Supplies, Overhead Goods, Overhead Inventory, and PKK Clinic Medicine Operations.'
                )}
              </p>

              {/* Action Pair: 1 Primary CTA + 1 Employee Request Action */}
              <div className="pt-1 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate(user ? '/app/dashboard' : '/login')}
                  className="group relative overflow-hidden inline-flex items-center gap-3 px-6 sm:px-7 py-3.5 sm:py-4 rounded-2xl text-white font-semibold text-sm tracking-wide hover:-translate-y-0.5 active:translate-y-0 transition-all whitespace-nowrap cursor-pointer"
                  style={{
                    background: `linear-gradient(to right, ${activePreset.primary}, ${activePreset.primaryHover})`,
                    boxShadow: `0 20px 42px -12px rgba(var(--brand-primary-rgb), 0.56)`,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 -left-full w-1/2 skew-x-[-24deg] bg-gradient-to-r from-transparent via-white/25 to-transparent transition-transform duration-700 group-hover:translate-x-[360%]"
                  />
                  <span className="relative z-10">
                    {user
                      ? tr('Masuk ke Workspace', 'Enter Workspace')
                      : tr('Masuk ke Sistem', 'Sign In to System')}
                  </span>
                  <ArrowRight className="relative z-10 w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/pengambilan')}
                  className="inline-flex items-center gap-2.5 px-5 sm:px-6 py-3.5 sm:py-4 rounded-2xl border bg-white/85 dark:bg-[#14171E]/85 hover:bg-white dark:hover:bg-[#1A1E26] text-[#1A1D21] dark:text-white font-semibold text-sm tracking-wide shadow-[0_12px_28px_-14px_rgba(24,26,32,0.16)] hover:-translate-y-0.5 active:translate-y-0 transition-all whitespace-nowrap cursor-pointer"
                  style={{ borderColor: `rgba(var(--brand-accent-rgb), 0.5)` }}
                >
                  <ClipboardList className="w-4 h-4 text-theme-primary shrink-0" />
                  <span>{tr('Form Pengambilan Karyawan', 'Employee Supply Request')}</span>
                </button>
              </div>

              {/* Interactive 4-Scope Selector Rail (No wall of text, interactive focus) */}
              <div
                role="tablist"
                aria-label={tr('Cakupan operasional', 'Operational scopes')}
                className="pt-5 border-t grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3"
                style={{ borderColor: `rgba(var(--brand-accent-rgb), 0.25)` }}
              >
                {scopes.map((sc) => {
                  const isActive = sc.id === activeScope;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveScope(sc.id)}
                      className={`group text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer ${
                        isActive
                          ? 'bg-white dark:bg-[#161B24] shadow-[0_10px_24px_-12px_rgba(0,0,0,0.22)]'
                          : 'bg-transparent border-transparent hover:bg-white/60 dark:hover:bg-white/5'
                      }`}
                      style={
                        isActive
                          ? { borderColor: `rgba(var(--brand-primary-rgb), 0.45)` }
                          : undefined
                      }
                    >
                      <div
                        className={`font-mono-num text-[11px] font-bold tabular-nums transition-colors ${
                          isActive ? 'text-theme-primary' : 'text-theme-accent'
                        }`}
                      >
                        {sc.num}
                      </div>
                      <div className="text-xs font-bold text-[#181B20] dark:text-white leading-snug mt-0.5">
                        {sc.label}
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>

            {/* Right Column: Layered Architectural 3D Showcase Stage */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-7 min-w-0 relative px-1 sm:px-4 py-3 sm:py-5"
            >
              {/* Subtle Architectural Orbital Rings */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[104%] aspect-square rounded-full border"
                style={{ borderColor: `rgba(var(--brand-accent-rgb), 0.18)` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[84%] aspect-square rounded-full border border-dashed"
                style={{ borderColor: `rgba(var(--brand-primary-rgb), 0.18)` }}
              />

              {/* Offset Tonal Depth Layer Behind Main Visual */}
              <div
                aria-hidden="true"
                className="hidden sm:block pointer-events-none absolute inset-5 rounded-[30px] -rotate-2 opacity-60 dark:opacity-35 border"
                style={{
                  background: `linear-gradient(135deg, rgba(var(--brand-primary-rgb), 0.12), rgba(var(--brand-accent-rgb), 0.14))`,
                  borderColor: `rgba(var(--brand-accent-rgb), 0.25)`,
                }}
              />

              {/* Corner Precision Brackets */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 left-0 sm:left-2 w-5 h-5 border-t-2 border-l-2 rounded-tl-md"
                style={{ borderColor: activePreset.accent }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1 right-0 sm:right-2 w-5 h-5 border-t-2 border-r-2 rounded-tr-md"
                style={{ borderColor: activePreset.accent }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1 left-0 sm:left-2 w-5 h-5 border-b-2 border-l-2 rounded-bl-md"
                style={{ borderColor: activePreset.accent }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1 right-0 sm:right-2 w-5 h-5 border-b-2 border-r-2 rounded-br-md"
                style={{ borderColor: activePreset.accent }}
              />

              <div style={{ perspective: 1300 }}>
                <motion.div
                  ref={frameRef}
                  onMouseMove={handleFrameMouseMove}
                  onMouseLeave={handleFrameMouseLeave}
                  style={{ rotateX: tiltX, rotateY: tiltY, transformStyle: 'preserve-3d' }}
                  className="relative"
                >
                  <div
                    className="p-[1.5px] rounded-[28px] shadow-[0_34px_82px_-20px_rgba(24,26,32,0.34)] dark:shadow-[0_38px_88px_-18px_rgba(0,0,0,0.85)]"
                    style={{
                      background: `linear-gradient(135deg, ${activePreset.accent}, rgba(255,255,255,0.55), ${activePreset.primary})`,
                    }}
                  >
                    <div className="group relative rounded-[26.5px] p-2 sm:p-2.5 bg-white/92 dark:bg-[#131720]/95 backdrop-blur-xl">
                      <div className="relative rounded-[20px] overflow-hidden bg-neutral-950">
                        {!heroImgFailed ? (
                          <img
                            src="/assets/aistudio/grup_ajinomoto_indonesia-dmQw_large_0e1fe3a6.jpeg"
                            alt="PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory"
                            referrerPolicy="no-referrer"
                            onError={() => setHeroImgFailed(true)}
                            className="w-full aspect-[16/10] object-cover block contrast-[1.04] saturate-[1.06] transition-transform duration-700 ease-out group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div
                            className="w-full aspect-[16/10] flex flex-col items-center justify-center p-8 text-center text-white"
                            style={{
                              background: `linear-gradient(135deg, ${activePreset.loginFrom}, ${activePreset.loginTo})`,
                            }}
                          >
                            <Building2 className="w-10 h-10 mb-3 opacity-80" />
                            <div className="font-display font-bold text-lg">Mojokerto Factory</div>
                            <div className="text-xs text-white/75 mt-1">
                              PT Ajinomoto Indonesia - PT Ajinex International
                            </div>
                          </div>
                        )}

                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0A0D13]/92 via-[#0A0D13]/22 to-transparent" />
                        <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/20 rounded-[20px]" />

                        {/* Floating Institutional Emblem Strip (Top-Right) */}
                        <div className="absolute top-3 right-3 sm:top-4 sm:right-4 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-black/45 backdrop-blur-md border border-white/15">
                          <AjiuLogoBadge size="sm" />
                          <HseLogoBadge size="sm" />
                        </div>

                        {/* Interactive Bottom Scrim Synchronized With Selected Scope */}
                        <div className="absolute inset-x-0 bottom-0 p-4 sm:p-6">
                          <div
                            className="pt-3.5 border-t flex flex-wrap items-end justify-between gap-3"
                            style={{ borderColor: `rgba(var(--brand-accent-rgb), 0.42)` }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-white/85">
                                <Building2 className="w-3.5 h-3.5 shrink-0" style={{ color: activePreset.accent }} />
                                <span>Mojokerto Factory</span>
                              </div>
                              <div className="text-xs sm:text-sm xl:text-[15px] font-display font-bold text-white mt-0.5 leading-snug">
                                PT Ajinomoto Indonesia - PT Ajinex International
                              </div>
                            </div>

                            <AnimatePresence mode="wait">
                              <motion.div
                                key={currentScope.id}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -6 }}
                                transition={{ duration: 0.18 }}
                                className="flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-black/55 backdrop-blur-md border border-white/15 text-white shrink-0 max-w-full"
                              >
                                <ScopeIcon className="w-4 h-4 shrink-0 text-[#F6D37A]" />
                                <div className="min-w-0 leading-tight">
                                  <div className="text-[11px] font-bold truncate">
                                    {currentScope.num} · {currentScope.label}
                                  </div>
                                  <div className="text-[10px] text-white/75 truncate hidden sm:block">
                                    {currentScope.caption}
                                  </div>
                                </div>
                              </motion.div>
                            </AnimatePresence>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              </div>
            </motion.div>
          </div>
        </div>
      </main>

      {/* Quiet Corporate Footer */}
      <footer className="relative z-10 py-5">
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10">
          <div
            className="h-px w-full mb-5"
            style={{
              background: `linear-gradient(to right, transparent, rgba(var(--brand-accent-rgb), 0.42), transparent)`,
            }}
          />
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
              <AjinomotoLogoTile size="sm" />
              <AjiuLogoBadge size="sm" />
              <HseLogoBadge size="sm" />
              <span className="text-xs font-semibold tracking-wide text-neutral-700 dark:text-neutral-300 pl-1">
                HR SupplyHub · {tr('Departemen Human Resources', 'Human Resources Department')}
              </span>
            </div>
            <div className="text-xs text-neutral-500 dark:text-neutral-400 text-center sm:text-right">
              © 2026 PT Ajinomoto Indonesia - PT Ajinex International, Mojokerto Factory
            </div>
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
