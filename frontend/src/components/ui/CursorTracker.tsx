import { useEffect, useRef, useState } from 'react';

const MAGNETIC_SELECTOR = '[data-magnetic], a, button';
const TRAIL_LIFETIME_MS = 240;
const MAX_TRAIL_POINTS = 28;

interface TrailPoint {
  x: number;
  y: number;
  t: number;
}

/**
 * Desktop fine-pointer magnetic cursor + crimson gradient ribbon trail + subtle ambient halo:
 * - Strictly disabled on touch/mobile viewports or when prefers-reduced-motion is active.
 * - Zero React re-renders during mouse movement; auto-pauses rAF when trail fades and cursor is idle (0% idle CPU/GPU).
 */
export function CursorTracker() {
  const [enabled, setEnabled] = useState(false);
  const dotRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const haloRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const pointerQuery = window.matchMedia('(hover: hover) and (pointer: fine)');
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

    const sync = () => {
      const next = pointerQuery.matches && !motionQuery.matches;
      setEnabled(next);
      if (next) {
        document.documentElement.setAttribute('data-custom-cursor', 'active');
      } else {
        document.documentElement.removeAttribute('data-custom-cursor');
      }
    };

    sync();
    pointerQuery.addEventListener('change', sync);
    motionQuery.addEventListener('change', sync);

    return () => {
      pointerQuery.removeEventListener('change', sync);
      motionQuery.removeEventListener('change', sync);
      document.documentElement.removeAttribute('data-custom-cursor');
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d') ?? null;

    let dpr = 1;
    const resizeCanvas = () => {
      if (!canvas || !ctx) return;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resizeCanvas();

    let pointerX = -200;
    let pointerY = -200;
    let ringX = -200;
    let ringY = -200;
    let haloX = -200;
    let haloY = -200;
    let visible = false;
    let snapping = false;
    let targetX = -200;
    let targetY = -200;
    let rafId = 0;

    const trail: TrailPoint[] = [];

    const startLoop = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const drawTrail = (now: number) => {
      if (!canvas || !ctx) return;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      while (trail.length > 0 && now - trail[0].t > TRAIL_LIFETIME_MS) {
        trail.shift();
      }
      if (trail.length < 2) return;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Draw tapered velocity-reactive glowing crimson ribbon segments.
      for (let i = 1; i < trail.length; i += 1) {
        const p0 = trail[i - 1];
        const p1 = trail[i];
        const ageRatio = Math.max(0, 1 - (now - p1.t) / TRAIL_LIFETIME_MS);
        const progress = i / (trail.length - 1);
        const alpha = ageRatio * ageRatio * progress;
        if (alpha <= 0.01) continue;

        const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const width = Math.min(7.5, Math.max(1.2, (1.8 + dist * 0.14) * progress * ageRatio));

        // Soft outer crimson bloom pass
        const outerGrad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
        outerGrad.addColorStop(0, `rgba(153, 27, 27, ${alpha * 0.06})`);
        outerGrad.addColorStop(0.6, `rgba(239, 68, 68, ${alpha * 0.28})`);
        outerGrad.addColorStop(1, `rgba(255, 77, 94, ${alpha * 0.42})`);

        ctx.strokeStyle = outerGrad;
        ctx.lineWidth = width * 2.2;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();

        // Crisp inner bright crimson core ribbon
        const innerGrad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
        innerGrad.addColorStop(0, `rgba(239, 68, 68, ${alpha * 0.18})`);
        innerGrad.addColorStop(1, `rgba(255, 165, 175, ${alpha * 0.72})`);

        ctx.strokeStyle = innerGrad;
        ctx.lineWidth = Math.max(0.8, width * 0.65);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    };

    const tick = () => {
      const now = performance.now();
      let keepAlive = false;

      if (visible) {
        const ringEl = ringRef.current;
        if (ringEl) {
          const dx = targetX - ringX;
          const dy = targetY - ringY;
          ringX += dx * 0.18;
          ringY += dy * 0.18;
          if (Math.hypot(dx, dy) > 0.35) keepAlive = true;

          const scale = snapping ? 1.28 : 1;
          ringEl.style.transform = `translate3d(${ringX - 14}px, ${ringY - 14}px, 0) scale(${scale})`;
          ringEl.style.borderColor = snapping
            ? 'rgba(239, 68, 68, 0.92)'
            : 'rgba(239, 68, 68, 0.48)';
        }

        const haloEl = haloRef.current;
        if (haloEl) {
          const hdx = pointerX - haloX;
          const hdy = pointerY - haloY;
          haloX += hdx * 0.12;
          haloY += hdy * 0.12;
          if (Math.hypot(hdx, hdy) > 0.6) keepAlive = true;
          haloEl.style.transform = `translate3d(${haloX - 120}px, ${haloY - 120}px, 0)`;
        }
      }

      drawTrail(now);
      if (trail.length >= 2) {
        keepAlive = true;
      }

      if (keepAlive) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const handleMove = (event: MouseEvent) => {
      const firstShow = !visible;
      visible = true;
      targetX = event.clientX;
      targetY = event.clientY;
      snapping = false;

      const el = (event.target as HTMLElement | null)?.closest<HTMLElement>(MAGNETIC_SELECTOR);
      if (el && el.hasAttribute('data-magnetic')) {
        const rect = el.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        targetX = event.clientX + (centerX - event.clientX) * 0.24;
        targetY = event.clientY + (centerY - event.clientY) * 0.24;
        snapping = true;
      }

      pointerX = event.clientX;
      pointerY = event.clientY;

      if (firstShow) {
        ringX = targetX;
        ringY = targetY;
        haloX = pointerX;
        haloY = pointerY;
      }

      const now = performance.now();
      const prev = trail[trail.length - 1];
      if (!prev || Math.hypot(pointerX - prev.x, pointerY - prev.y) >= 2) {
        trail.push({ x: pointerX, y: pointerY, t: now });
        if (trail.length > MAX_TRAIL_POINTS) {
          trail.shift();
        }
      }

      if (dotRef.current) {
        dotRef.current.style.opacity = '1';
        dotRef.current.style.transform = `translate3d(${pointerX - 3}px, ${pointerY - 3}px, 0)`;
      }
      if (ringRef.current) {
        ringRef.current.style.opacity = '1';
      }
      if (haloRef.current) {
        haloRef.current.style.opacity = '1';
      }

      startLoop();
    };

    const handleLeave = () => {
      visible = false;
      if (dotRef.current) dotRef.current.style.opacity = '0';
      if (ringRef.current) ringRef.current.style.opacity = '0';
      if (haloRef.current) haloRef.current.style.opacity = '0';
      startLoop();
    };

    window.addEventListener('mousemove', handleMove, { passive: true });
    window.addEventListener('resize', resizeCanvas, { passive: true });
    document.addEventListener('mouseleave', handleLeave);

    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('resize', resizeCanvas);
      document.removeEventListener('mouseleave', handleLeave);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      {/* Subtle GPU-translated ambient crimson spotlight halo */}
      <div
        ref={haloRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-30 h-[240px] w-[240px] rounded-full opacity-0 transition-opacity duration-300"
        style={{
          background:
            'radial-gradient(circle, rgba(239, 68, 68, 0.14) 0%, rgba(185, 28, 28, 0.06) 42%, rgba(6, 8, 13, 0) 72%)',
          willChange: 'transform',
        }}
      />

      {/* Lightweight fixed full-screen ribbon trail canvas (pauses rAF at 0% idle) */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40"
      />

      {/* Crisp 6px core dot + lagging 28px magnetic targeting ring */}
      <div
        ref={dotRef}
        data-cursor-role="dot"
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[9999] h-[6px] w-[6px] rounded-full bg-white opacity-0 shadow-[0_0_10px_rgba(239,68,68,0.95)] transition-opacity duration-150"
      />
      <div
        ref={ringRef}
        data-cursor-role="ring"
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[9998] h-[28px] w-[28px] rounded-full border border-crimson/50 opacity-0 transition-[opacity,border-color] duration-150"
      />
    </>
  );
}
