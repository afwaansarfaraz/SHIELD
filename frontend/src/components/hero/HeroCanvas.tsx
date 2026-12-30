import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

import { WebMesh3D, type ScrollCanvasState } from './WebMesh3D';

interface HeroCanvasProps {
  isMobile: boolean;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  scrollStateRef: React.MutableRefObject<ScrollCanvasState>;
  reducedMotion: boolean;
}

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createEmberTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 225, 225, 1)');
  grad.addColorStop(0.28, 'rgba(239, 68, 68, 0.92)');
  grad.addColorStop(0.65, 'rgba(185, 28, 28, 0.25)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const EMBER_COUNT = 32;

/**
 * Tilted 3D dark-crimson orbital rings + 32 slow-drifting #EF4444 embers framing the Hero shield.
 * Smoothly fades to opacity=0 and toggles visible=false once scrolled past #overview to save GPU.
 */
function OrbitRingsAndEmbers3D({
  isMobile,
  pointerRef,
  scrollStateRef,
  reducedMotion,
}: HeroCanvasProps) {
  const groupRef = useRef<THREE.Group>(null);
  const ringARef = useRef<THREE.Mesh>(null);
  const ringBRef = useRef<THREE.Mesh>(null);
  const ringAMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringBMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const embersRef = useRef<THREE.Points>(null);
  const emberMatRef = useRef<THREE.PointsMaterial>(null);

  const emberTexture = useMemo(() => createEmberTexture(), []);

  const { ringAGeo, ringBGeo, emberGeo, emberSeeds } = useMemo(() => {
    const rOuter = isMobile ? 1.18 : 1.76;
    const rInner = isMobile ? 1.02 : 1.54;
    const aGeo = new THREE.TorusGeometry(rOuter, 0.0085, 12, 128);
    const bGeo = new THREE.TorusGeometry(rInner, 0.006, 12, 128);

    const rand = mulberry32(8844);
    const pos = new Float32Array(EMBER_COUNT * 3);
    const seeds: Array<{ baseX: number; baseY: number; baseZ: number; speed: number; phase: number; drift: number }> = [];
    for (let i = 0; i < EMBER_COUNT; i += 1) {
      const angle = rand() * Math.PI * 2;
      const dist = (isMobile ? 0.72 : 1.15) + rand() * (isMobile ? 0.88 : 1.35);
      const bx = Math.cos(angle) * dist * 1.12;
      const by = Math.sin(angle) * dist * 0.88;
      const bz = -0.5 + rand() * 0.95;
      pos[i * 3] = bx;
      pos[i * 3 + 1] = by;
      pos[i * 3 + 2] = bz;
      seeds.push({
        baseX: bx,
        baseY: by,
        baseZ: bz,
        speed: 0.22 + rand() * 0.42,
        phase: rand() * Math.PI * 2,
        drift: 0.12 + rand() * 0.22,
      });
    }
    const eGeo = new THREE.BufferGeometry();
    eGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));

    return { ringAGeo: aGeo, ringBGeo: bGeo, emberGeo: eGeo, emberSeeds: seeds };
  }, [isMobile]);

  useEffect(() => {
    return () => {
      emberTexture.dispose();
      ringAGeo.dispose();
      ringBGeo.dispose();
      emberGeo.dispose();
    };
  }, [emberTexture, ringAGeo, ringBGeo, emberGeo]);

  const centerY = isMobile ? 1.34 : 0.62;

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const fade = scrollStateRef.current.heroFade;
    const visibility = Math.max(0, 1 - fade * 1.15);

    if (!groupRef.current) return;
    if (visibility <= 0.01) {
      groupRef.current.visible = false;
      return;
    }
    groupRef.current.visible = true;
    if (reducedMotion) {
      groupRef.current.position.y = centerY + fade * 0.9;
      return;
    }

    if (ringAMatRef.current) ringAMatRef.current.opacity = 0.34 * visibility;
    if (ringBMatRef.current) ringBMatRef.current.opacity = 0.28 * visibility;
    if (emberMatRef.current) emberMatRef.current.opacity = 0.88 * visibility;

    const t = reducedMotion ? 0 : state.clock.getElapsedTime();
    const tx = reducedMotion || isMobile ? 0 : pointerRef.current.x * 0.22;
    const ty = reducedMotion || isMobile ? 0 : pointerRef.current.y * 0.18;
    groupRef.current.rotation.y = THREE.MathUtils.lerp(groupRef.current.rotation.y, tx, dt * 3.5);
    groupRef.current.rotation.x = THREE.MathUtils.lerp(groupRef.current.rotation.x, -ty, dt * 3.5);
    groupRef.current.position.y = centerY + fade * 0.9;

    if (ringARef.current && !reducedMotion) ringARef.current.rotation.z = t * 0.14;
    if (ringBRef.current && !reducedMotion) ringBRef.current.rotation.z = -t * 0.1;

    if (embersRef.current && !reducedMotion) {
      const attr = emberGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < EMBER_COUNT; i += 1) {
        const s = emberSeeds[i];
        arr[i * 3] = s.baseX + Math.sin(t * s.speed + s.phase) * s.drift;
        arr[i * 3 + 1] = s.baseY + Math.cos(t * s.speed * 0.82 + s.phase) * s.drift * 1.15;
        arr[i * 3 + 2] = s.baseZ + Math.sin(t * s.speed * 0.52 + s.phase) * 0.1;
      }
      attr.needsUpdate = true;
    }
  });

  return (
    <group ref={groupRef} position={[0, centerY, -0.3]}>
      <group rotation={[1.22, 0.34, 0.2]}>
        <mesh ref={ringARef} geometry={ringAGeo}>
          <meshBasicMaterial
            ref={ringAMatRef}
            color="#EF4444"
            transparent
            opacity={0.34}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
      </group>

      <group rotation={[1.14, -0.44, -0.32]}>
        <mesh ref={ringBRef} geometry={ringBGeo}>
          <meshBasicMaterial
            ref={ringBMatRef}
            color="#9F1239"
            transparent
            opacity={0.28}
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </mesh>
      </group>

      <points ref={embersRef} geometry={emberGeo}>
        <pointsMaterial
          ref={emberMatRef}
          map={emberTexture}
          size={isMobile ? 0.08 : 0.09}
          transparent
          opacity={0.88}
          sizeAttenuation
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
}

function CameraParallaxRig({ pointerRef, scrollStateRef, isMobile, reducedMotion }: HeroCanvasProps) {
  useFrame((state, delta) => {
    if (reducedMotion) {
      state.camera.lookAt(0, 0.12, 0);
      return;
    }
    const dt = Math.min(delta, 0.05);
    const s = scrollStateRef.current;
    const baseZ = isMobile ? 6.9 : 6.0;

    const px = isMobile || reducedMotion ? 0 : pointerRef.current.x * 0.48;
    const py = isMobile || reducedMotion ? 0 : pointerRef.current.y * 0.3;

    // Smooth camera drift along Y/Z as user scrolls down + gentle pulse glide on section transition.
    const scrollYOffset = reducedMotion ? 0 : -s.progress * 0.55;
    const pulseZ = reducedMotion ? 0 : -s.pulse * 0.36;
    const scrollZ = reducedMotion ? 0 : s.progress * 0.42;

    state.camera.position.x = THREE.MathUtils.lerp(state.camera.position.x, px, dt * 3.0);
    state.camera.position.y = THREE.MathUtils.lerp(state.camera.position.y, 0.12 + py + scrollYOffset, dt * 3.0);
    state.camera.position.z = THREE.MathUtils.lerp(state.camera.position.z, baseZ + scrollZ + pulseZ, dt * 2.8);
    state.camera.lookAt(0, 0.12 + scrollYOffset * 0.65, 0);
  });
  return null;
}

function StaticFrameInvalidator({ enabled }: { enabled: boolean }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    if (!enabled) return;
    const requestFrame = () => invalidate();
    invalidate();
    window.addEventListener('scroll', requestFrame, { passive: true });
    window.addEventListener('resize', requestFrame);
    return () => {
      window.removeEventListener('scroll', requestFrame);
      window.removeEventListener('resize', requestFrame);
    };
  }, [enabled, invalidate]);
  return null;
}

/**
 * Single persistent full-page WebGL Canvas mounted once at the root of App.tsx (`fixed inset-0 z-0`).
 * Never unmounts across section navigation — eliminates WebGLRenderer Context Lost warnings.
 */
export default function HeroCanvas({ isMobile, pointerRef, scrollStateRef, reducedMotion }: HeroCanvasProps) {
  const [tabVisible, setTabVisible] = useState(true);

  useEffect(() => {
    const onVisibility = () => {
      setTabVisible(document.visibilityState === 'visible');
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  return (
    <Canvas
      dpr={[1, 1.5]}
      frameloop={tabVisible && !reducedMotion ? 'always' : 'demand'}
      camera={{ position: [0, 0.12, isMobile ? 6.9 : 6.0], fov: isMobile ? 46 : 44 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      className="h-full w-full"
    >
      <StaticFrameInvalidator enabled={reducedMotion && tabVisible} />
      <CameraParallaxRig
        pointerRef={pointerRef}
        scrollStateRef={scrollStateRef}
        isMobile={isMobile}
        reducedMotion={reducedMotion}
      />
      <WebMesh3D
        isMobile={isMobile}
        pointerRef={pointerRef}
        scrollStateRef={scrollStateRef}
        reducedMotion={reducedMotion}
      />
      <OrbitRingsAndEmbers3D
        isMobile={isMobile}
        pointerRef={pointerRef}
        scrollStateRef={scrollStateRef}
        reducedMotion={reducedMotion}
      />
    </Canvas>
  );
}
