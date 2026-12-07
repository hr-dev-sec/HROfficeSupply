import React, { useEffect, useRef } from 'react';
import { motion, useMotionTemplate, useMotionValue, useSpring } from 'framer-motion';

interface InteractiveIsoBackgroundProps {
  primaryColor: string;
  accentColor: string;
  darkBackdrop: boolean;
  mouseNormX: number;
  mouseNormY: number;
  contained?: boolean;
  subtle?: boolean;
}

interface FloatingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  colorIndex: 0 | 1 | 2;
  shape: 'diamond' | 'dot';
}

export const InteractiveIsoBackground: React.FC<InteractiveIsoBackgroundProps> = ({
  primaryColor,
  accentColor,
  darkBackdrop,
  mouseNormX,
  mouseNormY,
  contained = false,
  subtle = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerRef = useRef({ x: -9999, y: -9999, active: false });

  const mx = useMotionValue(0.62);
  const my = useMotionValue(0.42);
  const smoothX = useSpring(mx, { stiffness: 45, damping: 22 });
  const smoothY = useSpring(my, { stiffness: 45, damping: 22 });

  useEffect(() => {
    mx.set(mouseNormX);
    my.set(mouseNormY);
  }, [mouseNormX, mouseNormY, mx, my]);

  const spotlightBg = useMotionTemplate`radial-gradient(640px circle at calc(${smoothX} * 100%) calc(${smoothY} * 100%), ${
    darkBackdrop
      ? subtle
        ? 'rgba(255, 255, 255, 0.05), rgba(var(--brand-primary-rgb), 0.09) 36%, transparent 72%'
        : 'rgba(255, 255, 255, 0.08), rgba(var(--brand-primary-rgb), 0.14) 36%, transparent 72%'
      : subtle
      ? 'rgba(var(--brand-accent-rgb), 0.09), rgba(var(--brand-primary-rgb), 0.04) 38%, transparent 72%'
      : 'rgba(var(--brand-accent-rgb), 0.14), rgba(var(--brand-primary-rgb), 0.06) 38%, transparent 72%'
  })`;

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let width = 0;
    let height = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const particles: FloatingParticle[] = [];
    const PARTICLE_COUNT = subtle ? 22 : contained ? 28 : 38;

    const initParticles = (w: number, h: number) => {
      particles.length = 0;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: (Math.random() - 0.5) * 0.36,
          vy: -0.14 - Math.random() * 0.24,
          size: (subtle ? 1.8 : 2.2) + Math.random() * (subtle ? 2.4 : 3.4),
          alpha: (subtle ? 0.14 : 0.22) + Math.random() * (subtle ? 0.28 : 0.45),
          phase: Math.random() * Math.PI * 2,
          colorIndex: (i % 3) as 0 | 1 | 2,
          shape: i % 3 === 0 ? 'diamond' : 'dot',
        });
      }
    };

    const resize = () => {
      if (contained) {
        const rect = container.getBoundingClientRect();
        width = Math.max(rect.width, 1);
        height = Math.max(rect.height, 1);
      } else {
        width = window.innerWidth;
        height = window.innerHeight;
      }
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (particles.length === 0) initParticles(width, height);
    };

    resize();
    window.addEventListener('resize', resize);
    const resizeObserver =
      contained && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => resize())
        : null;
    if (resizeObserver) resizeObserver.observe(container);

    const handleMove = (e: PointerEvent) => {
      if (contained) {
        const rect = container.getBoundingClientRect();
        const lx = e.clientX - rect.left;
        const ly = e.clientY - rect.top;
        if (lx >= -60 && lx <= rect.width + 60 && ly >= -60 && ly <= rect.height + 60) {
          pointerRef.current = { x: lx, y: ly, active: true };
        } else {
          pointerRef.current.active = false;
        }
      } else {
        pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
      }
    };
    const handleLeave = () => {
      pointerRef.current.active = false;
    };
    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerleave', handleLeave);

    const palette = darkBackdrop
      ? [accentColor, primaryColor, '#2AD8A6']
      : [primaryColor, accentColor, '#64748B'];

    let tick = 0;
    const render = () => {
      tick += 0.015;
      ctx.clearRect(0, 0, width, height);

      const ptr = pointerRef.current;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!prefersReducedMotion) {
          p.x += p.vx + Math.sin(tick + p.phase) * 0.12;
          p.y += p.vy;

          if (ptr.active) {
            const dx = p.x - ptr.x;
            const dy = p.y - ptr.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < 22000 && distSq > 4) {
              const dist = Math.sqrt(distSq);
              const force = (1 - dist / 148) * 0.9;
              p.x += (dx / dist) * force;
              p.y += (dy / dist) * force;
            }
          }

          if (p.y < -24) p.y = height + 24;
          if (p.x < -24) p.x = width + 24;
          if (p.x > width + 24) p.x = -24;
        }

        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const lx = p.x - q.x;
          const ly = p.y - q.y;
          const lDistSq = lx * lx + ly * ly;
          if (lDistSq < 19600) {
            const strength =
              (1 - Math.sqrt(lDistSq) / 140) *
              (subtle ? (darkBackdrop ? 0.09 : 0.055) : darkBackdrop ? 0.14 : 0.09);
            ctx.strokeStyle = darkBackdrop
              ? `rgba(255, 255, 255, ${strength.toFixed(3)})`
              : `rgba(17, 19, 23, ${strength.toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
          }
        }

        if (ptr.active) {
          const pdx = p.x - ptr.x;
          const pdy = p.y - ptr.y;
          const pDist = Math.sqrt(pdx * pdx + pdy * pdy);
          if (pDist < 175) {
            const lineAlpha = (1 - pDist / 175) * (subtle ? 0.14 : darkBackdrop ? 0.28 : 0.16);
            ctx.strokeStyle = darkBackdrop
              ? `rgba(247, 201, 72, ${lineAlpha.toFixed(3)})`
              : `rgba(var(--brand-primary-rgb), ${lineAlpha.toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(ptr.x, ptr.y);
            ctx.stroke();
          }
        }

        const color = palette[p.colorIndex];
        ctx.save();
        ctx.globalAlpha = p.alpha * (0.78 + 0.22 * Math.sin(tick * 1.4 + p.phase));
        ctx.fillStyle = color;

        if (p.shape === 'diamond') {
          ctx.translate(p.x, p.y);
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-p.size * 0.65, -p.size * 0.65, p.size * 1.3, p.size * 1.3);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerleave', handleLeave);
    };
  }, [accentColor, contained, darkBackdrop, primaryColor, subtle]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={`pointer-events-none ${contained ? 'absolute' : 'fixed'} inset-0 z-0 overflow-hidden`}
    >
      {/* Subtle Isometric Architectural Grid Layer */}
      <motion.div
        animate={{ backgroundPosition: ['0px 0px', '64px 32px'] }}
        transition={{ duration: 28, repeat: Infinity, ease: 'linear' }}
        className={`absolute inset-0 ${
          subtle
            ? darkBackdrop
              ? 'opacity-[0.1]'
              : 'opacity-[0.22]'
            : darkBackdrop
            ? 'opacity-[0.16]'
            : 'opacity-[0.35]'
        }`}
        style={{
          backgroundImage: darkBackdrop
            ? 'linear-gradient(to right, rgba(255, 255, 255, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.08) 1px, transparent 1px)'
            : 'linear-gradient(to right, rgba(17, 19, 23, 0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(17, 19, 23, 0.06) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          maskImage: 'radial-gradient(ellipse 90% 80% at 55% 45%, black 30%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 90% 80% at 55% 45%, black 30%, transparent 100%)',
        }}
      />

      {/* Ambient Drifting Volumetric Glows */}
      <motion.div
        animate={{ x: [0, 38, -16, 0], y: [0, -26, 18, 0], scale: [1, 1.08, 0.96, 1] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
        className={`absolute -top-36 right-[4%] w-[520px] h-[520px] rounded-full blur-[130px] ${
          subtle ? 'opacity-[0.08]' : darkBackdrop ? 'opacity-[0.22]' : 'opacity-[0.14]'
        }`}
        style={{ backgroundColor: primaryColor }}
      />
      <motion.div
        animate={{ x: [0, -32, 22, 0], y: [0, 28, -18, 0], scale: [1, 0.94, 1.07, 1] }}
        transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }}
        className={`absolute -bottom-44 -left-20 w-[560px] h-[560px] rounded-full blur-[140px] ${
          subtle ? 'opacity-[0.08]' : darkBackdrop ? 'opacity-[0.18]' : 'opacity-[0.14]'
        }`}
        style={{ backgroundColor: accentColor }}
      />
      {!subtle && (
        <motion.div
          animate={{ x: [0, 24, -24, 0], y: [0, 16, -22, 0] }}
          transition={{ duration: 24, repeat: Infinity, ease: 'easeInOut' }}
          className={`hidden md:block absolute top-[28%] left-[38%] w-[360px] h-[360px] rounded-full blur-[130px] ${
            darkBackdrop ? 'opacity-[0.13]' : 'opacity-[0.08]'
          }`}
          style={{ backgroundColor: '#2AD8A6' }}
        />
      )}

      {/* Interactive Pointer Spotlight */}
      <motion.div className="absolute inset-0" style={{ background: spotlightBg }} />

      {/* 60fps Drifting Isometric Particle & Constellation Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
    </div>
  );
};
