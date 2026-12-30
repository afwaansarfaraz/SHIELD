import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

export interface ScrollCanvasState {
  scrollY: number;
  /** Normalized page scroll progress in [0, 1]. */
  progress: number;
  /** Approximate hero scroll fade in [0 (at top), 1 (scrolled past hero)]. */
  heroFade: number;
  activeIdx: number;
  /** Section-entry crimson wave impulse in [0, 1], decayed inside useFrame. */
  pulse: number;
}

interface WebMesh3DProps {
  isMobile: boolean;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  scrollStateRef: React.MutableRefObject<ScrollCanvasState>;
  reducedMotion: boolean;
}

interface NodeDatum {
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
  plane: 0 | 1 | 2;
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

function createDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 210, 215, 0.9)');
  grad.addColorStop(0.6, 'rgba(239, 68, 68, 0.3)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const PLANE_Z = [-3.4, -1.65, 0.15] as const;

/**
 * Persistent full-page balanced 3D spider-web constellation mesh:
 * - ~90 nodes on desktop / ~45 on mobile stratified evenly across left/right outer thirds.
 * - Scroll-aware opacity (~100% vibrancy on Overview, ~45–55% behind lower console sections).
 * - Smooth damped crimson filament pulse on section transitions (zero React re-renders).
 */
export function WebMesh3D({ isMobile, pointerRef, scrollStateRef, reducedMotion }: WebMesh3DProps) {
  const { viewport } = useThree();
  const groupRef = useRef<THREE.Group>(null);
  const ambientMatRef = useRef<THREE.LineBasicMaterial>(null);
  const glowMatRef = useRef<THREE.LineBasicMaterial>(null);
  const nodeMatRef = useRef<THREE.PointsMaterial>(null);

  const nodeCount = isMobile ? 44 : 90;
  const maxDistance = isMobile ? 2.15 : 1.98;

  const dotTexture = useMemo(() => createDotTexture(), []);

  const { nodes, edges, ambientPositions, ambientColors, glowPositions, glowColors, nodePositions, nodeColors } =
    useMemo(() => {
      const rand = mulberry32(20261228);
      const created: NodeDatum[] = [];

      const half = Math.floor(nodeCount / 2);
      for (let i = 0; i < nodeCount; i += 1) {
        const isRight = i >= half;
        const localIdx = isRight ? i - half : i;
        const plane = (localIdx % 3) as 0 | 1 | 2;
        const depthScale = plane === 0 ? 1.24 : plane === 1 ? 1.04 : 0.92;
        const side = isRight ? 1 : -1;

        let x: number;
        let y: number;
        if (isMobile) {
          x = side * (1.45 + rand() * 2.55) * depthScale;
          y = (rand() * 2 - 1) * 4.8 * depthScale;
        } else {
          const band = localIdx % 5;
          if (band === 4) {
            x = side * (1.65 + rand() * 2.45) * depthScale;
            y = (rand() > 0.5 ? 1 : -1) * (2.2 + rand() * 2.0) * depthScale;
          } else {
            x = side * (2.45 + rand() * 5.2) * depthScale;
            y = (rand() * 2 - 1) * 3.9 * depthScale;
          }
        }

        created.push({
          baseX: x,
          baseY: y,
          baseZ: PLANE_Z[plane] + (rand() - 0.5) * 0.42,
          phase: rand() * Math.PI * 2,
          speed: 0.22 + rand() * 0.32,
          plane,
        });
      }

      const degree = new Array(created.length).fill(0);
      const maxDegree = 4;
      const candidateEdges: Array<{ a: number; b: number; dist: number }> = [];

      for (let i = 0; i < created.length; i += 1) {
        for (let j = i + 1; j < created.length; j += 1) {
          const dx = created[i].baseX - created[j].baseX;
          const dy = created[i].baseY - created[j].baseY;
          const dz = created[i].baseZ - created[j].baseZ;
          const dist = Math.hypot(dx, dy, dz * 0.72);
          if (dist < maxDistance) {
            candidateEdges.push({ a: i, b: j, dist });
          }
        }
      }
      candidateEdges.sort((u, v) => u.dist - v.dist);

      const edgePairs: Array<[number, number]> = [];
      for (const c of candidateEdges) {
        if (degree[c.a] < maxDegree && degree[c.b] < maxDegree) {
          edgePairs.push([c.a, c.b]);
          degree[c.a] += 1;
          degree[c.b] += 1;
        }
      }

      const cViolet = new THREE.Color('#7A203E');
      const cCrimsonDark = new THREE.Color('#C81E2B');
      const cNodeBase = new THREE.Color('#D96B84');
      const cNodeHot = new THREE.Color('#EF4444');

      const ambPos = new Float32Array(edgePairs.length * 6);
      const ambCol = new Float32Array(edgePairs.length * 6);
      const gPos = new Float32Array(edgePairs.length * 6);
      const gCol = new Float32Array(edgePairs.length * 6);

      for (let e = 0; e < edgePairs.length; e += 1) {
        const [a, b] = edgePairs[e];
        const blend = (created[a].plane + created[b].plane) / 4;
        const col = cViolet.clone().lerp(cCrimsonDark, blend);
        const offset = e * 6;
        ambPos[offset] = created[a].baseX;
        ambPos[offset + 1] = created[a].baseY;
        ambPos[offset + 2] = created[a].baseZ;
        ambPos[offset + 3] = created[b].baseX;
        ambPos[offset + 4] = created[b].baseY;
        ambPos[offset + 5] = created[b].baseZ;
        ambCol[offset] = col.r;
        ambCol[offset + 1] = col.g;
        ambCol[offset + 2] = col.b;
        ambCol[offset + 3] = col.r;
        ambCol[offset + 4] = col.g;
        ambCol[offset + 5] = col.b;
      }

      const nPos = new Float32Array(created.length * 3);
      const nCol = new Float32Array(created.length * 3);
      for (let i = 0; i < created.length; i += 1) {
        nPos[i * 3] = created[i].baseX;
        nPos[i * 3 + 1] = created[i].baseY;
        nPos[i * 3 + 2] = created[i].baseZ;
        const col = created[i].plane === 2 ? cNodeHot.clone().lerp(cNodeBase, 0.35) : cNodeBase;
        nCol[i * 3] = col.r;
        nCol[i * 3 + 1] = col.g;
        nCol[i * 3 + 2] = col.b;
      }

      return {
        nodes: created,
        edges: edgePairs,
        ambientPositions: ambPos,
        ambientColors: ambCol,
        glowPositions: gPos,
        glowColors: gCol,
        nodePositions: nPos,
        nodeColors: nCol,
      };
    }, [nodeCount, maxDistance, isMobile]);

  const liveCoords = useMemo(() => new Float32Array(nodes.length * 3), [nodes.length]);
  const hotColor = useMemo(() => new THREE.Color('#EF4444'), []);

  const ambientGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(ambientPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(ambientColors, 3));
    return geo;
  }, [ambientPositions, ambientColors]);

  const glowGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(glowPositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(glowColors, 3));
    geo.setDrawRange(0, 0);
    return geo;
  }, [glowPositions, glowColors]);

  const pointsGeo = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(nodePositions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(nodeColors, 3));
    return geo;
  }, [nodePositions, nodeColors]);

  useEffect(() => {
    return () => {
      dotTexture.dispose();
      ambientGeo.dispose();
      glowGeo.dispose();
      pointsGeo.dispose();
    };
  }, [dotTexture, ambientGeo, glowGeo, pointsGeo]);

  useFrame((state, delta) => {
    // The initial geometry already contains the static mesh.
    if (reducedMotion) return;
    const dt = Math.min(delta, 0.05);
    const t = reducedMotion ? 0 : state.clock.getElapsedTime();
    const s = scrollStateRef.current;

    // Decay section transition pulse smoothly inside useFrame (no React re-renders).
    if (s.pulse > 0.001) {
      s.pulse = Math.max(0, s.pulse - dt * 1.15);
    }
    const pulseBoost = reducedMotion ? 0 : s.pulse;

    // Keep the persistent 3D web alive & clearly visible on lower sections (~78–85% of Hero intensity).
    const heroFade = s.heroFade;
    const baseAmbOpacity = THREE.MathUtils.lerp(0.38, 0.3, heroFade) + pulseBoost * 0.22;
    const baseNodeOpacity = THREE.MathUtils.lerp(0.88, 0.72, heroFade) + pulseBoost * 0.22;
    if (ambientMatRef.current) {
      ambientMatRef.current.opacity = Math.min(0.72, baseAmbOpacity);
    }
    if (nodeMatRef.current) {
      nodeMatRef.current.opacity = Math.min(0.96, baseNodeOpacity);
    }
    if (glowMatRef.current) {
      glowMatRef.current.opacity = THREE.MathUtils.lerp(0.84, 0.72, heroFade) + pulseBoost * 0.24;
    }

    if (groupRef.current) {
      const targetX = reducedMotion || isMobile ? 0 : -pointerRef.current.x * 0.36;
      const targetY = reducedMotion || isMobile ? 0 : -pointerRef.current.y * 0.24;
      // Subtle vertical scroll parallax drift across the full document.
      const scrollDriftY = reducedMotion ? 0 : Math.sin(s.progress * Math.PI * 2) * 0.35;
      groupRef.current.position.x = THREE.MathUtils.lerp(groupRef.current.position.x, targetX, dt * 3.5);
      groupRef.current.position.y = THREE.MathUtils.lerp(
        groupRef.current.position.y,
        targetY + scrollDriftY,
        dt * 3.5,
      );
    }

    const posAttr = pointsGeo.getAttribute('position') as THREE.BufferAttribute;
    const pArr = posAttr.array as Float32Array;
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      const x = n.baseX + Math.sin(t * n.speed + n.phase) * 0.12;
      const y = n.baseY + Math.cos(t * n.speed * 0.8 + n.phase) * 0.1;
      const z = n.baseZ + Math.sin(t * n.speed * 0.5 + n.phase) * 0.08;
      liveCoords[i * 3] = x;
      liveCoords[i * 3 + 1] = y;
      liveCoords[i * 3 + 2] = z;
      pArr[i * 3] = x;
      pArr[i * 3 + 1] = y;
      pArr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;

    const ambAttr = ambientGeo.getAttribute('position') as THREE.BufferAttribute;
    const ambArr = ambAttr.array as Float32Array;
    const gPosAttr = glowGeo.getAttribute('position') as THREE.BufferAttribute;
    const gColAttr = glowGeo.getAttribute('color') as THREE.BufferAttribute;
    const gpArr = gPosAttr.array as Float32Array;
    const gcArr = gColAttr.array as Float32Array;

    const cursorX = pointerRef.current.x * (viewport.width * 0.52);
    const cursorY = pointerRef.current.y * (viewport.height * 0.52);
    const hasPointer = !isMobile && Math.hypot(pointerRef.current.x, pointerRef.current.y) > 0.02;
    const radius = 2.45;
    let glowVerts = 0;

    for (let e = 0; e < edges.length; e += 1) {
      const [a, b] = edges[e];
      const ax = liveCoords[a * 3];
      const ay = liveCoords[a * 3 + 1];
      const az = liveCoords[a * 3 + 2];
      const bx = liveCoords[b * 3];
      const by = liveCoords[b * 3 + 1];
      const bz = liveCoords[b * 3 + 2];

      const off = e * 6;
      ambArr[off] = ax;
      ambArr[off + 1] = ay;
      ambArr[off + 2] = az;
      ambArr[off + 3] = bx;
      ambArr[off + 4] = by;
      ambArr[off + 5] = bz;

      let intensity = 0;
      if (hasPointer) {
        const midX = (ax + bx) * 0.5;
        const midY = (ay + by) * 0.5;
        const dist = Math.hypot(midX - cursorX, midY - cursorY);
        if (dist < radius) {
          intensity = Math.pow(1 - dist / radius, 1.8);
        }
      }

      // Section-entry wave sweeps crimson filaments softly outward during pulse.
      if (pulseBoost > 0.02) {
        const wave = (Math.sin((ax + ay) * 0.45 + (1 - pulseBoost) * 6.0) + 1) * 0.5;
        intensity = Math.max(intensity, wave * pulseBoost * 0.72);
      }

      if (intensity > 0.02) {
        const gOff = glowVerts * 3;
        gpArr[gOff] = ax;
        gpArr[gOff + 1] = ay;
        gpArr[gOff + 2] = az;
        gpArr[gOff + 3] = bx;
        gpArr[gOff + 4] = by;
        gpArr[gOff + 5] = bz;

        gcArr[gOff] = hotColor.r * intensity;
        gcArr[gOff + 1] = hotColor.g * intensity;
        gcArr[gOff + 2] = hotColor.b * intensity;
        gcArr[gOff + 3] = hotColor.r * intensity;
        gcArr[gOff + 4] = hotColor.g * intensity;
        gcArr[gOff + 5] = hotColor.b * intensity;
        glowVerts += 2;
      }
    }

    ambAttr.needsUpdate = true;
    glowGeo.setDrawRange(0, glowVerts);
    if (glowVerts > 0) {
      gPosAttr.needsUpdate = true;
      gColAttr.needsUpdate = true;
    }
  });

  return (
    <group ref={groupRef}>
      <lineSegments geometry={ambientGeo}>
        <lineBasicMaterial
          ref={ambientMatRef}
          vertexColors
          transparent
          opacity={0.3}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </lineSegments>

      <lineSegments geometry={glowGeo}>
        <lineBasicMaterial
          ref={glowMatRef}
          vertexColors
          transparent
          opacity={0.78}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </lineSegments>

      <points geometry={pointsGeo}>
        <pointsMaterial
          ref={nodeMatRef}
          map={dotTexture}
          size={isMobile ? 0.14 : 0.16}
          vertexColors
          transparent
          opacity={0.82}
          sizeAttenuation
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </points>
    </group>
  );
}
