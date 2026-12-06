import { Maximize2, Minimize2, Mountain, Rotate3d } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Simulation } from '../core/simulate';
import type { VehicleProfile } from '../core/vehicles';
import { CAMERA_PRESETS, CarScene } from './car/CarScene';
import { isStageId, STAGES, type StageId } from './car/stages';
import { Menu } from './Menu';
import { glbFileFor, loadGlbAsset, type GlbAsset } from './car/glbAssets';
import { loadTeslaAsset, teslaMeshFor, type TeslaAsset, type TeslaMeshModel } from './car/teslaAssets';
import type { CarLook } from './carLook';
import { LightMap } from './LightMap';
import type { Playback } from './playback';
import { store, stored, storedFlag } from './storage';


type ModelState = { model: string; progress: number; asset?: TeslaAsset | GlbAsset; failed?: boolean };

interface Props {
  sim: Simulation | undefined;
  vehicle: VehicleProfile;
  playback: Playback;
  look: CarLook;
  /** Hands the 3D scene up, for channel previews in the composer. */
  onScene?: (scene: CarScene | undefined) => void;
  /** The start screen's demo: always circling, no editing chrome. */
  demo?: boolean;
  /** Just the car, filling the window. */
  theater?: boolean;
  onTheater?: (on: boolean) => void;
}

export function CarView({ sim, vehicle, playback, look, onScene, demo, theater, onTheater }: Props) {
  const body = vehicle.body;
  const host = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<CarScene>();
  const [error, setError] = useState<string>();
  const [spin, setSpin] = useState(() => storedFlag('autoRotate', true));

  const [stage, setStage] = useState<StageId>(() => {
    const saved = stored('scene');
    return isStageId(saved) ? saved : 'lot';
  });
  useEffect(() => scene?.setStage(stage), [scene, stage]);
  const chooseStage = (id: StageId) => {
    setStage(id);
    store('scene', id);
  };

  useEffect(() => {
    scene?.setAutoRotate(spin || !!demo || !!theater);
  }, [scene, spin, demo, theater]);
  const chooseSpin = (on: boolean) => {
    setSpin(on);
    store('autoRotate', on ? '1' : '0');
  };

  useEffect(() => {
    if (!scene) return;
    const update = () => scene.setPlaying(playback.isPlaying);
    update();
    return playback.subscribeState(update);
  }, [scene, playback]);

  const { reflections, hex, finish } = look;
  useEffect(() => scene?.setReflections(reflections), [scene, reflections]);

  useEffect(() => {
    const el = host.current!;
    let s: CarScene;
    try {
      s = new CarScene(el, stage);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    setScene(s);
    onScene?.(s);
    // Lets automated browser checks inspect the scene during development.
    if (import.meta.env.DEV) (window as unknown as { __scene: CarScene }).__scene = s;
    return () => {
      onScene?.(undefined);
      s.dispose();
    };
    // The scene lives as long as the view.
  }, []);

  // A community model rigged for this car where we have one, else Tesla's own
  // 3D model (Model S, Cybertruck). The code-built body shows while it
  // downloads, and if it can't be loaded.
  const glbFile = glbFileFor(vehicle.id);
  const meshModel = glbFile ? `glb:${glbFile}` : teslaMeshFor(body);
  const [hq, setHq] = useState<ModelState>();
  useEffect(() => {
    if (!meshModel) return;
    let live = true;
    const model = meshModel;
    setHq({ model, progress: 0 });
    const onProgress = (progress: number) => live && setHq({ model, progress });
    const load: Promise<TeslaAsset | GlbAsset> = glbFile ? loadGlbAsset(glbFile, onProgress) : loadTeslaAsset(model as TeslaMeshModel, onProgress);
    load
      .then((asset) => live && setHq({ model, progress: 1, asset }))
      .catch((e: unknown) => {
        console.warn("Couldn't load the 3D model", e);
        if (live) setHq({ model, progress: 1, failed: true });
      });
    return () => {
      live = false;
    };
  }, [meshModel, glbFile]);
  const asset = meshModel && hq?.model === meshModel ? hq.asset : undefined;
  const loading = !!meshModel && hq?.model === meshModel && !hq.asset && !hq.failed;
  const credit = asset && 'kind' in asset ? asset.credit : undefined;

  useEffect(() => scene?.setBody(body, asset), [scene, body, asset]);

  useEffect(() => scene?.setPaint(hex, finish), [scene, hex, finish]);
  useEffect(() => scene?.setTrim(look.trim), [scene, look.trim]);

  useEffect(() => {
    if (!scene) return;
    scene.setSimulation(sim);
    return playback.subscribe((t) => scene.setTime(t));
  }, [scene, sim, playback]);

  return (
    <div className={`car-view${demo ? ' demo' : ''}`}>
      <div ref={host} className="car-canvas" />
      {error && <p className="pane-message">3D preview isn't available in this browser: {error}</p>}
      <div className="pane-badge">
        <span className="pane-badge-title">{vehicle.name}</span>
        <span>
          {loading ? (
            `Loading the 3D model… ${Math.round((hq?.progress ?? 0) * 100)}%`
          ) : asset && credit ? (
            <>
              3D model by{' '}
              <a href={credit.url} target="_blank" rel="noreferrer">
                {credit.author}
              </a>{' '}
              ·{' '}
              <a href={credit.licenseUrl} target="_blank" rel="noreferrer">
                {credit.license}
              </a>
            </>
          ) : asset ? (
            "Tesla's 3D model"
          ) : (
            'Stylized preview'
          )}
        </span>
      </div>
      {demo && <span className="demo-tag">Demo show · no sound</span>}
      {!demo && !theater && <LightMap scene={scene} sim={sim} playback={playback} vehicle={vehicle} />}
      <div className="camera-presets" role="group" aria-label="Camera views">
        {!demo && (
          <>
            <Menu
              className="scene-menu"
              plain
              align="left"
              ariaLabel="Scene"
              tip="Where the car stands"
              label={
                <>
                  <Mountain size={14} />
                  {STAGES.find((s) => s.id === stage)!.name}
                </>
              }
              sections={[{ label: 'Scene', items: STAGES.map((s) => ({ id: s.id, label: s.name, hint: s.hint, checked: s.id === stage, onSelect: () => chooseStage(s.id) })) }]}
            />
            <span className="preset-gap" />
          </>
        )}
        <button
          className={`icon-toggle${spin ? ' on' : ''}`}
          onClick={() => chooseSpin(!spin)}
          aria-pressed={spin}
          data-tip={spin ? 'The camera circles the car while the show plays' : 'Circle the car while the show plays'}
          data-tip-side="top"
        >
          <Rotate3d size={14} />
          Auto-rotate
        </button>
        <span className="preset-gap" />
        {CAMERA_PRESETS.map((p) => (
          <button
            key={p.name}
            onClick={() => {
              // Picking a view means "hold it here".
              chooseSpin(false);
              scene?.flyTo(p);
            }}
          >
            {p.name}
          </button>
        ))}
        {onTheater && (
          <>
            <span className="preset-gap" />
            <button className="icon-toggle" onClick={() => onTheater(!theater)} aria-pressed={!!theater} data-tip={theater ? 'Back to the editor (Esc)' : 'Watch full size (T)'} data-tip-side="top">
              {theater ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              {theater ? 'Exit' : 'Watch'}
            </button>
          </>
        )}
      </div>
      <p className="car-hint">Drag to rotate · scroll or pinch to zoom · right-drag to pan</p>
    </div>
  );
}
