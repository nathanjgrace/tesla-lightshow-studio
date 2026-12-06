// The 3D preview: renderer, studio, camera and the light/closure wiring that
// plays a simulation. The car itself comes from a body builder (bodies.ts) and
// can be swapped when the vehicle changes.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { PaintFinish } from '../../core/paint';
import type { Simulation } from '../../core/simulate';
import type { BodyStyle } from '../../core/vehicles';
import { buildBody } from './bodies';
import { buildTeslaBody } from './meshBody';
import type { TeslaAsset } from './teslaAssets';
import { shadowTexture } from './kit';
import type { GlbAsset } from './glbAssets';
import { buildGlbBody } from './glbBody';
import { buildStage, type Stage, type StageId } from './stages';

export interface Materials {
  paint: THREE.MeshPhysicalMaterial;
  /**
   * Paint for Tesla's own meshes: its texture is a red paint bake, which this
   * reads as shading under the chosen color (see paintFromBake).
   */
  meshPaint: THREE.MeshPhysicalMaterial;
  glass: THREE.MeshPhysicalMaterial;
  sideGlass: THREE.MeshPhysicalMaterial;
  /** Matte paint for small parts that would flare under bloom. */
  smallPaint: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  cabin: THREE.MeshStandardMaterial;
  display: THREE.MeshStandardMaterial;
}

/** What a body builder uses to add parts that the show drives. */
export interface Builder {
  car: THREE.Group;
  m: Materials;
  cabinLight: THREE.PointLight;
  light(
    parent: THREE.Object3D,
    ids: string[],
    color: THREE.Color,
    lens: THREE.Color,
    size: [number, number, number],
    position: [number, number, number],
    gain?: number,
  ): THREE.Mesh;
  /** Registers an existing mesh (with its own material) as a lamp. */
  lightMesh(mesh: THREE.Mesh, ids: string[], color: THREE.Color, gain?: number): void;
  /**
   * Registers a mesh as a strip of LEDs along its local z axis, `from` to
   * `to`; `pixels[i]` lists the channels that light LED i.
   */
  lightBar(mesh: THREE.Mesh, pixels: string[][], from: number, to: number, color: THREE.Color, gain?: number): void;
  /** `object`: what moves, so channel previews can frame it. */
  closure(id: string, apply: (position: number, dancing: boolean, timeS: number) => void, object?: THREE.Object3D): void;
  beam(ids: string[], light: THREE.Light, max: number): void;
  /**
   * Registers a model's own material (chrome, alloy, gloss trim) so that
   * with reflections off it turns satin, like the paint: a sharp highlight
   * on a wheel spoke blooms into a dot that reads as a lamp.
   */
  finish(material: THREE.MeshStandardMaterial, kind?: 'chrome' | 'wheel'): void;
}

export interface BuiltBody {
  /** Half-extents of the car, for framing the camera. */
  halfLength: number;
  height: number;
  halfWidth: number;
  /** Paint color for this model's default look. */
  paint?: string;
  /** Brightness of the cabin glow from the center display (default 6). */
  cabinGain?: number;
}

/**
 * Reflections of the (dim, night-time parking lot) environment. Off by default: bright
 * reflections on the body can be mistaken for light show effects.
 */
type ReflectionSpec = {
  environment: number;
  glass: Partial<THREE.MeshPhysicalMaterialParameters>;
  trim: Partial<THREE.MeshStandardMaterialParameters>;
};

const REFLECTIONS: Record<'on' | 'off', ReflectionSpec> = {
  off: {
    environment: 0.25,
    // Low highlights too: a lot lamp mirrored in the roof glass blooms into a false light.
    glass: { metalness: 0, roughness: 0.5, clearcoat: 0, specularIntensity: 0.04 },
    trim: { metalness: 0.05, roughness: 0.7 },
  },
  on: {
    environment: 1,
    // Not mirror-smooth: a pin-sharp highlight of the moon or a street lamp
    // blooms into a dot that looks like a light.
    glass: { metalness: 0.4, roughness: 0.22, clearcoat: 0.6, clearcoatRoughness: 0.25, specularIntensity: 1 },
    trim: { metalness: 0.5, roughness: 0.38 },
  },
};

const PAINT_FINISHES: Record<PaintFinish, Partial<THREE.MeshPhysicalMaterialParameters>> = {
  gloss: { metalness: 0, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.06 },
  metallic: { metalness: 0.45, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.05 },
  pearl: { metalness: 0.15, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05 },
  satin: { metalness: 0.1, roughness: 0.58, clearcoat: 0.3, clearcoatRoughness: 0.45 },
  matte: { metalness: 0, roughness: 0.88, clearcoat: 0 },
  stainless: { metalness: 0.8, roughness: 0.4, clearcoat: 0 },
};

export interface TrimChoice {
  trim: 'chrome' | 'black';
  wheels: 'stock' | 'silver' | 'gray' | 'black';
}

const WHEEL_COLORS = { silver: '#b9bcc2', gray: '#4a4d52', black: '#111214' } as const;
/** Multipliers for wheels shaded by a texture. */
const WHEEL_TINTS = { silver: '#ffffff', gray: '#6a6a6a', black: '#2c2c2c' } as const;
const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

/** Where everything the show drives sits on the car, for the overhead map. Meters; x forward, z right. */
export interface CarLayout {
  halfLength: number;
  halfWidth: number;
  height: number;
  lamps: { ids: string[]; color: string; min: [number, number, number]; max: [number, number, number] }[];
  /** Light bars: one LED per entry of `pixels`, left to right. */
  bars: { pixels: string[][]; color: string; min: [number, number, number]; max: [number, number, number] }[];
  closures: { id: string; min: [number, number, number]; max: [number, number, number] }[];
}

export interface CameraPreset {
  name: string;
  /** Direction from the car's center toward the camera. */
  direction: [number, number, number];
}

export const CAMERA_PRESETS: CameraPreset[] = [
  { name: '3/4', direction: [0.75, 0.3, 0.6] },
  { name: 'Front', direction: [1, 0.22, 0.12] },
  { name: 'Side', direction: [0.02, 0.18, 1] },
  { name: 'Rear', direction: [-0.8, 0.3, -0.55] },
  { name: 'Top', direction: [0.001, 1, 0.001] },
];

interface LightPart {
  ids: string[];
  material: THREE.MeshStandardMaterial;
  color: THREE.Color;
  gain: number;
  mesh: THREE.Object3D;
}

interface LightBar {
  pixels: string[][];
  levels: Float32Array;
  mesh: THREE.Object3D;
}

const DEFAULT_PAINT = '#e9eaec';
/** About 80 seconds per lap. */
const AUTO_ROTATE_SPEED = (2 * Math.PI) / 80;
const UP = new THREE.Vector3(0, 1, 0);

export class CarScene {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  private readonly controls: OrbitControls;
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly target = new THREE.Vector3(0, 0.8, 0);
  private bounds: BuiltBody = { halfLength: 2.65, height: 1.8, halfWidth: 1.1 };
  private lights: LightPart[] = [];
  private bars: LightBar[] = [];
  private closures: { id: string; apply: (p: number, d: boolean, t: number) => void; object?: THREE.Object3D }[] = [];
  private finishes: {
    material: THREE.MeshStandardMaterial;
    kind?: 'chrome' | 'wheel';
    color: THREE.Color;
    metalness: number;
    roughness: number;
    roughnessMap: THREE.Texture | null;
    metalnessMap: THREE.Texture | null;
  }[] = [];
  private trim: TrimChoice = { trim: 'chrome', wheels: 'stock' };
  private bodyListeners = new Set<() => void>();
  /** Changes whenever the car is rebuilt, so cached channel previews can be dropped. */
  bodyVersion = 0;
  private beams: { ids: string[]; light: THREE.Light; max: number }[] = [];
  private car: THREE.Group | undefined;
  private bodyKey = '';
  private readonly cabinLight = new THREE.PointLight('#fff', 0, 4, 1.5);
  private sim: Simulation | undefined;
  private shownSim: Simulation | undefined;
  private frame = 0;
  private timeS = 0;
  private raf = 0;
  private userMovedCamera = false;
  private size = { w: 0, h: 0 };
  private cameraTween: { from: THREE.Vector3; to: THREE.Vector3; start: number } | undefined;
  private stage: Stage;
  private stageId: StageId;
  private readonly fill = new THREE.HemisphereLight('#fff', '#000', 1);
  private readonly key = new THREE.DirectionalLight('#fff', 1);
  /** Frames are drawn only while something is changing, and for a moment after. */
  private renderUntil = 0;
  private lastRender = 0;
  private slowFrames = 0;
  private readonly timer = new THREE.Timer();
  private autoRotate = false;
  /** Current orbit speed (rad/s), eased toward the target so it starts and stops smoothly. */
  private spin = 0;
  private playing = false;
  private dragging = false;
  private reflections = false;
  private paint: { hex: string; finish: PaintFinish } | undefined;

  private readonly m: Materials = {
    paint: new THREE.MeshPhysicalMaterial({ color: DEFAULT_PAINT }),
    meshPaint: paintFromBake(new THREE.MeshPhysicalMaterial({ color: DEFAULT_PAINT })),
    glass: new THREE.MeshPhysicalMaterial({ color: '#06080b' }),
    sideGlass: new THREE.MeshPhysicalMaterial({ color: '#06080b', transparent: true, opacity: 0.9 }),
    smallPaint: new THREE.MeshStandardMaterial({ color: '#d9dadc', roughness: 0.55 }),
    trim: new THREE.MeshStandardMaterial({ color: '#0a0b0d' }),
    cabin: new THREE.MeshStandardMaterial({ color: '#1b1c20', roughness: 0.9 }),
    display: new THREE.MeshStandardMaterial({ color: '#000', emissive: '#000' }),
  };

  constructor(
    private readonly container: HTMLElement,
    stage: StageId = 'lot',
  ) {
    // The picture is drawn into the bloom's own buffers, so antialiasing the canvas itself only cost memory.
    // 1.5x is the sharpest most laptops' graphics can fill smoothly; watchSpeed lowers it further if needed.
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.target);
    this.controls.enableDamping = true;
    this.controls.minDistance = 3.5;
    this.controls.maxDistance = 30;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.addEventListener('start', () => {
      this.cameraTween = undefined;
      this.userMovedCamera = true;
      this.dragging = true;
      this.updateAutoRotate();
    });
    this.controls.addEventListener('end', () => {
      this.dragging = false;
      this.updateAutoRotate();
    });

    this.scene.add(this.fill, this.key);
    this.stageId = stage;
    this.stage = buildStage(stage, this.scene);
    this.applyStage();
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(6, 2.5),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.005;
    this.scene.add(shadow);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Only light sources glow: the threshold sits above the brightest lit white paint.
    // A tight, gentle glow: enough to read as light, small enough that the
    // separate pixels of a dense light bar stay distinct.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.12, 1.7);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.setReflections(false);
    this.camera.position.copy(this.presetPosition(CAMERA_PRESETS[0]!));
    this.resize();
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      // Cheap per-frame size check; resize observers can miss layout changes.
      if (this.container.clientWidth !== this.size.w || this.container.clientHeight !== this.size.h) this.resize();
      this.timer.update();
      const dt = Math.min(0.1, this.timer.getDelta());
      this.tickCamera();
      this.tickSpin(dt);
      if (this.controls.update(dt)) this.invalidate(150);
      // Nothing moving and nothing changed: leave the last frame up (one a second, in case a texture arrived late).
      const now = performance.now();
      if (now >= this.renderUntil && now - this.lastRender < 1000) return;
      const busy = now - this.lastRender < 100;
      this.lastRender = now;
      this.composer.render();
      if (busy) this.watchSpeed(dt);
    };
    loop();
  }

  /**
   * Builds the car for a vehicle, from Tesla's own model when one is given;
   * does nothing if that body is already shown.
   */
  setBody(style: BodyStyle, asset?: TeslaAsset | GlbAsset): void {
    const key = JSON.stringify(style) + (asset ? `|${'kind' in asset ? asset.file : asset.model}` : '');
    if (key === this.bodyKey) return;
    // Long enough for a new model's textures to reach the screen.
    this.invalidate(2000);
    this.bodyKey = key;
    if (this.car) {
      this.scene.remove(this.car);
      this.car.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          for (const mat of [o.material].flat()) if (!Object.values(this.m).includes(mat)) (mat as THREE.Material).dispose();
        }
      });
    }
    this.lights = [];
    this.bars = [];
    this.finishes = [];
    this.closures = [];
    this.beams = [];
    const car = new THREE.Group();
    this.car = car;
    this.scene.add(car);

    const builder: Builder = {
      car,
      m: this.m,
      cabinLight: this.cabinLight,
      light: (parent, ids, color, lens, size, position, gain = 5) => {
        const material = new THREE.MeshStandardMaterial({ color: lens, roughness: 0.2, metalness: 0.1 });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
        mesh.position.set(...position);
        parent.add(mesh);
        this.lights.push({ ids, material, color, gain, mesh });
        return mesh;
      },
      lightMesh: (mesh, ids, color, gain = 5) => {
        this.lights.push({ ids, material: mesh.material as THREE.MeshStandardMaterial, color, gain, mesh });
      },
      lightBar: (mesh, pixels, from, to, color, gain = 3) => {
        const levels = new Float32Array(pixels.length);
        ledStrip(mesh.material as THREE.MeshStandardMaterial, levels, from, to, color, gain);
        this.bars.push({ pixels, levels, mesh });
      },
      closure: (id, apply, object) => this.closures.push({ id, apply, ...(object ? { object } : {}) }),
      beam: (ids, light, max) => this.beams.push({ ids, light, max }),
      finish: (material, kind) => {
        if (this.finishes.some((f) => f.material === material)) return;
        const { metalness, roughness, roughnessMap, metalnessMap } = material;
        this.finishes.push({ material, ...(kind ? { kind } : {}), color: material.color.clone(), metalness, roughness, roughnessMap, metalnessMap });
      },
    };
    if (asset && 'kind' in asset) this.bounds = buildGlbBody(builder, asset);
    else this.bounds = asset ? buildTeslaBody(builder, asset) : buildBody(builder, style);
    this.applyPaint();
    this.target.set(0, this.bounds.height * 0.46, 0);
    if (!this.userMovedCamera) {
      this.controls.target.copy(this.target);
      this.camera.position.copy(this.presetPosition(CAMERA_PRESETS[0]!));
    }
    this.carLayout = this.measureLayout();
    this.applyFrame();
    this.bodyVersion++;
    for (const cb of this.bodyListeners) cb();
  }

  private carLayout: CarLayout | undefined;

  /** The current car's lamps and moving parts, measured in their rest pose. */
  layout(): CarLayout | undefined {
    return this.carLayout;
  }

  private measureLayout(): CarLayout | undefined {
    if (!this.car) return undefined;
    this.car.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const span = (o: THREE.Object3D) => {
      box.setFromObject(o);
      return { min: box.min.toArray() as [number, number, number], max: box.max.toArray() as [number, number, number] };
    };
    return {
      halfLength: this.bounds.halfLength,
      halfWidth: this.bounds.halfWidth,
      height: this.bounds.height,
      lamps: this.lights.map((l) => ({ ids: l.ids, color: `#${l.color.getHexString()}`, ...span(l.mesh) })),
      bars: this.bars.map((b) => ({ pixels: b.pixels, color: `#${((b.mesh as THREE.Mesh).material as THREE.MeshStandardMaterial).emissive.getHexString()}`, ...span(b.mesh) })),
      closures: this.closures.flatMap((c) => (c.object ? [{ id: c.id, ...span(c.object) }] : [])),
    };
  }

  /** Called whenever the car is rebuilt (a new vehicle, or Tesla's model arriving). */
  onBodyChange(cb: () => void): () => void {
    this.bodyListeners.add(cb);
    return () => this.bodyListeners.delete(cb);
  }

  /**
   * A close-up of the lights (or the closure) that some channels drive, with
   * only those lit, for the composer's channel thumbnails. Rendered on the
   * main canvas in a corner and copied out at once, then the view is redrawn,
   * so nothing flashes. Undefined when this car has nothing for the channels.
   */
  channelPreview(ids: readonly string[], width: number, height: number): HTMLCanvasElement | undefined {
    const want = new Set(ids);
    const targets: THREE.Object3D[] = [];
    const lit = this.lights.filter((l) => l.ids.some((id) => want.has(id)));
    targets.push(...lit.map((l) => l.mesh));
    const bars = this.bars.filter((b) => b.pixels.some((p) => p.some((id) => want.has(id))));
    targets.push(...bars.map((b) => b.mesh));
    const closure = this.closures.find((c) => want.has(c.id));
    if (closure?.object) targets.push(closure.object);
    // Lights with no lamp of their own in the model (some main beams): frame where the beam starts.
    const beam = !targets.length ? this.beams.find((b) => b.ids.some((id) => want.has(id))) : undefined;
    if (beam) {
      const marker = new THREE.Object3D();
      marker.position.copy(beam.light.getWorldPosition(new THREE.Vector3()));
      targets.push(marker);
    }
    if (!targets.length || !this.car) return undefined;

    // Light only the chosen lamps; open the chosen closure.
    for (const part of this.lights) {
      const on = lit.includes(part);
      part.material.emissive.copy(part.color);
      part.material.emissiveIntensity = on ? Math.min(part.gain, 1.6) : 0;
    }
    const barLevels = this.bars.map((b) => b.levels.slice());
    for (const b of this.bars) b.pixels.forEach((p, i) => (b.levels[i] = p.some((id) => want.has(id)) ? 1 : 0));
    const beams = this.beams.map((b) => b.light.intensity);
    for (const b of this.beams) b.light.intensity = 0;
    const cabin = this.cabinLight.intensity;
    this.cabinLight.intensity = 0;
    if (closure) closure.apply(closure.id.endsWith('Window') ? 0.6 : 1, false, 0);
    this.car.updateMatrixWorld(true);

    // Frame the targets from outside the car, looking back toward its middle.
    const box = new THREE.Box3();
    for (const t of targets) {
      if (t instanceof THREE.Mesh || t.children.length) box.expandByObject(t);
      else box.expandByPoint(t.getWorldPosition(new THREE.Vector3()));
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const out = center.clone().sub(this.target).setY(0);
    if (out.lengthSq() < 1e-4) out.set(1, 0, 0);
    out.normalize();
    out.y = 0.32;
    out.normalize();
    const cam = new THREE.PerspectiveCamera(28, width / height, 0.05, 60);
    const span = Math.max(0.45, size.x, size.y * 1.6, size.z);
    cam.position.copy(center).addScaledVector(out, span / (2 * Math.tan(THREE.MathUtils.degToRad(14))) + 0.35);
    cam.lookAt(center);

    const r = this.renderer;
    const dpr = r.getPixelRatio();
    const canvas = r.domElement;
    const w = Math.min(width, Math.floor(canvas.width / dpr));
    const h = Math.min(height, Math.floor(canvas.height / dpr));
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    r.setScissorTest(true);
    r.setViewport(0, 0, w, h);
    r.setScissor(0, 0, w, h);
    r.render(this.scene, cam);
    const result = document.createElement('canvas');
    result.width = Math.round(w * dpr);
    result.height = Math.round(h * dpr);
    // The viewport sits at the bottom-left of the drawing buffer.
    result.getContext('2d')!.drawImage(canvas, 0, canvas.height - result.height, result.width, result.height, 0, 0, result.width, result.height);
    r.setScissorTest(false);
    r.setViewport(0, 0, canvas.width / dpr, canvas.height / dpr);

    // Put everything back and redraw the real view.
    this.bars.forEach((b, i) => b.levels.set(barLevels[i]!));
    this.beams.forEach((b, i) => (b.light.intensity = beams[i]!));
    this.cabinLight.intensity = cabin;
    this.applyFrame();
    this.composer.render();
    return result;
  }

  resize(): void {
    this.size = { w: this.container.clientWidth, h: this.container.clientHeight };
    const w = Math.max(1, this.size.w);
    const h = Math.max(1, this.size.h);
    // CSS sizes the canvas; we only set its resolution, so the canvas can
    // never push its container's layout around.
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.stage.setSize(w * this.renderer.getPixelRatio(), h * this.renderer.getPixelRatio());
    this.bloom.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Until the user takes over, keep the whole car framed.
    if (!this.userMovedCamera && !this.cameraTween) this.camera.position.copy(this.presetPosition(CAMERA_PRESETS[0]!));
    this.invalidate();
  }

  /** Asks for frames to be drawn for the next `ms`. */
  invalidate(ms = 300): void {
    this.renderUntil = Math.max(this.renderUntil, performance.now() + ms);
  }

  /** On a display this can't keep up with at full sharpness, draws fewer pixels rather than fewer frames. */
  private watchSpeed(dt: number): void {
    // Slower than about 45 frames a second, for most of half a second.
    this.slowFrames = dt > 0.022 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 1);
    const ratio = this.renderer.getPixelRatio();
    if (this.slowFrames < 24 || ratio <= 0.75) return;
    this.slowFrames = 0;
    this.renderer.setPixelRatio(Math.max(0.75, ratio - 0.25));
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.resize();
  }

  /** Moves the car somewhere else. */
  setStage(id: StageId): void {
    if (id === this.stageId) return;
    this.stageId = id;
    this.stage.dispose();
    this.stage = buildStage(id, this.scene);
    this.applyStage();
    this.stage.setSize(Math.max(1, this.size.w) * this.renderer.getPixelRatio(), Math.max(1, this.size.h) * this.renderer.getPixelRatio());
    this.invalidate(1500);
  }

  private applyStage(): void {
    const { horizon, fog, fill, key, environment } = this.stage.look;
    this.scene.background = new THREE.Color(horizon);
    this.scene.fog = new THREE.Fog(horizon, fog[0], fog[1]);
    this.fill.color.set(fill[0]);
    this.fill.groundColor.set(fill[1]);
    this.fill.intensity = fill[2];
    this.key.color.set(key[0]);
    this.key.intensity = key[1];
    this.key.position.set(...key[2]);
    this.scene.environment?.dispose();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = environment();
    this.scene.environment = pmrem.fromScene(env, 0.02).texture;
    env.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        for (const mat of [o.material].flat()) (mat as THREE.Material).dispose();
      }
    });
    pmrem.dispose();
  }

  setSimulation(sim: Simulation | undefined): void {
    this.sim = sim;
    this.applyFrame();
  }

  setTime(timeMs: number): void {
    if (!this.sim) return;
    const frame = Math.min(this.sim.frameCount - 1, Math.max(0, Math.floor(timeMs / this.sim.stepTimeMs)));
    // The show moves in steps of 20 ms; the screen may ask more often than that.
    if (frame === this.frame && this.shownSim === this.sim) return;
    this.frame = frame;
    this.shownSim = this.sim;
    this.timeS = timeMs / 1000;
    this.applyFrame();
  }

  setReflections(on: boolean): void {
    this.invalidate();
    this.reflections = on;
    const f = REFLECTIONS[on ? 'on' : 'off'];
    this.scene.environmentIntensity = f.environment;
    this.m.glass.setValues(f.glass);
    this.m.sideGlass.setValues({ metalness: f.glass.metalness ?? 0, roughness: f.glass.roughness ?? 0.5, specularIntensity: f.glass.specularIntensity ?? 1 });
    this.m.trim.setValues(f.trim);
    this.applyPaint();
  }

  /** Chrome or black trim, and the wheel color, on models whose parts can be told apart. */
  setTrim(choice: TrimChoice): void {
    this.invalidate();
    this.trim = choice;
    this.applyPaint();
  }

  /** Whether this car's model has separate trim or wheel materials to recolor. */
  trimOptions(): { trim: boolean; wheels: boolean } {
    return { trim: this.finishes.some((f) => f.kind === 'chrome'), wheels: this.finishes.some((f) => f.kind === 'wheel') };
  }

  /** Paints the car; without a choice, each model shows its default color. */
  setPaint(hex: string, finish: PaintFinish): void {
    this.paint = { hex, finish };
    this.applyPaint();
  }

  private applyPaint(): void {
    this.invalidate();
    const hex = this.paint?.hex ?? this.bounds.paint ?? DEFAULT_PAINT;
    const params = { ...PAINT_FINISHES[this.paint?.finish ?? 'pearl'] };
    if (this.reflections) {
      // Never mirror-sharp: a pinpoint highlight of the moon blooms into a dot
      // that reads as a lamp.
      params.clearcoatRoughness = Math.max(params.clearcoatRoughness ?? 0, 0.16);
    } else {
      // Soft, satin-like paint with no clearcoat, so only the show's own
      // lights glow. Metal shows mostly what it reflects, so it would go dark.
      params.metalness = Math.min(params.metalness ?? 0, 0.3);
      params.roughness = Math.max(params.roughness ?? 0, 0.62);
      params.clearcoat = 0;
    }
    for (const f of this.finishes) {
      const m = f.material;
      // A gloss map would scale the roughness back down, so it goes too.
      const roughnessMap = this.reflections ? f.roughnessMap : null;
      const metalnessMap = this.reflections ? f.metalnessMap : null;
      if (m.roughnessMap !== roughnessMap || m.metalnessMap !== metalnessMap) {
        m.roughnessMap = roughnessMap;
        m.metalnessMap = metalnessMap;
        m.needsUpdate = true;
      }
      const mapped = this.reflections && f.roughnessMap;
      // Trim and wheel choices: black trim instead of chrome; wheels tinted from their own color.
      let { metalness, roughness } = f;
      m.color.copy(f.color);
      if (f.kind === 'chrome' && this.trim.trim === 'black') {
        m.color.set('#0b0b0c');
        metalness = 0.3;
        roughness = 0.4;
      } else if (f.kind === 'wheel' && this.trim.wheels !== 'stock') {
        const textured = !!m.map;
        // A textured wheel is tinted (the texture carries the shading); a plain one is recolored.
        if (textured) m.color.set(WHEEL_TINTS[this.trim.wheels]);
        else m.color.set(WHEEL_COLORS[this.trim.wheels]).multiplyScalar(0.35 + 0.65 * Math.min(1, luminance(f.color) / 0.3 + 0.35));
      }
      m.metalness = this.reflections ? metalness : Math.min(metalness, 0.25);
      m.roughness = mapped ? roughness : this.reflections ? Math.max(roughness, 0.16) : Math.max(roughness, 0.62);
    }
    for (const mat of [this.m.paint, this.m.meshPaint]) {
      mat.setValues(params);
      mat.color.set(hex);
    }
    // Turning clearcoat on or off changes the shader.
    for (const mat of [this.m.paint, this.m.meshPaint, this.m.glass, this.m.sideGlass, this.m.trim]) mat.needsUpdate = true;
  }

  /** Slowly circles the car while the show plays (paused while the user drags). */
  setAutoRotate(on: boolean): void {
    this.autoRotate = on;
    this.updateAutoRotate();
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.updateAutoRotate();
  }

  private updateAutoRotate(): void {
    // Once it has turned, a resize shouldn't snap the camera back.
    if (this.autoRotate && this.playing && !this.dragging) {
      this.userMovedCamera = true;
      this.cameraTween = undefined;
    }
  }

  /**
   * Orbits the camera directly rather than through OrbitControls' own
   * auto-rotate, whose damping momentum kept the camera drifting after a
   * camera view was picked.
   */
  private tickSpin(dt: number): void {
    const target = this.autoRotate && this.playing && !this.dragging && !this.cameraTween ? AUTO_ROTATE_SPEED : 0;
    this.spin += (target - this.spin) * Math.min(1, dt * 2.5);
    if (Math.abs(this.spin) < 1e-4) {
      this.spin = 0;
      return;
    }
    this.invalidate();
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.applyAxisAngle(UP, this.spin * dt);
    this.camera.position.copy(this.controls.target).add(offset);
  }

  flyTo(preset: CameraPreset): void {
    this.spin = 0;
    this.userMovedCamera = true;
    this.cameraTween = { from: this.camera.position.clone(), to: this.presetPosition(preset), start: performance.now() };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.stage.dispose();
    this.timer.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /** Camera position looking at the car from a direction, just far enough to fit it. */
  private presetPosition(preset: CameraPreset): THREE.Vector3 {
    const dir = new THREE.Vector3(...preset.direction).normalize();
    const probe = this.camera.clone();
    const corner = new THREE.Vector3();
    const { halfLength, height, halfWidth } = this.bounds;
    let distance = 10;
    // Measure how much of the screen the car's box fills, then scale the distance.
    for (let i = 0; i < 3; i++) {
      probe.position.copy(dir).multiplyScalar(distance).add(this.target);
      probe.lookAt(this.target);
      probe.updateMatrixWorld();
      let extent = 0;
      for (const x of [-halfLength, halfLength]) {
        for (const y of [0, height]) {
          for (const z of [-halfWidth, halfWidth]) {
            corner.set(x, y, z).project(probe);
            extent = Math.max(extent, Math.abs(corner.x), Math.abs(corner.y));
          }
        }
      }
      distance *= extent / 0.94;
    }
    return dir.multiplyScalar(Math.min(distance, this.controls.maxDistance)).add(this.target);
  }

  private tickCamera(): void {
    if (!this.cameraTween) return;
    this.invalidate();
    const t = Math.min(1, (performance.now() - this.cameraTween.start) / 700);
    const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    this.camera.position.lerpVectors(this.cameraTween.from, this.cameraTween.to, e);
    this.controls.target.lerp(this.target, e);
    if (t === 1) this.cameraTween = undefined;
  }

  private level(id: string): number {
    return this.sim?.levels.get(id)?.[this.frame] ?? 0;
  }

  private applyFrame(): void {
    this.invalidate();
    for (const part of this.lights) {
      let level = 0;
      for (const id of part.ids) level = Math.max(level, this.level(id));
      part.material.emissive.copy(part.color);
      part.material.emissiveIntensity = level * part.gain;
    }
    for (const bar of this.bars) {
      bar.pixels.forEach((ids, i) => {
        let level = 0;
        for (const id of ids) level = Math.max(level, this.level(id));
        bar.levels[i] = level;
      });
    }
    for (const beam of this.beams) {
      let level = 0;
      for (const id of beam.ids) level = Math.max(level, this.level(id));
      beam.light.intensity = level * beam.max;
    }
    for (const c of this.closures) {
      const track = this.sim?.closures.get(c.id);
      c.apply(track?.position[this.frame] ?? (c.id.endsWith('Mirror') ? 1 : 0), !!track?.dancing[this.frame], this.timeS);
    }
    const r = this.level('centerFrontDisplayRed');
    const g = this.level('centerFrontDisplayGreen');
    const b = this.level('centerFrontDisplayBlue');
    this.m.display.emissive.setRGB(r, g, b);
    this.m.display.emissiveIntensity = 2.5;
    this.cabinLight.color.setRGB(r, g, b);
    this.cabinLight.intensity = Math.max(r, g, b) * (this.bounds.cabinGain ?? 6);
  }
}

/**
 * Lights a mesh as separate LEDs: each fragment finds its LED by position
 * along local z and takes that LED's level, with a dark seam between LEDs so
 * a busy pattern on a dense bar still reads pixel by pixel.
 */
function ledStrip(material: THREE.MeshStandardMaterial, levels: Float32Array, from: number, to: number, color: THREE.Color, gain: number): void {
  material.emissive.copy(color);
  material.emissiveIntensity = gain;
  material.customProgramCacheKey = () => `led:${levels.length}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.ledLevels = { value: levels };
    shader.uniforms.ledRange = { value: new THREE.Vector2(from, to) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vLedZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLedZ = position.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vLedZ;\nuniform float ledLevels[${levels.length}];\nuniform vec2 ledRange;`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float ledT = clamp( ( vLedZ - ledRange.x ) / ( ledRange.y - ledRange.x ), 0.0, 0.99999 ) * ${levels.length}.0;
        float ledF = fract( ledT );
        float ledSeam = smoothstep( 0.0, 0.16, ledF ) * smoothstep( 1.0, 0.84, ledF );
        totalEmissiveRadiance *= ledLevels[ int( ledT ) ] * mix( 0.12, 1.0, ledSeam );`,
      );
  };
  material.needsUpdate = true;
}

/**
 * Recolors Tesla's paint bake. Where the texture is red (paint), its
 * brightness becomes shading under the material color; everything else in
 * the texture (trim, rubber, badges) keeps its own color.
 */
function paintFromBake(material: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  material.userData.paintScale = 1;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.paintScale = { get value() { return material.userData.paintScale as number; } };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float paintScale;')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 bake = texture2D( map, vMapUv );
          float paintMask = clamp( ( bake.r - max( bake.g, bake.b ) ) / max( bake.r, 1e-3 ) * 1.6, 0.0, 1.0 );
          float shade = clamp( bake.r * paintScale, 0.0, 1.0 );
          diffuseColor.rgb = mix( bake.rgb, diffuseColor.rgb * shade, paintMask );
        #endif`,
      );
  };
  return material;
}
