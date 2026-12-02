import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Camera, FlipHorizontal2, Redo2, RotateCcw, RotateCw, Trash2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { assetUrl, isAsset, uid, type Component, type ModelMaterial, type ModelSnapshot } from './domain';
import { base64ToBytes } from './assets';
import { loadModel, modelScene, snapshotModel, tuneModel, turnModel, type LoadedModel } from './modelScene';
import type { Quaternion } from './modelMath';
import { componentZip, downloadZip } from './portable';
import { ColorField, Field, Modal, NumberField } from './ui';
import { SearchSelect } from './SearchSelect';
import './modelDesigner.css';

type Axis = 'x' | 'y' | 'z';
const AXES: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
/** The view a model opens at: turned a little, and looked at from a little above. */
const DEFAULT_VIEW = new THREE.Quaternion().setFromEuler(new THREE.Euler(25 * Math.PI / 180, -35 * Math.PI / 180, 0, 'XYZ'));
const SIZES = [512, 1024, 2048];
/** Holding Ctrl (⌘ on a Mac) snaps the rings' turns to 15°, Shift to 1°. */
const SNAP = { coarse: 15, fine: 1 };
/**
 * The gizmo's size: its axis rings fill about 60% of the view and its outer (view) ring 90%. Its turns go 20 / (the
 * camera's distance) radians per unit dragged, so the camera sits CAMERA × the view's half-height away: a drag across
 * half the view turns about 75°, however large the model.
 */
const GIZMO = 2.4, CAMERA = 15;
/** A view of the model: its turn and zoom. The viewer keeps the last HISTORY views to undo. */
type ViewState = { rotation: Quaternion; zoom: number };
const HISTORY = 100;
const sameView = (a: ViewState, b: ViewState) => a.zoom === b.zoom && a.rotation.every((value, index) => Math.abs(value - b.rotation[index]) < 1e-9);

/** The mesh's OBJ text: imported, or read from its web address (an OBJ file, or a Unity asset bundle whose meshes it reads). */
async function meshText(component: Component): Promise<string> {
  if (component.asset) return new TextDecoder().decode(base64ToBytes(component.asset.data));
  if (!component.model?.url) throw new Error('This model has no mesh.');
  const response = await fetch(component.model.url);
  if (!response.ok) throw new Error(`Its mesh couldn't be read (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 8)) === 'UnityFS\0') {
    const { unityModel } = await import('./unityModel');
    return unityModel(bytes, { pictures: false }).obj;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * A model in the designer: its mesh in 3D, turned with a rotation gizmo (rings about its own or the view's axes, an outer
 * ring about the line of sight, and a ball inside to turn it freely; Ctrl and Shift snap), by its angles, or by quarter and
 * half turns about each axis, and zoomed with the wheel, with an undo and redo of its own for those; its materials'
 * colour, texture, roughness, metalness and opacity; and its snapshots, pictures of it as turned now (transparent around
 * it) that image layers show.
 */
export function ModelDesigner({ component, components, onChange, onDelete, notify }: {
  component: Component; components: Component[]; onChange: (component: Component) => Promise<boolean>;
  onDelete: () => Promise<void>; notify: (message: string, error?: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mesh, setMesh] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [model, setModel] = useState<LoadedModel>();
  const rotation = useRef(DEFAULT_VIEW.clone());
  const [zoom, setZoom] = useState(1);
  const [frame, redraw] = useState(0);
  // The view's own undo and redo (turns and zoom; not the project's): the views before and after the current one.
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  const history = useRef<{ past: ViewState[]; future: ViewState[]; wheel: number }>({ past: [], future: [], wheel: 0 });
  const viewNow = (): ViewState => ({ rotation: rotation.current.toArray() as Quaternion, zoom: zoomNow.current });
  /** Remembers `before` (the view now, by default) for undo, unless nothing changed since. */
  const remember = (before = viewNow()) => {
    const { past } = history.current, last = past.at(-1);
    if (last && sameView(last, before)) return;
    past.push(before);
    if (past.length > HISTORY) past.shift();
    history.current.future = [];
  };
  const showView = (next: ViewState) => { rotation.current.fromArray(next.rotation); setZoom(next.zoom); zoomNow.current = next.zoom; redraw(value => value + 1); };
  /** Changes the view, remembering the one before for undo. */
  const changeView = (next: Partial<ViewState>) => {
    const before = viewNow(), after = { ...before, ...next };
    if (sameView(before, after)) return;
    remember(before);
    showView(after);
  };
  const step = (back: boolean) => {
    const { past, future } = history.current;
    const next = (back ? past : future).pop();
    if (!next) return;
    (back ? future : past).push(viewNow());
    showView(next);
  };
  /** The gizmo's rings: about the model's own axes (they turn with it) or the view's. */
  const [space, setSpace] = useState<'local' | 'world'>('local');
  const [snapping, setSnapping] = useState<keyof typeof SNAP>();
  const settings = component.model ?? { materials: [], snapshots: [] };
  const texture = useCallback((reference: string) => {
    const chosen = components.find(item => item.id === reference && item.kind === 'texture');
    return chosen ? assetUrl(chosen) : /^https?:\/\//i.test(reference) ? reference : undefined;
  }, [components]);

  useEffect(() => {
    let live = true;
    setProblem(undefined);
    meshText(component).then(text => { if (live) setMesh(text); }, error => { if (live) setProblem(error instanceof Error ? error.message : String(error)); });
    return () => { live = false; };
  }, [component.asset, component.model?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // The model, rebuilt when its materials change.
  const materialsKey = JSON.stringify(settings.materials);
  useEffect(() => {
    if (!mesh) return;
    let live = true, loaded: LoadedModel | undefined;
    loadModel(mesh, settings.materials, texture).then(result => { loaded = result; if (live) setModel(result); else result.dispose(); },
      error => { if (live) setProblem(`The mesh couldn't be read: ${error instanceof Error ? error.message : String(error)}`); });
    return () => { live = false; loaded?.dispose(); };
  }, [mesh, materialsKey, texture]); // eslint-disable-line react-hooks/exhaustive-deps

  // The viewer: drawn whenever the model, its turn, the zoom or the canvas size changes.
  const radius = useMemo(() => {
    if (!model) return 1;
    turnModel(model, [0, 0, 0, 1]);
    return Math.max(1e-6, new THREE.Box3().setFromObject(model.pivot).getBoundingSphere(new THREE.Sphere()).radius);
  }, [model]);
  const view = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera; gizmo: TransformControls }>(undefined);
  useEffect(() => {
    const element = canvas.current;
    if (!element || !model) return;
    const renderer = new THREE.WebGLRenderer({ canvas: element, alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    const { scene, camera } = modelScene(model);
    // The rotation gizmo turns the model's pivot; the turn is read back from it.
    const gizmo = new TransformControls(camera, element);
    gizmo.setMode('rotate');
    gizmo.setSize(GIZMO);
    gizmo.attach(model.pivot);
    const helper = gizmo.getHelper();
    scene.add(helper);
    gizmo.addEventListener('objectChange', () => { rotation.current.copy(model.pivot.quaternion); });
    // A drag with the gizmo is one step to undo.
    let before: ViewState | undefined;
    gizmo.addEventListener('mouseDown', () => { before = viewNow(); });
    gizmo.addEventListener('mouseUp', () => { if (before && !sameView(before, viewNow())) remember(before); before = undefined; redraw(value => value + 1); });
    gizmo.addEventListener('change', () => {
      element.style.cursor = gizmo.dragging ? 'grabbing' : gizmo.axis ? 'grab' : '';
      redraw(value => value + 1);
    });
    view.current = { renderer, scene, camera, gizmo };
    const observer = new ResizeObserver(() => redraw(value => value + 1));
    observer.observe(element);
    redraw(value => value + 1);
    return () => {
      observer.disconnect(); gizmo.detach(); gizmo.dispose(); scene.remove(helper, model.pivot); renderer.dispose(); view.current = undefined;
      element.style.cursor = '';
    };
  }, [model]);
  useEffect(() => { view.current?.gizmo.setSpace(space); redraw(value => value + 1); }, [space, model]);
  // Ctrl (or ⌘) snaps the gizmo's turns to 15°, Shift to 1°, while held.
  useEffect(() => {
    const update = (event: KeyboardEvent | FocusEvent) => {
      const keys = event instanceof KeyboardEvent ? event : undefined;
      const next = keys?.ctrlKey || keys?.metaKey ? 'coarse' : keys?.shiftKey ? 'fine' : undefined;
      setSnapping(next);
      view.current?.gizmo.setRotationSnap(next ? SNAP[next] * Math.PI / 180 : null);
    };
    // Ctrl/⌘+Z undoes a view change, Ctrl/⌘+Shift+Z and Ctrl+Y redo it (outside text fields and dialogs).
    const keys = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase(), command = event.ctrlKey || event.metaKey;
      const redoing = key === 'y' && !event.shiftKey || key === 'z' && event.shiftKey;
      if (!command || event.altKey || event.defaultPrevented || event.isComposing || !(key === 'z' || redoing)) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"]')) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      steps.current(!redoing);
    };
    window.addEventListener('keydown', update);
    window.addEventListener('keydown', keys);
    window.addEventListener('keyup', update);
    window.addEventListener('blur', update);
    return () => {
      window.removeEventListener('keydown', update); window.removeEventListener('keydown', keys);
      window.removeEventListener('keyup', update); window.removeEventListener('blur', update);
    };
  }, []);
  useEffect(() => {
    const current = view.current, element = canvas.current;
    if (!current || !model || !element) return;
    const width = element.clientWidth || 1, height = element.clientHeight || 1;
    current.renderer.setSize(width, height, false);
    const half = radius * 1.15 / zoom, aspect = width / height;
    Object.assign(current.camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, near: 0.01, far: half * CAMERA + radius * 4 + 10 });
    current.camera.position.set(0, 0, half * CAMERA);
    current.camera.updateProjectionMatrix();
    current.camera.updateMatrixWorld();
    turnModel(model, rotation.current.toArray() as Quaternion);
    current.renderer.render(current.scene, current.camera);
  }, [frame, model, zoom, radius]);

  // Fields being scrubbed or typed show on the model at once, without a view step or a save until they're set.
  const previewTurn = (next: THREE.Quaternion | undefined) => {
    const current = view.current;
    if (!current || !model) return;
    turnModel(model, (next ?? rotation.current).toArray() as Quaternion);
    current.renderer.render(current.scene, current.camera);
  };
  const previewMaterials = (materials: ModelMaterial[] | undefined) => {
    if (!model) return;
    tuneModel(model, materials ?? settings.materials);
    redraw(value => value + 1);
  };
  const turn = (axis: Axis, degrees: number) => changeView({

    rotation: new THREE.Quaternion().setFromAxisAngle(AXES[axis], degrees * Math.PI / 180).multiply(rotation.current).normalize().toArray() as Quaternion });
  const zoomTo = (value: number) => changeView({ zoom: Math.min(20, Math.max(0.05, value)) });
  const steps = useRef(step);
  steps.current = step;
  const { past, future } = history.current;
  const viewer = <div className="model-viewer">
    {problem ? <p className="model-problem" role="alert">{problem}</p> : !model && <p className="model-loading">Loading the mesh…</p>}
    <canvas ref={canvas} aria-label={`3D view of ${component.name}: drag its rings to turn it, scroll to zoom`} role="img"
      onWheel={event => {
        // A run of wheel turns (no pause over half a second) is one step to undo.
        const now = Date.now();
        if (now - history.current.wheel > 500) remember();
        history.current.wheel = now;
        const next = Math.min(20, Math.max(0.05, zoomNow.current * Math.exp(-event.deltaY * 0.001)));
        zoomNow.current = next;
        setZoom(next);
      }} />
    <div className="model-toolbar" role="toolbar" aria-label="Turn the model">
      <span className="model-axis">
        <button className="icon-button" aria-label="Undo view change" title="Undo the last turn or zoom (Ctrl+Z)" disabled={!past.length} onClick={() => step(true)}><Undo2 size={14} /></button>
        <button className="icon-button" aria-label="Redo view change" title="Redo (Ctrl+Shift+Z or Ctrl+Y)" disabled={!future.length} onClick={() => step(false)}><Redo2 size={14} /></button>
      </span>
      {(['x', 'y', 'z'] as const).map(axis => <span key={axis} className="model-axis">
        <button className="icon-button" aria-label={`Turn about ${axis.toUpperCase()} by −90°`} title={`Turn about ${axis.toUpperCase()} by −90°`} onClick={() => turn(axis, -90)}><RotateCcw size={14} /></button>
        <strong>{axis.toUpperCase()}</strong>
        <button className="icon-button" aria-label={`Turn about ${axis.toUpperCase()} by 90°`} title={`Turn about ${axis.toUpperCase()} by 90°`} onClick={() => turn(axis, 90)}><RotateCw size={14} /></button>
        <button className="icon-button" aria-label={`Flip about ${axis.toUpperCase()}`} title={`Flip it over about ${axis.toUpperCase()} (a half turn)`} onClick={() => turn(axis, 180)}><FlipHorizontal2 size={14} /></button>
      </span>)}
      <button className="button" onClick={() => changeView({ rotation: DEFAULT_VIEW.toArray() as Quaternion, zoom: 1 })}>Reset view</button>
      <button className="icon-button" aria-label="Zoom out" title="Zoom out" onClick={() => zoomTo(zoom / 1.25)}><ZoomOut size={15} /></button>
      <button className="icon-button" aria-label="Zoom in" title="Zoom in" onClick={() => zoomTo(zoom * 1.25)}><ZoomIn size={15} /></button>
    </div>
  </div>;

  const save = (patch: Partial<NonNullable<Component['model']>>) => onChange({ ...component, model: { ...settings, ...patch } });
  return <section className="model-designer">
    {viewer}
    <aside className="model-panel inspector" aria-label="Model settings">
      <ModelName component={component} components={components} onChange={onChange} />
      <p className="subtle">{component.asset ? `${component.asset.name} · OBJ` : component.model?.url}{model ? ` · ${model.vertices.toLocaleString('en-US')} vertices` : ''}</p>
      <Turning rotation={rotation.current} space={space} snapping={snapping} onSpace={setSpace}
        onChange={next => changeView({ rotation: next.toArray() as Quaternion })} onPreview={previewTurn} />
      <Snapshots component={component} model={model} mesh={mesh} texture={texture} rotation={rotation} zoom={zoom} notify={notify}
        onShow={snapshot => changeView({ rotation: snapshot.rotation, zoom: snapshot.zoom ?? 1 })}
        onSave={snapshots => save({ snapshots })} />
      <Materials names={model?.materials ?? []} materials={settings.materials} components={components} onSave={materials => save({ materials })} onPreview={previewMaterials} />
      <ModelActions component={component} components={components} onDelete={onDelete} notify={notify} />
    </aside>
  </section>;
}

/**
 * The model's turn as angles in degrees (about X, then Y, then Z: three.js's XYZ order, as Blender's XYZ Euler), and the
 * gizmo's axes. Typing an angle keeps the other two.
 */
function Turning({ rotation, space, snapping, onSpace, onChange, onPreview }: {
  rotation: THREE.Quaternion; space: 'local' | 'world'; snapping?: keyof typeof SNAP;
  onSpace: (space: 'local' | 'world') => void; onChange: (rotation: THREE.Quaternion) => void;
  /** The turn an angle being scrubbed or typed would give, shown before it's set; undefined once it is. */
  onPreview?: (rotation: THREE.Quaternion | undefined) => void;
}) {
  const euler = new THREE.Euler().setFromQuaternion(rotation, 'XYZ');
  const angles = [euler.x, euler.y, euler.z].map(radians => THREE.MathUtils.radToDeg(radians));
  const turned = (index: number, degrees: number) => {
    const next = angles.map((value, n) => THREE.MathUtils.degToRad(n === index ? degrees : value));
    return new THREE.Quaternion().setFromEuler(new THREE.Euler(next[0], next[1], next[2], 'XYZ'));
  };
  const set = (index: number, degrees: number) => onChange(turned(index, degrees));
  return <div className="inspector-section">
    <h3>Turn</h3>
    <div className="model-angles">
      {(['X', 'Y', 'Z'] as const).map((axis, index) => <NumberField key={axis} deferred label={`${axis} angle (°)`} value={Math.round(angles[index] * 10) / 10 || 0}
        min={-360} max={360} step={1} onChange={degrees => set(index, degrees)} onPreview={degrees => onPreview?.(degrees === undefined ? undefined : turned(index, degrees))} />)}
    </div>
    <div className="model-gizmo-space">
      <span id="model-gizmo-axes">Rings turn about</span>
      <div className="ui-scale-presets" role="radiogroup" aria-labelledby="model-gizmo-axes">
        {([['local', 'Model axes'], ['world', 'View axes']] as const).map(([value, label]) => <button key={value} type="button" role="radio"
          aria-checked={space === value} className={space === value ? 'active' : ''} onClick={() => onSpace(value)}>{label}</button>)}
      </div>
    </div>
    <p className="help-text">Drag a ring to turn the model about its axis (X red, Y green, Z blue), the outer ring to turn it on the screen, or
      the middle to turn it freely. Hold <kbd>Ctrl</kbd> (<kbd>⌘</kbd> on a Mac) to snap to {SNAP.coarse}°, <kbd>Shift</kbd> for {SNAP.fine}° steps.
      {snapping && <strong className="model-snapping" role="status"> Snapping to {SNAP[snapping]}°.</strong>}</p>
  </div>;
}

/** The asset name (unique across textures, fonts and models, since bindings pick assets by name). */
function ModelName({ component, components, onChange }: { component: Component; components: Component[]; onChange: (component: Component) => Promise<boolean> }) {
  const [name, setName] = useState(component.name);
  useEffect(() => setName(component.name), [component.name]);
  const clash = components.find(other => other.id !== component.id && isAsset(other) && other.name.trim().toLowerCase() === name.trim().toLowerCase());
  const commit = () => { const next = name.trim(); if (!next || clash) setName(component.name); else if (next !== component.name) void onChange({ ...component, name: next }); };
  return <Field label="Model name" hint={clash ? `“${clash.name}” already uses this name.` : 'Unique across textures, fonts and models.'}>
    <input maxLength={100} value={name} aria-invalid={!!clash} onChange={event => setName(event.target.value)} onBlur={commit}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); else if (event.key === 'Escape') setName(component.name); }} />
  </Field>;
}

/** Snapshots: take one of the model as turned now (or retake one by its name), show, rename or delete them. */
function Snapshots({ component, model, mesh, texture, rotation, zoom, notify, onShow, onSave }: {
  component: Component; model?: LoadedModel; mesh?: string; texture: (reference: string) => string | undefined;
  rotation: { current: THREE.Quaternion }; zoom: number; notify: (message: string, error?: boolean) => void;
  onShow: (snapshot: ModelSnapshot) => void; onSave: (snapshots: ModelSnapshot[]) => Promise<boolean>;
}) {
  const snapshots = component.model?.snapshots ?? [];
  const [name, setName] = useState('');
  const [size, setSize] = useState(1024);
  const [busy, setBusy] = useState(false);
  const next = name.trim() || `View ${snapshots.length + 1}`;
  const existing = snapshots.find(snapshot => snapshot.name.trim().toLowerCase() === next.toLowerCase());
  const take = async () => {
    if (!mesh || !model) return;
    setBusy(true);
    let copy: LoadedModel | undefined;
    try {
      // A copy of the model draws the snapshot, so the viewer keeps its own.
      copy = await loadModel(mesh, component.model?.materials ?? [], texture);
      const picture = snapshotModel(copy, rotation.current.toArray() as Quaternion, size, 'image/png');
      const snapshot: ModelSnapshot = { id: existing?.id ?? uid('snapshot'), name: existing?.name ?? next, ...picture, rotation: rotation.current.toArray() as Quaternion, zoom };
      if (await onSave(existing ? snapshots.map(item => item.id === existing.id ? snapshot : item) : [...snapshots, snapshot])) {
        notify(existing ? `Retook the snapshot “${snapshot.name}”: image layers showing it show the new one.` : `Saved the snapshot “${snapshot.name}” (${picture.width} × ${picture.height}).`);
        setName('');
      }
    } catch (error) { notify(`The snapshot couldn't be taken: ${error instanceof Error ? error.message : String(error)}`, true); }
    finally { copy?.dispose(); setBusy(false); }
  };
  return <div className="inspector-section">
    <h3>Snapshots</h3>
    <p className="help-text">A snapshot is a picture of the model as turned now, framed tightly, with a transparent background. Image layers show it: choose this model as their picture, and the snapshot by its name (or a binding such as <code>{'{{pose}}'}</code>).</p>
    <div className="model-snapshot-form">
      <Field label="Name"><input maxLength={100} value={name} placeholder={next} onChange={event => setName(event.target.value)} /></Field>
      <Field label="Size (longer side)"><select value={size} onChange={event => setSize(Number(event.target.value))}>{SIZES.map(value => <option key={value} value={value}>{value} px</option>)}</select></Field>
    </div>
    <button className="button primary" disabled={!model || busy || snapshots.length >= 50 && !existing} onClick={() => void take()}>
      <Camera size={15} /> {existing ? `Retake “${existing.name}”` : 'Save snapshot'}</button>
    <ul className="model-snapshots">{snapshots.map(snapshot => <SnapshotRow key={snapshot.id} snapshot={snapshot} snapshots={snapshots} onShow={() => onShow(snapshot)}
      onRename={name => onSave(snapshots.map(item => item.id === snapshot.id ? { ...item, name } : item))}
      onDelete={() => onSave(snapshots.filter(item => item.id !== snapshot.id))} />)}</ul>
  </div>;
}

function SnapshotRow({ snapshot, snapshots, onShow, onRename, onDelete }: {
  snapshot: ModelSnapshot; snapshots: ModelSnapshot[]; onShow: () => void; onRename: (name: string) => Promise<boolean>; onDelete: () => Promise<boolean>;
}) {
  const [name, setName] = useState(snapshot.name);
  useEffect(() => setName(snapshot.name), [snapshot.name]);
  const clash = snapshots.some(other => other.id !== snapshot.id && other.name.trim().toLowerCase() === name.trim().toLowerCase());
  return <li>
    <button className="model-snapshot-thumb" title="Turn the model to this snapshot's view" aria-label={`Show the view of ${snapshot.name}`} onClick={onShow}>
      <img src={`data:${snapshot.mime ?? 'image/png'};base64,${snapshot.data}`} alt="" /></button>
    <span><input aria-label={`Name of snapshot ${snapshot.name}`} maxLength={100} value={name} aria-invalid={clash} onChange={event => setName(event.target.value)}
      onBlur={() => { const next = name.trim(); if (!next || clash) setName(snapshot.name); else if (next !== snapshot.name) void onRename(next); }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      <small>{snapshot.width} × {snapshot.height}</small></span>
    <button className="icon-button danger" aria-label={`Delete snapshot ${snapshot.name}`} title="Delete" onClick={() => void onDelete()}><Trash2 size={14} /></button>
  </li>;
}

/** The mesh's materials: colour (multiplied with the texture), texture, roughness, metalness and opacity. */
function Materials({ names, materials, components, onSave, onPreview }: {
  names: string[]; materials: ModelMaterial[]; components: Component[]; onSave: (materials: ModelMaterial[]) => Promise<boolean>;
  /** The materials as a colour or slider being changed would leave them, shown before they're saved; undefined once saved. */
  onPreview?: (materials: ModelMaterial[] | undefined) => void;
}) {
  const shown = names.length ? names : [''];
  const textures = components.filter(item => item.kind === 'texture' && item.asset?.mime.startsWith('image/'));
  // A material without settings of its own looks as the settings for all of them ('') say.
  const of = (name: string): ModelMaterial => materials.find(item => item.name === name) ?? { ...materials.find(item => item.name === ''), name };
  // Materials whose texture is being given by web address (saved once one is typed).
  const [addressing, setAddressing] = useState<string[]>([]);
  const set = (name: string, patch: Partial<ModelMaterial>) => {
    const next = { ...of(name), ...patch };
    void onSave([...materials.filter(item => item.name !== name), next]);
  };
  const preview = <V,>(name: string, patch: (value: V) => Partial<ModelMaterial>) => (value: V | undefined) =>
    onPreview?.(value === undefined ? undefined : [...materials.filter(item => item.name !== name), { ...of(name), ...patch(value) }]);
  return <div className="inspector-section">
    <h3>Materials</h3>
    {shown.map(name => {
      const material = of(name), chosen = material.texture && textures.find(item => item.id === material.texture);
      return <details key={name || 'all'} className="model-material" open={shown.length === 1}>
        <summary>{name || 'Material'}</summary>
        <ColorField deferred alpha={false} label="Colour" value={material.color ?? (material.texture ? '#ffffff' : '#d4d8cc')} onChange={color => set(name, { color })}
          onPreview={preview(name, (color: string) => ({ color }))} />
        <SearchSelect label="Texture" value={chosen ? chosen.id : material.texture || addressing.includes(name) ? 'url' : ''} placeholder="None"
          options={[{ value: '', label: 'None' }, ...textures.map(item => ({ value: item.id, label: item.name })), { value: 'url', label: 'Web address…' }]}
          onChange={value => {
            setAddressing(list => value === 'url' ? [...list, name] : list.filter(item => item !== name));
            if (value !== 'url') set(name, { texture: value || undefined });
          }} />
        {(addressing.includes(name) || material.texture && !chosen) && <Field label="Texture address" hint="A picture's https:// address; its host must let other sites use it.">
          <input defaultValue={chosen ? '' : material.texture ?? ''} placeholder="https://…" onBlur={event => { const value = event.target.value.trim(); if (value !== (material.texture ?? '')) set(name, { texture: value || undefined }); }} /></Field>}
        <div className="field-grid">
          <NumberField deferred label="Roughness" value={material.roughness ?? 0.6} min={0} max={1} step={0.05} onChange={roughness => set(name, { roughness })} onPreview={preview(name, (roughness: number) => ({ roughness }))} />
          <NumberField deferred label="Metalness" value={material.metalness ?? 0} min={0} max={1} step={0.05} onChange={metalness => set(name, { metalness })} onPreview={preview(name, (metalness: number) => ({ metalness }))} />
          <NumberField deferred label="Opacity" value={material.opacity ?? 1} min={0} max={1} step={0.05} onChange={opacity => set(name, { opacity })} onPreview={preview(name, (opacity: number) => ({ opacity }))} />
        </div>
      </details>;
    })}
  </div>;
}

function ModelActions({ component, components, onDelete, notify }: { component: Component; components: Component[]; onDelete: () => Promise<void>; notify: (message: string, error?: boolean) => void }) {
  const [deleting, setDeleting] = useState(false);
  return <div className="button-row">
    <button className="button" onClick={() => {
      try { downloadZip(`${component.name}.component.zip`, componentZip(component, components)); }
      catch (error) { notify(`Export failed: ${String(error)}`, true); }
    }}>Export model</button>
    <button className="button danger" onClick={() => setDeleting(true)}>Delete model</button>
    {deleting && <Modal title={`Delete ${component.name}?`} subtitle="This deletes the mesh and its snapshots. Image layers showing them become empty." onClose={() => setDeleting(false)}>
      <div className="modal-actions"><button className="button" onClick={() => setDeleting(false)}>Cancel</button><button className="button danger" onClick={() => void onDelete()}>Delete model</button></div>
    </Modal>}
  </div>;
}
