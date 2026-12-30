import { motion, useMotionTemplate, useMotionValue, useSpring } from 'framer-motion';
import { useCallback, useEffect, useRef, type CSSProperties } from 'react';
import { useHeroPointerFrames } from '../../hooks/useHeroPointerFrames';

interface ShieldEmblem3DProps {
  isMobile: boolean;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
}

const EMBLEM_SRC = '/shield-emblem.png';

/**
 * Interactive 3D Shield Stage rendering the exact transparent `/shield-emblem.png`:
 * - Perspective 1100px + preserve-3d container with damped spring tilt (±14deg).
 * - Layer 1 (translateZ -35px): Pulsing volumetric radial crimson aura.
 * - Layer 2 (translateZ 0px): Exact alpha PNG with silhouette-hugging obsidian + crimson drop-shadows.
 * - Layer 3 (translateZ +20px): Shield-masked diagonal metallic specular glint tracking cursor.
 */
export function ShieldEmblem3D({ isMobile, pointerRef, reducedMotion }: ShieldEmblem3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rawRotX = useMotionValue(0);
  const rawRotY = useMotionValue(0);
  const rawGlintX = useMotionValue(35);
  const rawGlintY = useMotionValue(28);
  const rawGlintOpacity = useMotionValue(0.18);

  const springConfig = { stiffness: 150, damping: 20, mass: 0.6 };
  const rotateX = useSpring(rawRotX, springConfig);
  const rotateY = useSpring(rawRotY, springConfig);
  const glintX = useSpring(rawGlintX, { stiffness: 120, damping: 22 });
  const glintY = useSpring(rawGlintY, { stiffness: 120, damping: 22 });
  const glintOpacity = useSpring(rawGlintOpacity, { stiffness: 110, damping: 24 });

  // Sync smoothly from shared pointerRef so mouse (desktop) and touch-drag (mobile) drive the 3D tilt.
  useEffect(() => {
    if (reducedMotion) {
      rawRotX.set(0);
      rawRotY.set(0);
      rawGlintOpacity.set(0);
    }
  }, [reducedMotion, rawRotX, rawRotY, rawGlintOpacity]);
  const tick = useCallback(() => {
      const px = pointerRef.current.x;
      const py = pointerRef.current.y;
      const maxTilt = isMobile ? 12 : 14;

      rawRotY.set(px * maxTilt);
      rawRotX.set(py * maxTilt);
      // Diagonal metallic sheen glides across the shield bevels following pointer.
      rawGlintX.set(50 + px * 42);
      rawGlintY.set(50 - py * 38);
      const mag = Math.min(1, Math.hypot(px, py));
      rawGlintOpacity.set(0.18 + mag * 0.1);

      return false;
  }, [isMobile, pointerRef, rawRotX, rawRotY, rawGlintX, rawGlintY, rawGlintOpacity]);
  useHeroPointerFrames(containerRef, !reducedMotion, tick);

  const sheenBackground = useMotionTemplate`radial-gradient(circle at ${glintX}% ${glintY}%, rgba(255, 255, 255, 0.92) 0%, rgba(254, 202, 202, 0.36) 24%, rgba(239, 68, 68, 0.12) 44%, rgba(0, 0, 0, 0) 68%)`;

  const maskStyle = {
    WebkitMaskImage: `url('${EMBLEM_SRC}')`,
    maskImage: `url('${EMBLEM_SRC}')`,
    WebkitMaskSize: 'contain',
    maskSize: 'contain',
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
    maskPosition: 'center',
  } satisfies Pick<
    CSSProperties,
    | 'WebkitMaskImage'
    | 'maskImage'
    | 'WebkitMaskSize'
    | 'maskSize'
    | 'WebkitMaskRepeat'
    | 'maskRepeat'
    | 'WebkitMaskPosition'
    | 'maskPosition'
  >;

  return (
    <div
      ref={containerRef}
      className="relative flex select-none items-center justify-center"
      style={{ perspective: '1100px' }}
    >
      {/* Gentle idle levitation wrapper */}
      <motion.div
        animate={reducedMotion ? undefined : { y: [0, -10, 0] }}
        transition={
          reducedMotion
            ? undefined
            : { duration: 4.8, repeat: Infinity, ease: 'easeInOut' }
        }
        className="relative flex items-center justify-center"
        style={{ transformStyle: 'preserve-3d' }}
      >
        {/* Cursor-tracked damped spring 3D tilt container */}
        <motion.div
          className="relative h-[226px] w-[226px] sm:h-[310px] sm:w-[310px] lg:h-[356px] lg:w-[356px]"
          style={{
            transformStyle: 'preserve-3d',
            rotateX,
            rotateY,
            willChange: 'transform',
          }}
        >
          {/* Layer 1 (-35px): Soft volumetric radial crimson aura pulsing subtly behind the shield */}
          <motion.div
            aria-hidden="true"
            animate={
              reducedMotion
                ? undefined
                : { opacity: [0.78, 1, 0.78], scale: [0.96, 1.05, 0.96] }
            }
            transition={
              reducedMotion
                ? undefined
                : { duration: 4.2, repeat: Infinity, ease: 'easeInOut' }
            }
            className="pointer-events-none absolute -inset-[18%] rounded-full"
            style={{
              transform: 'translateZ(-35px)',
              background:
                'radial-gradient(circle, rgba(239, 68, 68, 0.34) 0%, rgba(185, 28, 28, 0.16) 42%, rgba(6, 8, 13, 0) 72%)',
              filter: 'blur(26px)',
            }}
          />

          {/* Layer 2 (0px): Exact transparent shield emblem PNG with silhouette-hugging shadows */}
          <img
            src={EMBLEM_SRC}
            alt="SHIELD metallic emblem with glowing crimson hexagonal S core"
            width={976}
            height={976}
            loading="eager"
            decoding="async"
            fetchPriority="high"
            draggable={false}
            className="pointer-events-none relative h-full w-full select-none object-contain"
            style={{
              transform: 'translateZ(0px)',
              filter:
                'drop-shadow(0 20px 36px rgba(0, 0, 0, 0.88)) drop-shadow(0 0 28px rgba(239, 68, 68, 0.28))',
            }}
          />

          {/* Layer 3 (+20px): Shield-masked diagonal metallic specular glint */}
          {!reducedMotion && (
            <motion.div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                ...maskStyle,
                transform: 'translateZ(20px)',
                background: sheenBackground,
                mixBlendMode: 'screen',
                opacity: glintOpacity,
              }}
            />
          )}

          {/* Subtle constant top-left diagonal bevel highlight masked tightly to shield */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              ...maskStyle,
              transform: 'translateZ(18px)',
              background:
                'linear-gradient(128deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.02) 28%, rgba(0,0,0,0) 52%, rgba(239,68,68,0.14) 84%, rgba(255,255,255,0) 100%)',
              mixBlendMode: 'screen',
              opacity: 0.24,
            }}
          />
        </motion.div>
      </motion.div>
    </div>
  );
}
