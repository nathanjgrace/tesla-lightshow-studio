// Where the car stands. Every place is at dusk or night, so the show's
// lights stay the brightest thing in view; what changes is the mood around
// them. The parking lot (lot.ts) has the wet, mirrored ground; the others are
// a tinted ground, a painted sky and a few silhouettes, which also makes them
// lighter to draw.

import * as THREE from 'three';
import { buildLot, lotEnvironment, NOISE_GLSL } from './lot';

export type StageId = 'lot' | 'field' | 'driveway' | 'mars' | 'aurora';

export const STAGES: { id: StageId; name: string; hint: string }[] = [
  { id: 'lot', name: 'Parking lot', hint: 'Night, after rain' },
  { id: 'field', name: 'Open field', hint: 'Dusk, with fireflies' },
  { id: 'driveway', name: 'Driveway', hint: 'Home, in the evening' },
  { id: 'mars', name: 'Mars', hint: 'A blue sunset over red dust' },
  { id: 'aurora', name: 'Northern lights', hint: 'Snow under an aurora' },
];

export const isStageId = (id: string | null): id is StageId => STAGES.some((s) => s.id === id);

/** Sky colors from straight up (0) down to the horizon (1). */
type SkyStops = [number, string][];

export interface StageLook {
  /** Fog and far background: the color of the horizon. */
  horizon: string;
  fog: [near: number, far: number];
  /** Fill light from the sky and the ground. */
  fill: [sky: string, ground: string, intensity: number];
  /** The moon, the last of the sun, or whatever else lights the car from one side. */
  key: [color: string, intensity: number, position: [number, number, number]];
  /** What glossy paint reflects. */
  environment: () => THREE.Scene;
}

export interface Stage {
  look: StageLook;
  /** Canvas size in device pixels, for anything that renders to a texture. */
  setSize(width: number, height: number): void;
  dispose(): void;
}

/** Deterministic random numbers, so a place looks the same every time. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function skyColor(stops: SkyStops, t: number, out: THREE.Color): THREE.Color {
  const a = new THREE.Color();
  const b = new THREE.Color();
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i]![0] || i === stops.length - 1) {
      const [t0, c0] = stops[i - 1]!;
      const [t1, c1] = stops[i]!;
      return out.lerpColors(a.set(c0), b.set(c1), Math.min(1, Math.max(0, (t - t0) / (t1 - t0 || 1))));
    }
  }
  return out.set(stops[0]![1]);
}

/** A sphere painted with the sky's gradient, seen from inside. */
function skyDome(stops: SkyStops, below: string, radius: number): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(radius, 48, 32);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const colors: number[] = [];
  const c = new THREE.Color();
  const under = new THREE.Color(below);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / radius;
    if (y >= 0) skyColor(stops, 1 - y, c);
    else c.lerpColors(skyColor(stops, 1, c), under, Math.min(1, -y * 5));
    colors.push(c.r, c.g, c.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  mesh.renderOrder = -10;
  return mesh;
}

function stars(count: number, radius: number, seed: number, opacity: number): THREE.Points {
  const rnd = seeded(seed);
  const positions: number[] = [];
  for (let i = 0; i < count; i++) {
    const y = 0.08 + 0.92 * rnd();
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    positions.push(Math.cos(a) * r * radius, y * radius, Math.sin(a) * r * radius);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: '#dfe8ff', size: 1.6, sizeAttenuation: false, transparent: true, opacity, fog: false, depthWrite: false }));
  points.renderOrder = -9;
  return points;
}

/** Ground in two colors mottled by noise, so it isn't a flat sheet. */
function ground(a: string, b: string, scale: number, roughness = 0.95): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness, metalness: 0, envMapIntensity: 0.15 });
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  const vec = (c: THREE.Color) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
  // Each pair of colors is its own shader; without this three.js would reuse the first one compiled.
  material.customProgramCacheKey = () => `stage-ground:${a}:${b}:${scale}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStageWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvStageWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vStageWorld;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 gp = vStageWorld.xz * ${scale.toFixed(3)};
        float gn = st_fbm(gp) * 0.75 + st_noise(gp * 9.0) * 0.25;
        diffuseColor.rgb = mix(${vec(ca)}, ${vec(cb)}, smoothstep(0.3, 0.7, gn));`,
      );
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = 'ground';
  return mesh;
}

/** The same shape many times over: trees, rocks, hills. */
function scatter(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  count: number,
  seed: number,
  place: (rnd: () => number, i: number) => { x: number; z: number; sx: number; sy: number; sz: number; y?: number; turn?: number },
): THREE.InstancedMesh {
  const rnd = seeded(seed);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const p = place(rnd, i);
    q.setFromAxisAngle(up, p.turn ?? rnd() * Math.PI * 2);
    m.compose(new THREE.Vector3(p.x, p.y ?? 0, p.z), q, new THREE.Vector3(p.sx, p.sy, p.sz));
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/** Around the car at a distance, never on top of it. */
const ring = (rnd: () => number, near: number, far: number) => {
  const a = rnd() * Math.PI * 2;
  const r = near + (far - near) * Math.sqrt(rnd());
  return { x: Math.cos(a) * r, z: Math.sin(a) * r };
};

/** Paint reflections: the sky's gradient over a dark ground, with nothing bright enough to pass for a lamp. */
function skyEnvironment(stops: SkyStops, below: string): () => THREE.Scene {
  return () => {
    const env = new THREE.Scene();
    const dome = skyDome(stops, below, 50);
    (dome.material as THREE.MeshBasicMaterial).color.setScalar(0.6);
    env.add(dome);
    return env;
  };
}

function assemble(scene: THREE.Scene, look: StageLook, build: (group: THREE.Group) => void): Stage {
  const group = new THREE.Group();
  group.name = 'stage';
  build(group);
  scene.add(group);
  return {
    look,
    setSize() {},
    dispose() {
      scene.remove(group);
      group.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          for (const mat of [o.material].flat()) (mat as THREE.Material).dispose();
        }
      });
    },
  };
}

function field(scene: THREE.Scene): Stage {
  const sky: SkyStops = [
    [0, '#0d1230'],
    [0.5, '#2a2452'],
    [0.8, '#8a3f6a'],
    [0.93, '#e0704a'],
    [1, '#f2a65a'],
  ];
  const look: StageLook = {
    horizon: '#6b3f52',
    fog: [40, 130],
    fill: ['#b3b3cc', '#2a3524', 2.6],
    key: ['#ffb07a', 1.5, [9, 3, -4]],
    environment: skyEnvironment(sky, '#141a12'),
  };
  return assemble(scene, look, (g) => {
    g.add(skyDome(sky, '#141a12', 170), stars(260, 165, 11, 0.55));
    g.add(ground('#1f3320', '#2f4a26', 0.22));
    // A tree line all around, dark against the last of the light.
    const tree = new THREE.MeshBasicMaterial({ color: '#0d1512' });
    g.add(
      scatter(new THREE.ConeGeometry(1, 1, 7), tree, 220, 3, (rnd) => {
        const h = 3 + rnd() * 5;
        const w = 1.4 + rnd() * 1.6;
        return { ...ring(rnd, 75, 115), sx: w, sy: h, sz: w, y: h / 2 };
      }),
      scatter(new THREE.SphereGeometry(1, 8, 6), tree, 90, 4, (rnd) => {
        const s = 2 + rnd() * 3;
        return { ...ring(rnd, 70, 110), sx: s * 1.3, sy: s, sz: s * 1.3, y: s * 0.6 };
      }),
    );
    // Fireflies low over the grass.
    const rnd = seeded(8);
    const spots: number[] = [];
    for (let i = 0; i < 70; i++) {
      const p = ring(rnd, 5, 30);
      spots.push(p.x, 0.25 + rnd() * 1.6, p.z);
    }
    const flies = new THREE.BufferGeometry();
    flies.setAttribute('position', new THREE.Float32BufferAttribute(spots, 3));
    g.add(new THREE.Points(flies, new THREE.PointsMaterial({ color: '#e9ff8a', size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false })));
  });
}

function driveway(scene: THREE.Scene): Stage {
  const sky: SkyStops = [
    [0, '#070b1c'],
    [0.6, '#152248'],
    [0.9, '#3a4f86'],
    [1, '#7a6f8f'],
  ];
  const look: StageLook = {
    horizon: '#2c3760',
    fog: [35, 120],
    fill: ['#93a4d6', '#30302c', 2.5],
    key: ['#c9d4ff', 1.4, [-4, 8, 5]],
    environment: skyEnvironment(sky, '#101114'),
  };
  return assemble(scene, look, (g) => {
    g.add(skyDome(sky, '#101114', 170), stars(320, 165, 21, 0.6));
    // Lawn everywhere, with a concrete drive under the car running out to the street.
    g.add(ground('#18301c', '#254226', 0.3));
    const concrete = ground('#4b4d50', '#5c5e60', 1.4, 0.8);
    concrete.geometry.dispose();
    concrete.geometry = new THREE.PlaneGeometry(34, 7.4);
    concrete.position.set(11.2, 0.01, 0);
    g.add(concrete);
    // The house behind the car: a wall, the garage door, a roof, two lamps and a lit window.
    const wall = new THREE.MeshStandardMaterial({ color: '#8d8478', roughness: 0.9 });
    const trim = new THREE.MeshStandardMaterial({ color: '#d8d4cc', roughness: 0.7 });
    const roof = new THREE.MeshStandardMaterial({ color: '#23262b', roughness: 0.8 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    };
    const X = -6.2;
    box(0.4, 3.4, 20, wall, X, 1.7, 0);
    box(1.2, 0.5, 21, roof, X + 0.2, 3.65, 0);
    const slope = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 2.4, 21, 3, 1), roof);
    slope.rotation.x = Math.PI / 2;
    slope.rotation.y = Math.PI / 6;
    slope.position.set(X - 1.4, 4.9, 0);
    g.add(slope);
    box(0.1, 2.5, 5.4, trim, X + 0.22, 1.25, 0);
    const seam = new THREE.MeshStandardMaterial({ color: '#a9a59d', roughness: 0.8 });
    for (let i = 1; i < 4; i++) box(0.02, 0.03, 5.4, seam, X + 0.28, i * 0.625, 0);
    const glow = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffd9a0', emissiveIntensity: 1 });
    for (const z of [-3.3, 3.3]) {
      box(0.12, 0.3, 0.18, glow, X + 0.3, 2.25, z);
      const lamp = new THREE.PointLight('#ffd9a0', 3.5, 9, 1.6);
      lamp.position.set(X + 1.4, 2.2, z);
      g.add(lamp);
    }
    const pane = new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffcf8a', emissiveIntensity: 0.4 });
    box(0.05, 1.2, 1.8, pane, X + 0.22, 1.9, -6.6);
    box(0.05, 1.2, 1.8, pane, X + 0.22, 1.9, 6.6);
    for (const z of [-6.6, 6.6]) {
      box(0.07, 1.3, 0.06, trim, X + 0.23, 1.9, z);
      box(0.07, 0.06, 1.9, trim, X + 0.23, 1.9, z);
    }
    // Hedges along the drive, and trees beyond the yard.
    const hedge = new THREE.MeshStandardMaterial({ color: '#16301c', roughness: 1 });
    for (const z of [-5.2, 5.2]) box(9, 0.9, 0.9, hedge, 2, 0.45, z);
    const tree = new THREE.MeshBasicMaterial({ color: '#0a1210' });
    g.add(
      scatter(new THREE.SphereGeometry(1, 8, 6), tree, 110, 5, (rnd) => {
        const s = 3 + rnd() * 5;
        return { ...ring(rnd, 38, 80), sx: s, sy: s * 1.4, sz: s, y: s * 0.9 };
      }),
    );
  });
}

function mars(scene: THREE.Scene): Stage {
  // On Mars the day sky is butterscotch and the sunset is blue.
  const sky: SkyStops = [
    [0, '#1d1512'],
    [0.55, '#4a3024'],
    [0.85, '#8a5a40'],
    [1, '#a7866f'],
  ];
  const look: StageLook = {
    horizon: '#7a543f',
    fog: [45, 150],
    fill: ['#d6c6bc', '#4a2e22', 2.4],
    key: ['#bcd4ff', 1.7, [10, 2.5, 3]],
    environment: skyEnvironment(sky, '#2a140c'),
  };
  return assemble(scene, look, (g) => {
    g.add(skyDome(sky, '#2a140c', 170), stars(120, 165, 31, 0.35));
    g.add(ground('#55291b', '#733c26', 0.18));
    // The small, pale sun low ahead of the car, in its blue haze.
    const sunAt = new THREE.Vector3(150, 16, 45);
    const haze = (size: number, color: string, opacity: number) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(size, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, fog: false, depthWrite: false, blending: THREE.AdditiveBlending }));
      m.position.copy(sunAt);
      m.lookAt(0, 0, 0);
      m.renderOrder = -8;
      g.add(m);
    };
    haze(46, '#3f6fc4', 0.1);
    haze(24, '#5f95e6', 0.16);
    haze(10, '#9cc4ff', 0.25);
    haze(2.6, '#f2f8ff', 0.95);
    const rock = new THREE.MeshStandardMaterial({ color: '#5a2c1c', roughness: 1, flatShading: true });
    g.add(
      scatter(new THREE.DodecahedronGeometry(1, 0), rock, 260, 6, (rnd) => {
        const s = 0.08 + rnd() ** 3 * 1.3;
        return { ...ring(rnd, 4.5, 60), sx: s * (0.8 + rnd() * 0.8), sy: s * (0.5 + rnd() * 0.5), sz: s, y: s * 0.2 };
      }),
    );
    // Mesas on the horizon.
    const mesa = new THREE.MeshBasicMaterial({ color: '#3d2118' });
    g.add(
      scatter(new THREE.CylinderGeometry(0.75, 1, 1, 9), mesa, 26, 7, (rnd) => {
        const h = 5 + rnd() * 14;
        const w = 9 + rnd() * 22;
        return { ...ring(rnd, 95, 125), sx: w, sy: h, sz: w * (0.6 + rnd() * 0.6), y: h / 2 };
      }),
    );
  });
}

function aurora(scene: THREE.Scene): Stage {
  const sky: SkyStops = [
    [0, '#03060f'],
    [0.6, '#081428'],
    [1, '#14324a'],
  ];
  const look: StageLook = {
    horizon: '#123044',
    fog: [45, 150],
    fill: ['#bcd6d8', '#4a5468', 2.4],
    key: ['#d4f2e8', 1.3, [-6, 9, -4]],
    environment: skyEnvironment(sky, '#1c2230'),
  };
  return assemble(scene, look, (g) => {
    g.add(skyDome(sky, '#1c2230', 170), stars(700, 165, 41, 0.8));
    g.add(ground('#8a94ac', '#a9b3c9', 0.12, 0.8));
    // Curtains of light: tall bands curving across the sky, brightest at their lower edge.
    const curtain = (radius: number, y: number, height: number, start: number, sweep: number, tint: string, seed: number) => {
      const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { tint: { value: new THREE.Color(tint) }, seed: { value: seed } },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            // A slow wave along the band, so it hangs like cloth.
            p.y += sin(uv.x * 19.0) * 3.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 tint;
          uniform float seed;
          varying vec2 vUv;
          ${NOISE_GLSL}
          void main() {
            float rays = 0.45 + 0.55 * st_noise(vec2(vUv.x * 90.0 + seed, 0.5));
            float folds = 0.5 + 0.5 * st_fbm(vec2(vUv.x * 7.0 + seed, 1.7));
            float rise = smoothstep(0.0, 0.07, vUv.y) * pow(1.0 - vUv.y, 2.2);
            float ends = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
            vec3 color = mix(vec3(0.25, 1.0, 0.55), tint, smoothstep(0.1, 0.75, vUv.y));
            gl_FragColor = vec4(color * rays * folds * rise * ends * 0.5, 1.0);
          }
        `,
      });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 96, 1, true, start, sweep), material);
      mesh.position.y = y + height / 2;
      mesh.renderOrder = -7;
      g.add(mesh);
    };
    curtain(150, 12, 70, 0.3, 2.3, '#7a3cff', 3);
    curtain(140, 16, 60, 2.0, 1.9, '#2fd0ff', 17);
    curtain(155, 10, 80, 3.9, 2.1, '#c04cff', 29);
    // Snow-laden pines.
    const pine = new THREE.MeshBasicMaterial({ color: '#0a1418' });
    g.add(
      scatter(new THREE.ConeGeometry(1, 1, 7), pine, 260, 9, (rnd) => {
        const h = 4 + rnd() * 6;
        const w = 1.4 + rnd() * 1.4;
        return { ...ring(rnd, 70, 115), sx: w, sy: h, sz: w, y: h / 2 };
      }),
    );
  });
}

function lot(scene: THREE.Scene): Stage {
  const built = buildLot(scene);
  return {
    look: {
      horizon: '#0c1016',
      fog: [22, 55],
      // A soft sky fill and a high moon, enough to read the car's shape
      // without competing with its lights. No low rim light: from the default
      // views its highlight on glossy glass looked like a lamp.
      fill: ['#a3aec4', '#33353a', 2.1],
      key: ['#c9d4ff', 1.6, [-4, 8, 5]],
      environment: lotEnvironment,
    },
    setSize: built.setSize,
    dispose: built.dispose,
  };
}

const BUILDERS: Record<StageId, (scene: THREE.Scene) => Stage> = { lot, field, driveway, mars, aurora };

export function buildStage(id: StageId, scene: THREE.Scene): Stage {
  return BUILDERS[id](scene);
}
