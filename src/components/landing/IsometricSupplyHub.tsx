import React, { useRef } from 'react';
import { motion, useSpring } from 'framer-motion';

export type HubScopeId = 'office' | 'overhead' | 'assets' | 'pkk';

export interface HubScopeMeta {
  id: HubScopeId;
  num: string;
  label: string;
  caption: string;
  badgeColor: string;
  badgeText: string;
}

interface IsometricSupplyHubProps {
  activeScope: HubScopeId;
  onSelectScope: (id: HubScopeId) => void;
  scopes: HubScopeMeta[];
  darkBackdrop: boolean;
  primaryColor: string;
}

export const IsometricSupplyHub: React.FC<IsometricSupplyHubProps> = ({
  activeScope,
  onSelectScope,
  scopes,
  darkBackdrop,
  primaryColor,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const rotateX = useSpring(0, { stiffness: 120, damping: 20 });
  const rotateY = useSpring(0, { stiffness: 120, damping: 20 });

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    rotateX.set(-py * 7);
    rotateY.set(px * 8);
  };

  const handleMouseLeave = () => {
    rotateX.set(0);
    rotateY.set(0);
  };

  const byId = new Map(scopes.map((s) => [s.id, s]));
  const s01 = byId.get('office')!;
  const s02 = byId.get('overhead')!;
  const s03 = byId.get('assets')!;
  const s04 = byId.get('pkk')!;

  const renderCallout = (
    scope: HubScopeMeta,
    positionClass: string
  ) => {
    const isActive = activeScope === scope.id;
    return (
      <button
        key={scope.id}
        type="button"
        onClick={() => onSelectScope(scope.id)}
        aria-pressed={isActive}
        className={`${positionClass} z-20 inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold transition-all duration-200 whitespace-nowrap cursor-pointer shadow-lg ${
          isActive
            ? darkBackdrop
              ? 'bg-white text-[#111317] scale-[1.04] ring-2 ring-white/40'
              : 'bg-[#111317] text-white scale-[1.04] ring-2 ring-black/15'
            : darkBackdrop
            ? 'bg-[#1B1C4B]/90 hover:bg-[#252761] text-white/95 border border-white/15 backdrop-blur-md'
            : 'bg-white/95 hover:bg-white text-[#111317] border border-neutral-200/90 backdrop-blur-md'
        }`}
      >
        <span
          className="w-5 h-5 rounded-full text-[10px] font-mono-num font-bold flex items-center justify-center shrink-0"
          style={{
            backgroundColor: scope.badgeColor,
            color: scope.badgeText,
          }}
        >
          {scope.num}
        </span>
        <span>{scope.label}</span>
      </button>
    );
  };

  return (
    <div style={{ perspective: 1200 }} className="relative w-full">
      <motion.div
        ref={stageRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{ rotateX, rotateY, transformStyle: 'preserve-3d' }}
        className="relative w-full max-w-[660px] mx-auto select-none"
      >
        {/* Interactive Isometric SVG Diorama */}
        <svg
          viewBox="0 0 760 490"
          className="w-full h-auto overflow-visible drop-shadow-[0_28px_46px_rgba(6,8,28,0.34)]"
          role="img"
          aria-label="HR SupplyHub 3D Isometric Operations Hub"
        >
          <defs>
            <radialGradient id="hubAmbientGlow" cx="50%" cy="52%" r="48%">
              <stop offset="0%" stopColor={primaryColor} stopOpacity={darkBackdrop ? '0.26' : '0.16'} />
              <stop offset="55%" stopColor="#8B5CF6" stopOpacity={darkBackdrop ? '0.14' : '0.08'} />
              <stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </radialGradient>

            <filter id="nodeGlow" x="-25%" y="-25%" width="150%" height="150%">
              <feGaussianBlur stdDeviation="8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Soft Ground Halo */}
          <ellipse cx="385" cy="260" rx="330" ry="185" fill="url(#hubAmbientGlow)" />

          {/* Animated Dashed Network Bridges Linking the 4 Modules */}
          <g fill="none" strokeWidth="2.4" strokeLinecap="round">
            {/* 01 <-> 02 */}
            <path
              d="M 225 220 L 365 140"
              stroke={activeScope === 'office' || activeScope === 'overhead' ? '#F7C948' : '#7C86B8'}
              strokeOpacity={activeScope === 'office' || activeScope === 'overhead' ? 0.85 : 0.42}
              strokeDasharray="7 8"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to="-30"
                dur="1.8s"
                repeatCount="indefinite"
              />
            </path>
            {/* 02 <-> 03 */}
            <path
              d="M 415 140 L 555 220"
              stroke={activeScope === 'overhead' || activeScope === 'assets' ? '#2AD8A6' : '#7C86B8'}
              strokeOpacity={activeScope === 'overhead' || activeScope === 'assets' ? 0.85 : 0.42}
              strokeDasharray="7 8"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to="-30"
                dur="1.8s"
                repeatCount="indefinite"
              />
            </path>
            {/* 01 <-> 04 */}
            <path
              d="M 225 270 L 365 350"
              stroke={activeScope === 'office' || activeScope === 'pkk' ? primaryColor : '#7C86B8'}
              strokeOpacity={activeScope === 'office' || activeScope === 'pkk' ? 0.9 : 0.42}
              strokeDasharray="7 8"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to="-30"
                dur="1.5s"
                repeatCount="indefinite"
              />
            </path>
            {/* 03 <-> 04 */}
            <path
              d="M 555 270 L 415 350"
              stroke={activeScope === 'assets' || activeScope === 'pkk' ? '#9068FF' : '#7C86B8'}
              strokeOpacity={activeScope === 'assets' || activeScope === 'pkk' ? 0.9 : 0.42}
              strokeDasharray="7 8"
            >
              <animate
                attributeName="stroke-dashoffset"
                from="0"
                to="30"
                dur="1.5s"
                repeatCount="indefinite"
              />
            </path>
          </g>

          {/* ================= 02 OVERHEAD GOODS (TOP) ================= */}
          <motion.g
            onClick={() => onSelectScope('overhead')}
            animate={{
              y: activeScope === 'overhead' ? -10 : [0, -3, 0],
            }}
            transition={
              activeScope === 'overhead'
                ? { type: 'spring', stiffness: 260, damping: 20 }
                : { duration: 4.2, repeat: Infinity, ease: 'easeInOut' }
            }
            className="cursor-pointer"
            filter={activeScope === 'overhead' ? 'url(#nodeGlow)' : undefined}
          >
            {/* Ground Shadow */}
            <polygon points="390,224 505,158 390,92 275,158" fill="#06081A" opacity="0.28" />
            {/* Platform Extrusion */}
            <polygon points="275,144 390,210 390,226 275,160" fill="#0E9F7B" />
            <polygon points="505,144 390,210 390,226 505,160" fill="#0B7D61" />
            {/* Platform Top */}
            <polygon points="390,78 505,144 390,210 275,144" fill="#2AD8A6" />
            {/* Inner Inset Pad */}
            <polygon points="390,94 477,144 390,194 303,144" fill="#1AB88E" />

            {/* Left Kraft Box */}
            <g transform="translate(-32, 12)">
              <polygon points="390,104 426,125 390,146 354,125" fill="#FDE047" />
              <polygon points="354,125 390,146 390,186 354,165" fill="#F59E0B" />
              <polygon points="426,125 390,146 390,186 426,165" fill="#D97706" />
              <polygon points="370,115 410,137 404,140 364,118" fill="#FEF9C3" opacity="0.7" />
            </g>
            {/* Right Kraft Box */}
            <g transform="translate(32, 12)">
              <polygon points="390,104 426,125 390,146 354,125" fill="#FDE047" />
              <polygon points="354,125 390,146 390,186 354,165" fill="#F59E0B" />
              <polygon points="426,125 390,146 390,186 426,165" fill="#D97706" />
              <polygon points="370,115 410,137 404,140 364,118" fill="#FEF9C3" opacity="0.7" />
            </g>
            {/* Top Stacked Kraft Box */}
            <g transform="translate(0, -28)">
              <polygon points="390,100 426,121 390,142 354,121" fill="#FEF08A" />
              <polygon points="354,121 390,142 390,182 354,161" fill="#FBBF24" />
              <polygon points="426,121 390,142 390,182 426,161" fill="#D97706" />
              <polygon points="371,111 409,132 403,135 365,114" fill="#FFFFFF" opacity="0.75" />
            </g>
          </motion.g>

          {/* ================= 01 OFFICE SUPPLIES (LEFT) ================= */}
          <motion.g
            onClick={() => onSelectScope('office')}
            animate={{
              y: activeScope === 'office' ? -10 : [0, -3, 0],
            }}
            transition={
              activeScope === 'office'
                ? { type: 'spring', stiffness: 260, damping: 20 }
                : { duration: 4.8, delay: 0.4, repeat: Infinity, ease: 'easeInOut' }
            }
            className="cursor-pointer"
            filter={activeScope === 'office' ? 'url(#nodeGlow)' : undefined}
          >
            {/* Ground Shadow */}
            <polygon points="180,340 295,274 180,208 65,274" fill="#06081A" opacity="0.28" />
            {/* Platform Extrusion */}
            <polygon points="65,260 180,326 180,342 65,276" fill="#D99B16" />
            <polygon points="295,260 180,326 180,342 295,276" fill="#B57B0B" />
            {/* Platform Top */}
            <polygon points="180,194 295,260 180,326 65,260" fill="#F7C948" />
            {/* Inner Pad */}
            <polygon points="180,209 268,260 180,311 92,260" fill="#E5AE24" />

            {/* Stacked Binder / Stationery Folders */}
            {/* Red Folder Bottom */}
            <g transform="translate(-8, 12)">
              <polygon points="180,218 228,246 180,274 132,246" fill="#FB7185" />
              <polygon points="132,246 180,274 180,287 132,259" fill="#E11D48" />
              <polygon points="228,246 180,274 180,287 228,259" fill="#BE123C" />
            </g>
            {/* White Paper Ream */}
            <g transform="translate(-8, 3)">
              <polygon points="180,214 226,241 180,268 134,241" fill="#F8FAFC" />
              <polygon points="134,241 180,268 180,277 134,250" fill="#CBD5E1" />
              <polygon points="226,241 180,268 180,277 226,250" fill="#94A3B8" />
            </g>
            {/* Lavender Notebook Top */}
            <g transform="translate(-8, -7)">
              <polygon points="180,212 224,238 180,264 136,238" fill="#C4B5FD" />
              <polygon points="136,238 180,264 180,273 136,247" fill="#8B5CF6" />
              <polygon points="224,238 180,264 180,273 224,247" fill="#6D28D9" />
            </g>

            {/* Standing Ruler & Pen Holder Accents */}
            <polygon points="228,200 236,204 236,266 228,262" fill="#2AD8A6" />
            <polygon points="236,204 242,200 242,262 236,266" fill="#0F9F7A" />
            <polygon points="244,218 251,222 251,264 244,260" fill="#A855F7" />
            <polygon points="251,222 257,218 257,260 251,264" fill="#7E22CE" />
          </motion.g>

          {/* ================= 03 OVERHEAD INVENTORY (RIGHT) ================= */}
          <motion.g
            onClick={() => onSelectScope('assets')}
            animate={{
              y: activeScope === 'assets' ? -10 : [0, -3, 0],
            }}
            transition={
              activeScope === 'assets'
                ? { type: 'spring', stiffness: 260, damping: 20 }
                : { duration: 4.6, delay: 0.8, repeat: Infinity, ease: 'easeInOut' }
            }
            className="cursor-pointer"
            filter={activeScope === 'assets' ? 'url(#nodeGlow)' : undefined}
          >
            {/* Ground Shadow */}
            <polygon points="600,340 715,274 600,208 485,274" fill="#06081A" opacity="0.28" />
            {/* Platform Extrusion */}
            <polygon points="485,260 600,326 600,342 485,276" fill="#7348EE" />
            <polygon points="715,260 600,326 600,342 715,276" fill="#522CC4" />
            {/* Platform Top */}
            <polygon points="600,194 715,260 600,326 485,260" fill="#9068FF" />
            {/* Inner Pad */}
            <polygon points="600,209 688,260 600,311 512,260" fill="#7A52F5" />

            {/* White Industrial Rack */}
            {/* Back posts */}
            <polygon points="562,158 569,162 569,248 562,244" fill="#E2E8F0" />
            <polygon points="635,198 642,202 642,288 635,284" fill="#CBD5E1" />
            {/* Shelf 1 (Lower) */}
            <polygon points="604,225 646,249 600,275 558,251" fill="#F8FAFC" />
            <polygon points="558,251 600,275 600,281 558,257" fill="#CBD5E1" />
            {/* Colored Asset Bins Lower Shelf */}
            <polygon points="574,230 592,240 592,262 574,252" fill="#2AD8A6" />
            <polygon points="592,240 606,232 606,254 592,262" fill="#0F9F7A" />
            <polygon points="602,245 620,255 620,277 602,267" fill="#F43F5E" />
            <polygon points="620,255 634,247 634,269 620,277" fill="#BE123C" />

            {/* Shelf 2 (Middle) */}
            <polygon points="604,193 646,217 600,243 558,219" fill="#F8FAFC" />
            <polygon points="558,219 600,243 600,249 558,225" fill="#CBD5E1" />
            {/* Colored Asset Bins Top Shelf */}
            <polygon points="572,174 590,184 590,210 572,200" fill="#FBBF24" />
            <polygon points="590,184 603,176 603,202 590,210" fill="#D97706" />
            <polygon points="594,187 612,197 612,223 594,213" fill="#2AD8A6" />
            <polygon points="612,197 625,189 625,215 612,223" fill="#0F9F7A" />
            <polygon points="616,200 634,210 634,236 616,226" fill="#F43F5E" />
            <polygon points="634,210 647,202 647,228 634,236" fill="#BE123C" />

            {/* Front Posts */}
            <polygon points="556,162 563,166 563,258 556,254" fill="#FFFFFF" />
            <polygon points="642,206 649,210 649,302 642,298" fill="#E2E8F0" />
          </motion.g>

          {/* ================= 04 OPERASIONAL PKK (FRONT CENTER) ================= */}
          <motion.g
            onClick={() => onSelectScope('pkk')}
            animate={{
              y: activeScope === 'pkk' ? -10 : [0, -3, 0],
            }}
            transition={
              activeScope === 'pkk'
                ? { type: 'spring', stiffness: 260, damping: 20 }
                : { duration: 4.0, delay: 0.2, repeat: Infinity, ease: 'easeInOut' }
            }
            className="cursor-pointer"
            filter={activeScope === 'pkk' ? 'url(#nodeGlow)' : undefined}
          >
            {/* Ground Shadow */}
            <polygon points="390,468 518,394 390,320 262,394" fill="#06081A" opacity="0.34" />
            {/* Platform Extrusion (Adapts to active theme primaryColor) */}
            <polygon points="262,380 390,454 390,472 262,398" fill={primaryColor} />
            <polygon points="262,380 390,454 390,472 262,398" fill="#000000" opacity="0.2" />
            <polygon points="518,380 390,454 390,472 518,398" fill={primaryColor} />
            <polygon points="518,380 390,454 390,472 518,398" fill="#000000" opacity="0.38" />
            {/* Platform Top (Uses active theme primaryColor) */}
            <polygon points="390,306 518,380 390,454 262,380" fill={primaryColor} />
            {/* Inner Pad Rim */}
            <polygon points="390,322 490,380 390,438 290,380" fill="#FFFFFF" opacity="0.22" />
            <polygon points="390,328 482,380 390,432 298,380" fill={primaryColor} />

            {/* PKK Medical Clinic Pavilion */}
            {/* Left Wall */}
            <polygon points="325,314 390,352 390,414 325,376" fill="#E2E8F0" />
            {/* Right Wall */}
            <polygon points="455,314 390,352 390,414 455,376" fill="#CBD5E1" />
            {/* Clinic Door */}
            <polygon points="414,362 434,350 434,388 414,400" fill="#1E1B4B" />
            {/* Roof Base */}
            <polygon points="390,268 466,312 390,356 314,312" fill="#FB7185" />
            <polygon points="314,312 390,356 390,368 314,324" fill="#E11D48" />
            <polygon points="466,312 390,356 390,368 466,324" fill="#BE123C" />

            {/* 3D Isometric Medical Cross on Roof */}
            <g transform="translate(0, -4)">
              <polygon points="390,280 408,290 390,300 372,290" fill="#FFFFFF" />
              <polygon points="374,289 418,315 406,322 362,296" fill="#FFE4E6" />
              <polygon points="406,289 362,315 374,322 418,296" fill="#FFFFFF" />
            </g>
          </motion.g>
        </svg>

        {/* Interactive Node Callout Buttons Positioned Around the Isometric Platforms */}
        {renderCallout(
          s02,
          'hidden sm:inline-flex absolute top-[1%] left-[51%] -translate-x-1/2'
        )}
        {renderCallout(
          s01,
          'hidden sm:inline-flex absolute bottom-[22%] left-[4%]'
        )}
        {renderCallout(
          s03,
          'hidden sm:inline-flex absolute bottom-[22%] right-[1%]'
        )}
        {renderCallout(
          s04,
          'hidden sm:inline-flex absolute bottom-[4%] left-[56%] -translate-x-1/2'
        )}
      </motion.div>
    </div>
  );
};
