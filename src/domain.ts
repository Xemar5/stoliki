import { z } from 'zod';
import { reorder } from './zOrder';
import { runCommand } from './scripting';
import { componentGridSchema, gridSchema, placedGrids, placedPointPosition, projectGrids, snapTarget, validateGrids } from './grids';
import { commonTags, describeFilter, filterFromTags, matchesTags, normalizeTags, sameFilter, tagFilterSchema, tagSchema, type TagFilter } from './tags';
import { withPivot } from './layerGeometry';
import { componentPivot, pieceBounds, repivotedPiece } from './pieceGeometry';
import { ACCESS_KINDS, appliesTo, applyScope, covers, groupCovers, scopeActive, scopeOf } from './access';
import { closePopups, POPUP_LIMIT, popupSchema, popupSettings, popupSettingsSchema, type Popup } from './popups';
import { applyComponentBindings, bindingSourceValue, bindingValue, bindsToLayer, bindsToSource, componentBindingsSchema, layerBindingsSchema, sourceOf, withoutVisibilityRule, type Binding } from './bindings';
import { flattenMemory, pieceMemoryFields } from './memoryFields';
import { cleanInput, fieldAt, fieldBinding, inputProblem, INPUT_ACCEPT_KEYS, MAX_INPUT_LENGTH } from './inputFields';
import { converterSchema, isBuiltInConverter } from './converters';
import { tooltipSchema } from './tooltips';
import { ancestorsOf, buildFamily, carryChildren, descendantsOf, emptiesFollowChildren, familyOf, followParents, followsOneOf, gatherFamilies, isInside, normalizeParents, partOf, type Family, type Pose } from './pieceFamilies';

const id = z.string().min(1).max(100);
/** A predefined part's key (see src/presets.ts). */
const presetKey = z.string().regex(/^[a-z][a-z0-9-]{0,59}$/);
const num = z.number().finite();
/** The smallest a piece can be scaled (imported pictures are often far larger than their pieces). */
export const MIN_PIECE_SCALE = 0.01;
export const MAX_PIECE_SCALE = 5;
/** The largest a component or layer can be, in pixels a side: room for any picture at its pixel size. */
export const MAX_SIZE = 100_000;
/** How far a layer's pivot may sit, in layer sizes: 0 to 1 is inside its box, beyond that a point beside it to turn about. */
export const PIVOT_LIMIT = 100;

/** The largest font size: big enough for titles on the largest components. */
export const MAX_FONT_SIZE = 10_000;
const color = z.string().max(80);
const MAX_NESTED_RENDER_NODES = 10_000;
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;
/**
 * The most components (imported assets included) a project holds. A room keeps its project as one JSON value, so what
 * bounds it is its size in bytes (the server's 16 MiB request limit, the 20 MiB of imported files); this only stops a
 * runaway import. Big mods (Kingdom Death's, say, with its models) need more than a few hundred.
 */
export const MAX_COMPONENTS = 2000;
export const assetSchema = z.object({
  name: z.string().min(1).max(200),
  /** Pictures and PDFs (texture components; image layers show a PDF's pages, see pdfPage), fonts and 3D meshes (models). */
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'font/ttf', 'font/otf', 'font/woff', 'font/woff2', 'model/obj']),
  data: z.string().min(4).max(Math.ceil(MAX_ASSET_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/).refine(value => value.length % 4 === 0, 'Invalid base64 asset.'),
});
/** How a model's mesh looks: one of its materials (by the mesh's name for it; '' for those without settings of their own). */
export const modelMaterialSchema = z.object({
  name: z.string().max(100),
  color: color.optional(),
  /** A texture component's id, or a picture's web address. */
  texture: z.string().max(2000).optional(),
  roughness: num.min(0).max(1).optional(),
  metalness: num.min(0).max(1).optional(),
  opacity: num.min(0).max(1).optional(),
});
export type ModelMaterial = z.infer<typeof modelMaterialSchema>;
/** A picture of a model as it was turned when taken, with a transparent background, for image layers to show. */
export const modelSnapshotSchema = z.object({
  id, name: z.string().trim().min(1).max(100),
  width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192),
  /** The picture (PNG, or WebP to keep imports small; both keep transparency), base64. */
  mime: z.enum(['image/png', 'image/webp']).default('image/png'),
  data: z.string().min(4).max(Math.ceil(MAX_ASSET_BYTES / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
  /** The model's turn: a quaternion (x, y, z, w), and how close the view was. */
  rotation: z.tuple([num, num, num, num]),
  zoom: num.min(0.05).max(20).optional(),
});
export type ModelSnapshot = z.infer<typeof modelSnapshotSchema>;
export const vectorPointSchema = z.object({
  x: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE), y: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE),
  inX: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE).default(0), inY: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE).default(0),
  outX: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE).default(0), outY: num.min(-2 * MAX_SIZE).max(2 * MAX_SIZE).default(0),
});
const nodeFields = z.object({
  id, parent: id.nullable(), name: z.string().max(100),
  type: z.enum(['frame', 'text', 'image', 'shape', 'compound', 'component', 'pivot']),
  x: num, y: num, width: num.min(1).max(MAX_SIZE), height: num.min(1).max(MAX_SIZE),
  text: z.string().max(10000), fill: color, color, fontSize: num.min(4).max(MAX_FONT_SIZE),
  font: z.string().max(100), radius: num.min(0).max(MAX_SIZE), rotation: num,
  layout: z.enum(['absolute', 'row', 'column']), gap: num.min(0).max(200),
  padding: num.min(0).max(200),
  /** Text alignment (justify applies to text only) or a frame's cross-axis child alignment. */
  align: z.enum(['start', 'center', 'end', 'justify']),
  widthMode: z.enum(['fixed', 'hug', 'fill']).default('fixed'),
  heightMode: z.enum(['fixed', 'hug', 'fill']).default('fixed'),
  wrap: z.boolean().default(false),
  paddingTop: num.min(0).max(200).optional(), paddingRight: num.min(0).max(200).optional(),
  paddingBottom: num.min(0).max(200).optional(), paddingLeft: num.min(0).max(200).optional(),
  marginTop: num.min(0).max(MAX_SIZE).optional(), marginRight: num.min(0).max(MAX_SIZE).optional(),
  marginBottom: num.min(0).max(MAX_SIZE).optional(), marginLeft: num.min(0).max(MAX_SIZE).optional(),
  opacity: num.min(0).max(1),
  shapeKind: z.enum(['rectangle', 'ellipse', 'polygon', 'star', 'path']).default('rectangle'),
  points: z.array(vectorPointSchema).max(128).default([]),
  pathClosed: z.boolean().default(true),
  sides: z.number().int().min(3).max(100).default(5),
  innerRadius: num.min(0.05).max(0.95).default(0.5),
  stroke: color.default('transparent'), strokeWidth: num.min(0).max(200).default(0),
  /**
   * Where a shape's stroke sits on its outline: centred on it (absent, as strokes always were), inside the shape or
   * outside it. Open paths have no inside, so they always centre theirs (see src/componentExtent.ts strokeAlignOf).
   */
  strokeAlign: z.enum(['center', 'inside', 'outside']).optional(),
  compoundOperation: z.enum(['union', 'subtract', 'intersect', 'exclude']).default('union'),
  componentId: id.optional(),
  nestedFit: z.enum(['stretch', 'contain', 'cover']).default('stretch'),
  dataSource: z.enum(['inherit', 'row', 'field']).default('inherit'),
  dataRow: z.number().int().min(0).max(9999).default(0),
  dataField: z.string().max(100).default(''),
  textureId: id.optional(), fontId: id.optional(),
  /** How an image layer places its picture before the optional placement below; defaults to `cover`. */
  imageFit: z.enum(['stretch', 'contain', 'cover', 'original', 'tile']).optional(),
  /** Picture placement inside an image layer (edited by double-clicking it), relative to the fitted picture. */
  imageOffsetX: num.min(-50 * MAX_SIZE).max(50 * MAX_SIZE).optional(), imageOffsetY: num.min(-50 * MAX_SIZE).max(50 * MAX_SIZE).optional(),
  imageScaleX: num.min(.01).max(100).optional(), imageScaleY: num.min(.01).max(100).optional(),
  imageRotation: num.min(-360).max(360).optional(),
  /** When an image layer's picture is a PDF: the page it shows, from 1 (a number or a binding such as {{page}}). */
  pdfPage: z.string().max(100).optional(),
  /** When an image layer's picture is a model: the snapshot it shows, by name (or a binding such as {{pose}}); the first by default. */
  snapshot: z.string().max(100).optional(),
  /** Typography for text layers; all optional so older saves stay valid. */
  fontWeight: z.number().int().min(100).max(900).optional(),
  italic: z.boolean().optional(),
  textDecoration: z.enum(['none', 'underline', 'line-through']).optional(),
  textTransform: z.enum(['none', 'uppercase', 'lowercase', 'capitalize']).optional(),
  /** Extra space between letters, in px. */
  letterSpacing: num.min(-50).max(200).optional(),
  /** Line height as a multiple of the font size. */
  lineHeight: num.min(.5).max(5).optional(),
  /** Where text sits vertically inside its box. */
  verticalAlign: z.enum(['start', 'center', 'end']).optional(),
  textStroke: color.optional(), textStrokeWidth: num.min(0).max(50).optional(),
  textShadow: color.optional(), textShadowX: num.min(-200).max(200).optional(), textShadowY: num.min(-200).max(200).optional(),
  textShadowBlur: num.min(0).max(200).optional(),
  visible: z.boolean().default(true),
  /** Deprecated: older saves' visibility rule, read as a Visible binding (bindings.visible; see withoutVisibilityRule). */
  visibilityField: z.string().max(10000).optional().describe('Deprecated: bind Visible instead (bindings.visible), e.g. { value: "{{art}}", converters: [{ name: "equals", args: ["fern"] }] }'),
  visibilityValue: z.string().max(10000).optional().describe('Deprecated: see visibilityField'),
  /**
   * The layer's pivot, as fractions of its size (0,0 top-left, 0.5,0.5 centre): X/Y place it, the layer turns about it
   * and grows around it (see src/layerGeometry.ts). Older saves have none and get the one that keeps them in place.
   */
  pivotX: num.min(-PIVOT_LIMIT).max(PIVOT_LIMIT).optional(), pivotY: num.min(-PIVOT_LIMIT).max(PIVOT_LIMIT).optional(),
  /** A text layer's font shrinks to fit its box, from `fontSize` down to `minFontSize` (8 when absent). */
  autoFontSize: z.boolean().optional(),
  minFontSize: num.min(4).max(MAX_FONT_SIZE).optional(),
  /**
   * Properties set from the component's data rather than the designer (see src/bindings.ts): text with {{column}}
   * placeholders run through converters. The layer's own values are the fallbacks.
   */
  bindings: layerBindingsSchema.optional(),
});
export const nodeSchema = nodeFields.transform(node => withoutVisibilityRule(withPivot(node)));
export type DesignNode = z.infer<typeof nodeSchema>;
/**
 * A rule a linked sheet's rows pass on Refresh: `keep` imports only the rows that match it, `skip` leaves those out. A
 * row is imported when it passes every rule. Values compare trimmed and case-insensitively (see src/sheetLinks.ts).
 */
export const sheetRowRuleSchema = z.object({
  action: z.enum(['keep', 'skip']),
  field: z.string().min(1).max(200),
  op: z.enum(['equals', 'notEquals', 'contains', 'empty', 'notEmpty']),
  value: z.string().max(1000).optional(),
});
export type SheetRowRule = z.infer<typeof sheetRowRuleSchema>;
/**
 * A spreadsheet on the web that a component's data rows come from (Google Sheets, an Excel file, or any CSV link; see
 * src/sheetLinks.ts). Only Refresh reads it, when someone asks: the rows it gave are kept in `csv`/`rows` like any data.
 */
export const sheetLinkSchema = z.object({
  url: z.string().min(1).max(2000).regex(/^https?:\/\/\S+$/i, 'Link a sheet by its web address (https://…).'),
  /** The tab (worksheet) to read, by name or Google gid; absent, the one in the link, or the first. */
  tab: z.string().max(200).optional(),
  rules: z.array(sheetRowRuleSchema).max(20).optional(),
  /** When the rows were last read from it (ms since 1970), and how many rows its rules left out then. */
  refreshedAt: z.number().int().min(0).optional(),
  skipped: z.number().int().min(0).optional(),
});
export type SheetLink = z.infer<typeof sheetLinkSchema>;
export const componentSchema = z.object({
  id, name: z.string().min(1).max(100), kind: z.enum(['card', 'token', 'board', 'dice', 'book', 'artwork', 'texture', 'font', 'button', 'input', 'popup', 'bag', 'model']),
  width: num.min(20).max(MAX_SIZE), height: num.min(20).max(MAX_SIZE), color,
  front: z.array(nodeSchema).max(300), back: z.array(nodeSchema).max(300),
  csv: z.string().max(1_000_000),
  rows: z.array(z.record(z.string(), z.string())).max(10000),
  /** The spreadsheet its rows are refreshed from, if linked to one. */
  sheet: sheetLinkSchema.optional(),
  flippable: z.boolean(), hand: z.boolean(), hideInHand: z.boolean(),
  stackable: z.boolean(), shufflable: z.boolean(),
  /** Legacy single stack tag, read as one more entry of `stackTags` (new edits leave it empty). */
  stackTag: z.string().max(100),
  /** Stack tags: a stack's filter decides by these which pieces may join it (see src/tags.ts). */
  stackTags: z.array(tagSchema).max(50).optional(),
  /** Show the corner preview when hovering its pieces even while they are locked (locked pieces have none otherwise). */
  previewWhenLocked: z.boolean().optional(),
  /**
   * Whether its faces clip what their layers draw to its box (Behavior → Clip content to bounds). Absent means they do,
   * as every component did before the setting existed, so older projects keep their look; new components are made with
   * `false`, which draws strokes and layers past the box and measures pieces by what they draw (src/componentExtent.ts).
   */
  clipContent: z.boolean().optional(),
  /** The popup its face-up pieces show next to the pointer while it rests on them (see src/tooltips.ts). */
  tooltip: tooltipSchema.optional(),
  /** Grid tags: each grid's filter decides by these whether the component's pieces snap to it (see src/grids.ts). */
  gridTags: z.array(tagSchema).max(50).optional(),
  /** Whether its pieces snap to grids at all (true when absent). */
  snapToGrid: z.boolean().optional(),
  /** Grids its pieces carry on the table, in its own coordinates and inside their bounds (see src/grids.ts). */
  grids: z.array(componentGridSchema).max(20).optional(),
  /**
   * Its pivot, as fractions of its size (0,0 top-left, 0.5,0.5 centre): the point its pieces' X/Y place (so the point
   * that lands on grid points) and that they turn and scale about (see src/pieceGeometry.ts). The centre when absent.
   */
  pivotX: num.min(-PIVOT_LIMIT).max(PIVOT_LIMIT).optional(), pivotY: num.min(-PIVOT_LIMIT).max(PIVOT_LIMIT).optional(),
  /** Degrees each Q/E press or rotate button turns its pieces (90 when absent). */
  rotationStep: z.number().int().min(1).max(180).optional(),
  /**
   * The global script function its pieces run: pressing a button piece, or Run on any selected piece. A popup runs it
   * when a player clicks one of its layers, with (popup, layer name, player).
   */
  action: z.string().max(100).optional(),
  /**
   * A bag's settings. An infinite bag always holds one copy of a piece (a component's variant, `row` from 0): taking it
   * leaves another (see normalizeBags).
   */
  bag: z.object({ infinite: z.object({ componentId: id, row: z.number().int().min(0).max(9999) }).optional() }).optional(),
  /** A model's settings (its mesh is its asset): how its materials look, and the snapshots image layers show. */
  model: z.object({
    /** Where the mesh (OBJ) is read from when it isn't imported: a web address that lets other sites read it. */
    url: z.string().max(2000).regex(/^https:\/\/\S+$/i, 'A model\'s web address must start with https://.').optional(),
    materials: z.array(modelMaterialSchema).max(50).default([]), snapshots: z.array(modelSnapshotSchema).max(50).default([]),
  }).optional(),
  /** A popup's placement and behaviour on screen (see src/popups.ts); defaults where absent. */
  popup: popupSettingsSchema.optional(),
  /** An input field's settings (see src/inputFields.ts): what it accepts, its placeholder, and how it applies. */
  input: z.object({
    placeholder: z.string().max(500).optional(),
    accept: z.enum(INPUT_ACCEPT_KEYS).optional(),
    characters: z.string().max(200).optional(), pattern: z.string().max(500).optional(),
    maxLength: z.number().int().min(1).max(MAX_INPUT_LENGTH).optional(),
    multiline: z.boolean().optional(), delayed: z.boolean().optional(), textLayer: id.optional(),
  }).optional(),
  /**
   * Where a linked (read-only) component comes from. A link without projectId names its project instead (as builds and
   * AI tools make them, not knowing the host's project ids): Stoliki finds the one project of that name when it refreshes
   * links, and keeps its id from then on (see src/projectLinks.ts).
   */
  source: z.object({ projectId: id.optional(), componentId: id, projectName: z.string().min(1).max(100) }).optional(),
  asset: assetSchema.optional(),
  /** The predefined part it was added as (see src/presets.ts), so adding presets again reuses it instead of a copy. */
  preset: presetKey.optional(),
  /**
   * Its own settings bound to data (see COMPONENT_BINDABLE_PROPERTIES in src/bindings.ts): each piece works them out
   * from its row, the scripts' memory and its own memory, and the table's rules use what they give for that piece
   * (see pieceComponent).
   */
  bindings: componentBindingsSchema.optional(),
});
export type Component = z.infer<typeof componentSchema>;
/** Components used through layers rather than on the table: textures, fonts and models (whose snapshots image layers show). */
export const isAsset = (component: Pick<Component, 'kind'>) => component.kind === 'texture' || component.kind === 'font' || component.kind === 'model';
/**
 * Whether its pieces can be on the table: not textures and fonts (used through layers), popups (shown by scripts) or
 * bags (on the table as bags, persistent stacks that show the bag; see addBag).
 */
export const isPlaceable = (component: Pick<Component, 'kind'>) => !isAsset(component) && component.kind !== 'popup' && component.kind !== 'bag';

/** Memory as binding fields, worked out once per memory value (the table replaces memory rather than changing it). */
const memoryFieldCache = new WeakMap<object, Record<string, string>>();
const noMemory = {};
export function memoryFieldsOf(memory: Memory | undefined): Record<string, string> {
  const key = memory ?? noMemory;
  let fields = memoryFieldCache.get(key);
  if (!fields) memoryFieldCache.set(key, fields = flattenMemory(memory));
  return fields;
}

/** What a piece's bound settings read: memory, its own memory ({{piece.…}}), then its row's fields (which win). */
export function pieceBindingData(fields: Record<string, string>, component: Pick<Component, 'rows'>, item: Pick<Instance, 'id' | 'row'>): Record<string, string> {
  return { ...fields, ...pieceMemoryFields(fields, item.id), ...component.rows[item.row] ?? {} };
}

const boundCache = new WeakMap<Component, WeakMap<Record<string, string>, Map<string, { converters: unknown; bound: Component }>>>();
/**
 * The component as one piece has it: its bound settings (see Component.bindings) worked out from the piece's row, the
 * scripts' memory and its own memory. The component itself when it binds nothing; otherwise the same object until the
 * piece's data changes, so faces showing it stay memoized.
 */
export function pieceComponent(project: Pick<Project, 'memory' | 'converters'>, item: Pick<Instance, 'id' | 'row'>, component: Component): Component {
  if (!component.bindings || !Object.keys(component.bindings).length) return component;
  const fields = memoryFieldsOf(project.memory);
  let byFields = boundCache.get(component);
  if (!byFields) boundCache.set(component, byFields = new WeakMap());
  let byPiece = byFields.get(fields);
  if (!byPiece) byFields.set(fields, byPiece = new Map());
  const key = `${item.id}\n${item.row}`, known = byPiece.get(key);
  if (known && known.converters === project.converters) return known.bound;
  const bound = applyComponentBindings(component, pieceBindingData(fields, component, item), project.converters);
  byPiece.set(key, { converters: project.converters, bound });
  return bound;
}

/**
 * A shown popup's component: the call's field values over its data row, and its own settings as that data binds them
 * (see pieceComponent; {{piece.…}} reads the popup's own memory, by its id).
 */
export function popupComponent(project: Pick<Project, 'components' | 'memory' | 'converters'>, popup: Pick<Popup, 'id' | 'componentId' | 'row' | 'data'>): Component | undefined {
  const source = project.components.find(c => c.id === popup.componentId);
  if (!source) return undefined;
  const shown = popup.data ? { ...source, rows: source.rows.length
    ? source.rows.map((row, index) => index === popup.row ? { ...row, ...popup.data } : row) : [popup.data] } : source;
  return pieceComponent(project, popup, shown);
}
/** Dice faces and book pages are rows of one piece, not separately spawnable variants. */
export const hasPages = (component: Pick<Component, 'kind'>) => component.kind === 'dice' || component.kind === 'book';
export const assetUrl = (component: Component) => component.asset ? `data:${component.asset.mime};base64,${component.asset.data}` : undefined;
/** A model's snapshot by name (trimmed, any case), or its first. */
export function modelSnapshot(model: Pick<Component, 'model'>, name = ''): ModelSnapshot | undefined {
  const snapshots = model.model?.snapshots ?? [], key = name.trim().toLowerCase();
  return (key && snapshots.find(snapshot => snapshot.name.trim().toLowerCase() === key)) || snapshots[0];
}
export const snapshotUrl = (snapshot: Pick<ModelSnapshot, 'data'> & { mime?: ModelSnapshot['mime'] }) => `data:${snapshot.mime ?? 'image/png'};base64,${snapshot.data}`;
export const assetFontFamily = (component: Component) => `stoliki-${encodeURIComponent(component.id)}`;
const assetKey = (name: string) => name.trim().toLowerCase();
/** The first asset of a kind with this name (names are compared trimmed and case-insensitively). */
export function assetByName(components: Iterable<Component>, kind: 'texture' | 'font', name: string): Component | undefined {
  const key = assetKey(name);
  if (!key) return undefined;
  for (const component of components) if (component.kind === kind && component.asset && assetKey(component.name) === key) return component;
  return undefined;
}
/** Names an imported asset so it doesn't collide with the project's other textures and fonts. */
export function uniqueAssetName(name: string, components: Pick<Component, 'kind' | 'name' | 'id'>[], ignoreId?: string): string {
  const taken = new Set(components.filter(component => isAsset(component) && component.id !== ignoreId).map(component => assetKey(component.name)));
  const base = name.trim().slice(0, 100) || 'Imported asset';
  if (!taken.has(assetKey(base))) return base;
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`, candidate = `${base.slice(0, 100 - suffix.length)}${suffix}`;
    if (!taken.has(assetKey(candidate))) return candidate;
  }
}
/**
 * Resolves an image layer's source: an imported texture chosen in the layer, a texture whose name matches the bound text
 * (or the binding key itself, as in `{{texture-name}}`), or a safe image URL.
 */
export function resolveImage(node: Pick<DesignNode, 'textureId' | 'text' | 'snapshot'>, data: Record<string, string>, catalog: Map<string, Component>): string | undefined {
  const texture = node.textureId ? catalog.get(node.textureId) : undefined;
  if (texture?.kind === 'model') { const shot = modelSnapshot(texture, bind(node.snapshot ?? '', data)); return shot && snapshotUrl(shot); }
  if (texture) return assetUrl(texture);
  const bound = bind(node.text, data).trim();
  const url = safeImage(bound);
  if (url) return url;
  const named = assetByName(catalog.values(), 'texture', bound) ?? bindingKeyAsset(node.text, data, catalog, 'texture');
  return named && assetUrl(named);
}
/** Resolves a text layer's font family: a chosen imported font, an imported font named by the (bound) font field, or a Google font. */
export function resolveFontFamily(node: Pick<DesignNode, 'fontId' | 'font'>, data: Record<string, string>, catalog: Map<string, Component>): string {
  const chosen = node.fontId ? catalog.get(node.fontId) : undefined;
  if (chosen) return assetFontFamily(chosen);
  const bound = bind(node.font, data).trim();
  const named = assetByName(catalog.values(), 'font', bound) ?? bindingKeyAsset(node.font, data, catalog, 'font');
  return named ? assetFontFamily(named) : bound || 'DM Sans';
}
/** Imported assets a component's layers pick by name, through literal text or {{bindings}} evaluated against its own rows. */
export function namedAssetReferences(component: Component, catalog: Iterable<Component>): string[] {
  const assets = [...catalog].filter(item => isAsset(item) && item.asset);
  if (!assets.length) return [];
  const rows = component.rows.length ? component.rows : [{}];
  const ids = new Set<string>();
  const add = (kind: 'texture' | 'font', text: string) => {
    if (!text.trim()) return;
    const key = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/.exec(text)?.[1];
    const values = new Set([...(text.includes('{{') ? rows.map(row => bind(text, row).trim()) : [text.trim()]), ...(key ? [key] : [])]);
    for (const value of values) { const asset = assetByName(assets, kind, value); if (asset) ids.add(asset.id); }
  };
  // A bound picture or font names its asset through the binding, with each row's data (and built-in converters).
  const addBound = (kind: 'texture' | 'font', binding: Binding | undefined) => {
    if (!binding) return;
    add(kind, binding.value);
    for (const row of rows) add(kind, bindingValue(binding, row).value);
  };
  for (const node of [...component.front, ...component.back]) {
    if (node.type === 'image' && !node.textureId) { add('texture', node.text); addBound('texture', node.bindings?.text); }
    if (node.type === 'text' && !node.fontId) { add('font', node.font); addBound('font', node.bindings?.font); }
  }

  return [...ids];
}
// `{{name}}` where `name` is not a data column but names an asset directly.
function bindingKeyAsset(text: string, data: Record<string, string>, catalog: Map<string, Component>, kind: 'texture' | 'font') {
  const match = /^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/.exec(text);
  return match && !(match[1] in data) ? assetByName(catalog.values(), kind, match[1]) : undefined;
}
/**
 * The Behavior-tab settings an empty piece can have of its own (see Instance.empty): the same as a component's, which
 * it takes from one of its children unless it has its own.
 */
export const emptyBehaviorSchema = z.object({
  flippable: z.boolean().optional(), hand: z.boolean().optional(), hideInHand: z.boolean().optional(),
  stackable: z.boolean().optional(), stackTags: z.array(tagSchema).max(50).optional(), shufflable: z.boolean().optional(),
  previewWhenLocked: z.boolean().optional(), rotationStep: z.number().int().min(1).max(180).optional(),
  snapToGrid: z.boolean().optional(), gridTags: z.array(tagSchema).max(50).optional(),
});
export type EmptyBehavior = z.infer<typeof emptyBehaviorSchema>;
/** The component id empty pieces have: no component has it (see emptyPieceComponent). */
export const EMPTY_PIECE = 'empty-piece';

const emptyName = z.string().trim().min(1).max(100);
const pieceFields = z.object({
  id, componentId: id, row: z.number().int().min(0), x: num, y: num,
  rotation: num, scale: num.min(MIN_PIECE_SCALE).max(5), flipped: z.boolean(),
  holder: id.nullable(), stack: id.nullable(), order: num, locked: z.boolean(),
  /**
   * Locks, order locks and hiding (see src/access.ts): each is a switch for everyone (`locked`, `orderLocked`, `hidden`)
   * and a list of seats (`lockPlayers`, `orderLockPlayers`, `hidePlayers`): the seats it covers with the switch off, or
   * the seats it leaves out with it on (so seats that join later are covered). A lock holds the piece in place on the
   * table; an order lock keeps its place in the hierarchy (the Pieces panel): it isn't brought forward, sent back, raised
   * when clicked, dragged to another place or moved into or out of a group, though it can still move on the table.
   */
  lockPlayers: z.array(id).max(100).optional(),
  orderLocked: z.boolean().optional(),
  orderLockPlayers: z.array(id).max(100).optional(),
  stackReversed: z.boolean().optional(),
  rolls: z.number().int().min(0).optional(),
  /** Counts shuffles of the stack this piece is in, so every player sees the shuffle animate. */
  shuffles: z.number().int().min(0).optional(),
  /**
   * What players typed into its input fields (see src/inputFields.ts), by field: '' for its own, or the path of nested
   * component layers to a nested one. `from` is the source value a one-way bound field showed when it was typed over.
   */
  inputs: z.record(z.string().max(1000), z.object({ text: z.string().max(MAX_INPUT_LENGTH), from: z.string().max(MAX_INPUT_LENGTH).optional() })).optional(),
  /** Counts pings, so every player sees the piece pulse; `pingedBy` is the seat that pinged it last. */
  pings: z.number().int().min(0).optional(),
  pingedBy: id.optional(),
  /** The seats the last ping was for (everyone when absent). */
  pingedFor: z.array(id).max(100).optional(),
  /** Hidden on the table from the seats it covers (visual privacy only, like hidden hands). Stacks share it. */
  hidden: z.boolean().optional(),
  hidePlayers: z.array(id).max(100).optional(),
  /** Older saves: the seats it was hidden from, read as `hidePlayers` (see scopeOf) and turned into it on the next change. */
  hiddenFrom: z.array(id).max(100).optional(),
  /**
   * The piece holding it (see src/pieceFamilies.ts): an empty piece or any other. A stack shares its bottom piece's;
   * held pieces keep theirs for when they're played back.
   */
  parent: id.optional(),
  /**
   * An empty piece: a piece with nothing to show, named, that holds others. It takes its Behavior-tab settings from
   * one of its children (`reference`, or the topmost; the defaults while it has none), or has its own (`behavior`).
   * A box selection passes over it unless `boxSelect` (what it holds is caught as usual); combined, it's caught as any piece.
   */
  empty: z.object({ name: emptyName, behavior: emptyBehaviorSchema.optional(), reference: id.optional(), boxSelect: z.literal(true).optional() }).optional(),
  /** Everything it holds is one piece with it (its parts): their own settings don't count, and clicking one picks it. */
  combine: z.literal(true).optional(),
  /** What it holds stays where it is when it moves, turns, scales, flips or leaves the table (they follow it otherwise). */
  follow: z.literal(false).optional(),
  /** Older saves: the Pieces-panel group it was in, which became an empty piece (see upgradeGroups). */
  group: id.optional(),
  /**
   * Drawn under the table's grids (it sits below the Table grids row in the Pieces panel), so their lines show over it.
   * Stacks share their bottom piece's; held pieces have none.
   */
  underGrids: z.boolean().optional(),
  /** The filter of the (ordinary) stack this piece is in, shared by every piece in it. Persistent stacks keep theirs on their record. */
  stackFilter: tagFilterSchema.optional(),
  /**
   * False when searching the (ordinary) stack this piece is in shows its pieces as they lie, not turned over (the
   * default); shared by every piece in it. Persistent stacks keep theirs on their record.
   */
  stackSearchFlip: z.literal(false).optional(),
});
export const instanceSchema = pieceFields.extend({
  /**
   * What it took along out of sight while it's in a hand or a stack: the pieces it held on the table (theirs too), each
   * placed relative to it (see partOf in src/pieceFamilies.ts), back around it once it's on the table again.
   */
  carried: z.array(pieceFields).max(1000).optional(),
});
/**
 * A persistent stack stays on the table with one piece or none (an empty slot players can drop pieces into). Its pieces
 * still carry its id in `stack`; this record keeps where the stack is, the stack tag pieces must have to join (empty:
 * the same component as its pieces, or any stackable piece while it's empty), and the component it last held.
 */
export const persistentStackSchema = z.object({
  id, tag: z.string().max(100), x: num, y: num, rotation: num, scale: num.min(MIN_PIECE_SCALE).max(5).optional(), componentId: id.optional(),
  /**
   * A bag: the bag component it shows, whatever it holds. Bags take the stackable pieces their filter allows, as stacks do,
   * shuffle what goes in, and keep their own turn and size (see normalizeBags).
   */
  bag: id.optional(),
  /** Which pieces may join (see src/tags.ts). Records from before filters have a single legacy `tag` instead. */
  filter: tagFilterSchema.optional(),
  /** False when searching the stack shows its pieces as they lie, not turned over (the default). */
  searchFlip: z.literal(false).optional(),
});
export type PersistentStack = z.infer<typeof persistentStackSchema>;
/**
 * Older saves' Pieces-panel groups, which are empty pieces now (see upgradeGroups): a group's lock, order lock and hiding
 * covered its pieces, as an empty piece's do.
 */
export const pieceGroupSchema = z.object({ id, name: z.string().trim().min(1).max(100), parent: id.nullable(),
  locked: z.boolean().optional(), lockPlayers: z.array(id).max(100).optional(), orderLocked: z.boolean().optional(), orderLockPlayers: z.array(id).max(100).optional(),
  hidden: z.boolean().optional(), hidePlayers: z.array(id).max(100).optional(),
  /**
   * Combined into one object (upgraded to a combined empty piece): `reference` is the piece whose settings were the object's,
   * `parts` where each other piece sits around it, and `stowed` the parts riding along while it's in a hand or a stack.
   */
  combined: z.object({
    reference: id,
    parts: z.array(z.object({ id, x: num, y: num, rotation: num, scale: num.positive(), flipped: z.boolean() })).max(1000),
    stowed: z.array(instanceSchema).max(1000).optional(),
  }).optional() });
export type PieceGroup = z.infer<typeof pieceGroupSchema>;
export type Instance = z.infer<typeof instanceSchema>;
export const playerSchema = z.object({
  id, owner: z.string().max(200), name: z.string().min(1).max(50), color,
  x: num, y: num, rotation: num,
  allowHandInsert: z.boolean().optional(), allowHandTake: z.boolean().optional(),
  handFaceUp: z.boolean().optional(), tableHandHidden: z.boolean().optional(), tableHandUnlocked: z.boolean().optional(),
  /**
   * Marked by the room host: whoever plays this seat may use game master mode (seeing hidden pieces, and changing other
   * seats and scripts as the host can). The host always may; offline, so does everyone at the screen.
   */
  gameMaster: z.boolean().optional(),
});
export type Player = z.infer<typeof playerSchema>;
/** A Lua script. A project's scripts run in order, sharing their globals, in every browser and on the server. */
/**
 * The most characters a script holds. Every scripted action compiles all of a project's scripts afresh (on the server
 * too, in a live room), so big scripts cost time on each one: about 40 ms for a 600,000-character script (a big TTS
 * mod's global script, say), against about 9 ms for 200,000. This only stops a runaway paste or import.
 */
export const MAX_SCRIPT_LENGTH = 1_000_000;
export const scriptSchema = z.object({ id, name: z.string().trim().min(1).max(100), source: z.string().max(MAX_SCRIPT_LENGTH),
  /** The predefined script it was added as (see src/presets.ts), which presets add their functions to. */
  preset: presetKey.optional() });
export type Script = z.infer<typeof scriptSchema>;
/** Values kept in memory: JSON without null, which Lua tables can't hold. Lists index from 1, as in Lua. */
// Interfaces keep the recursion lazy, so generic types that walk projects (Playwright's evaluate arguments) stay shallow.
export type MemoryValue = string | number | boolean | MemoryList | MemoryTable;
export interface MemoryList extends Array<MemoryValue> {}
export interface MemoryTable { [key: string]: MemoryValue }
export const memoryValueSchema: z.ZodType<MemoryValue> = z.lazy(() => z.union([
  z.string().max(100_000), num, z.boolean(), z.array(memoryValueSchema).max(10_000), z.record(z.string().max(200), memoryValueSchema),
]));
export const memorySchema = z.record(z.string().max(200), memoryValueSchema);
export type Memory = z.infer<typeof memorySchema>;
export const MAX_MEMORY_BYTES = 512 * 1024;
/** A memory path: keys of tables and (from 1) positions in lists. */
export const memoryPathSchema = z.array(z.union([z.string().max(200), z.number().int().min(1).max(100_000)])).max(64);
export type MemoryPath = z.infer<typeof memoryPathSchema>;
/** Lines scripts print, their errors and announcements, shared by everyone at the table. */
export const scriptLogEntrySchema = z.object({
  seq: z.number().int().min(0), level: z.enum(['info', 'error', 'announce']), text: z.string().max(4000),
  /** The seat whose action ran the script. */
  player: id.optional(),
  /** The seats an announcement is for (everyone when absent); the console still lists it for all. */
  to: z.array(id).max(100).optional(),
  /** How many times in a row the same line was logged. */
  count: z.number().int().min(2).optional(),
});
export type ScriptLogEntry = z.infer<typeof scriptLogEntrySchema>;
export const SCRIPT_LOG_LIMIT = 200;
const scriptName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/, 'Use the name of a global function.').max(100);
export const projectSchema = z.object({
  id, name: z.string().min(1).max(100), description: z.string().max(1000),
  /** The component that stands for the project on Home; without one (or once it's gone), Home shows a few components. */
  icon: id.optional(),
  components: z.array(componentSchema).max(MAX_COMPONENTS),
  instances: z.array(instanceSchema).max(10000),
  players: z.array(playerSchema),
  /** Older saves: named, nestable groups of table pieces, which became empty pieces (see upgradeGroups). */
  groups: z.array(pieceGroupSchema).max(2000).optional(),
  /** Stacks that stay on the table when they're down to one piece or none. */
  stacks: z.array(persistentStackSchema).max(2000).optional(),
  scripts: z.array(scriptSchema).max(50).optional(),
  /** The project's own converters, Lua functions layer bindings run their values through (see src/converters.ts). */
  converters: z.array(converterSchema).max(100).optional(),
  /** Grid layers, first = highest priority (see src/grids.ts). Absent in older projects, which have one grid from their settings. */
  grids: z.array(gridSchema).max(50).optional(),
  /** JSON values shared by scripts and players (absent when empty). */
  memory: memorySchema.optional(),
  scriptLog: z.array(scriptLogEntrySchema).max(SCRIPT_LOG_LIMIT).optional(),
  /** Popups open on players' screens, oldest first (absent when none; see src/popups.ts). */
  popups: z.array(popupSchema).max(POPUP_LIMIT).optional(),
  /**
   * A turn pass waiting to be taken (End turn at a shared screen, or game.endTurn): the turn passes to `to` when it's
   * accepted (answerPass), and stays when it's declined. Outside undo; any other turn change drops it.
   */
  turnPass: z.object({ to: id }).optional(),
  settings: z.object({
    grid: z.boolean(), snap: z.boolean(), gridSize: num.min(5).max(200),
    /** Where the grid's points sit: snap points are offset + n × gridSize on each axis (0 when absent). */
    gridOffsetX: num.min(-2000).max(2000).optional(), gridOffsetY: num.min(-2000).max(2000).optional(),
    hands: z.boolean(), allowOtherHands: z.boolean().optional(),
    allowHandInsert: z.boolean().optional(), allowHandTake: z.boolean().optional(),
    turns: z.boolean(), turn: z.number().int().min(0),
    /**
     * Set by a script (game.lockTurn): while the turn tracker is on, players can't end the turn or give it to another
     * seat, and End turn says why. Scripts can still pass it.
     */
    turnLock: z.string().min(1).max(200).optional(),
    /** In a live room, whether players other than the host may change scripts. */
    scriptEditing: z.boolean().optional(),
    /** Seconds between calls of the scripts' update(dt) (1 when absent). */
    updateInterval: num.min(0.1).max(3600).optional(),
    /**
     * Whether players may lock, order lock and hide pieces and groups outside game master mode (they may when absent);
     * see src/tableRules.ts.
     */
    playersLock: z.boolean().optional(), playersOrderLock: z.boolean().optional(), playersHide: z.boolean().optional(),
  }),
});
export type Project = z.infer<typeof projectSchema>;
export const handPermissions = (p: Project, playerId: string) => ({
  insert: p.players.find(player => player.id === playerId)?.allowHandInsert ?? p.settings.allowHandInsert ?? p.settings.allowOtherHands ?? true,
  take: p.players.find(player => player.id === playerId)?.allowHandTake ?? p.settings.allowHandTake ?? p.settings.allowOtherHands ?? false,
});
export const archiveSchema = z.object({
  format: z.literal('tablecraft'), version: z.literal(1), projects: z.array(projectSchema).max(100),
});
export type Archive = z.infer<typeof archiveSchema>;
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('component'), component: componentSchema, removedDataRow: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('addComponents'), components: z.array(componentSchema).min(1).max(MAX_COMPONENTS) }),
  z.object({ type: z.literal('syncLinkedComponents'), components: z.array(componentSchema).min(1).max(MAX_COMPONENTS) }),
  z.object({ type: z.literal('removeComponent'), id }),
  z.object({ type: z.literal('reorderComponent'), id, targetId: id, position: z.enum(['before', 'after']) }),
  z.object({ type: z.literal('spawn'), instances: z.array(instanceSchema).min(1).max(1000) }),
  z.object({ type: z.literal('paste'), instances: z.array(instanceSchema).min(1).max(1000) }),
  z.object({ type: z.literal('duplicate'), copies: z.array(z.object({ sourceId: id, id, stack: id.nullable() })).min(1).max(1000), dx: num, dy: num }),
  z.object({ type: z.literal('front'), ids: z.array(id).min(1) }),
  /** Moves table pieces (whole stacks) to the front or back, or one step past the next overlapping piece. Boards stay underneath. */
  z.object({ type: z.literal('zOrder'), ids: z.array(id).min(1), move: z.enum(['front', 'back', 'forward', 'backward']) }),
  /** `snap` snaps a moved piece (or stack) to the grids, here and in the other moves that take it. */
  z.object({ type: z.literal('extractMove'), id, x: num, y: num, snap: z.boolean().optional() }),
  z.object({ type: z.literal('roll'), ids: z.array(id).min(1), seed: z.number().int() }),
  /** Turns book pages (clamped) or steps dice to their next face (looped) by `delta` rows. */
  z.object({ type: z.literal('cycleVariant'), ids: z.array(id).min(1), delta: z.number().int().min(-10000).max(10000).refine(value => value !== 0, 'Choose a direction.') }),
  /**
   * Makes an empty piece named `name` under `parent` (null: the top level) holding the given table pieces (with their
   * whole stacks and what they hold), at x, y: the middle of what it holds when left out (needed when it holds nothing).
   */
  z.object({ type: z.literal('createEmpty'), id, name: emptyName, parent: id.nullable().default(null), ids: z.array(id).max(10000).default([]),
    x: num.optional(), y: num.optional() }),
  z.object({ type: z.literal('renameEmpty'), id, name: emptyName }),
  /**
   * Sets whether pieces are one piece with what they hold (`combine`), and whether what they hold follows them when they
   * move, turn, scale, flip or leave the table (`follow`). Left out, a setting stays as it is.
   */
  z.object({ type: z.literal('pieceFamily'), ids: z.array(id).min(1).max(2000), combine: z.boolean().optional(), follow: z.boolean().optional(), boxSelect: z.boolean().optional() }),
  /**
   * An empty piece's Behavior-tab settings: its own (`behavior`), or with `behavior` null those of one of its children,
   * `reference` (null: its topmost). Left out, a setting stays as it is.
   */
  z.object({ type: z.literal('emptyBehavior'), id, behavior: emptyBehaviorSchema.nullable().optional(), reference: id.nullable().optional() }),
  /** Makes the stack of `ids` persistent, stacking the pieces first (as `stackId`) when they aren't one stack yet. */
  z.object({ type: z.literal('persistStack'), ids: z.array(id).min(1).max(10000), stackId: id }),
  /** Makes a persistent stack ordinary again (an empty one disappears; a single piece is no longer a stack). */
  z.object({ type: z.literal('unpersistStack'), stackId: id }),
  /** Sets which pieces may join a stack (an ordinary or a persistent one). */
  z.object({ type: z.literal('setStackFilter'), stackId: id, filter: tagFilterSchema }),
  /** Sets whether searching a stack shows its flippable pieces turned over (an ordinary or a persistent one). */
  z.object({ type: z.literal('setStackSearchFlip'), stackId: id, flip: z.boolean() }),
  /** Moves an empty persistent stack (stacks with pieces move with their pieces). */
  z.object({ type: z.literal('moveStack'), stackId: id, x: num, y: num }),
  /** Puts table pieces (whole stacks) or your own held pieces on top of a persistent stack, including an empty one. */
  z.object({ type: z.literal('dropIntoStack'), ids: z.array(id).min(1).max(10000), stackId: id }),
  /** Puts a bag (a bag component) on the table as an empty bag, `stackId` naming it. */
  z.object({ type: z.literal('addBag'), stackId: id, componentId: id, x: num, y: num }),
  /**
   * Takes out what pieces hold, up to each one's own parent, and removes the empty pieces among them (other pieces stay).
   */
  z.object({ type: z.literal('unwrap'), ids: z.array(id).min(1).max(2000) }),
  /**
   * Moves table pieces (with their whole stacks and what they hold) into `parent`, or to the top level when it is null,
   * where they stay on the table.
   */
  z.object({ type: z.literal('reparent'), parent: id.nullable(), ids: z.array(id).min(1).max(10000) }),
  /**
   * Moves pieces (with their stacks and what they hold) into `parent`, and in render order as one block just above or
   * below the pieces of `target` (a Pieces-panel row). Without target pieces on the table, only the parent changes. They
   * join the target's layer, under or over the table's grids.
   */
  z.object({ type: z.literal('arrangePieces'), parent: id.nullable(), ids: z.array(id).min(1).max(10000),
    target: z.array(id).max(10000), position: z.enum(['above', 'below']) }),
  /**
   * Moves pieces (with their stacks and what they hold) under the table's grids (`under`), on top of the pieces already
   * there, or back over them, under the other pieces: where the Table grids row of the Pieces panel takes a drop.
   */
  z.object({ type: z.literal('gridLayer'), ids: z.array(id).min(1).max(10000), under: z.boolean() }),
  /**
   * Plays held pieces onto the table at x, y (each a little further on). A drag can carry table pieces with them: those
   * among `ids` (whole stacks) move by dx, dy instead, in the same step.
   */
  z.object({ type: z.literal('releaseMany'), ids: z.array(id).min(1), x: num, y: num, dx: num.optional(), dy: num.optional(), snap: z.boolean().optional() }),
  z.object({ type: z.literal('dropManyFromHand'), ids: z.array(id).min(1), targetId: id, stackId: id }),
  z.object({ type: z.literal('transferToHand'), ids: z.array(id).min(1), playerId: id, faceUp: z.boolean().optional(), index: z.number().int().min(0).optional() }),
  z.object({ type: z.literal('playVisibleHand'), id, x: num, y: num, targetId: id.optional(), stackId: id.optional(), snap: z.boolean().optional() }),
  z.object({ type: z.literal('move'), ids: z.array(id), patch: instanceSchema.pick({ x: true, y: true, rotation: true, scale: true, flipped: true, locked: true, lockPlayers: true, orderLocked: true, orderLockPlayers: true }).partial() }),
  z.object({ type: z.literal('transform'), ids: z.array(id).min(1), dx: num.optional(), dy: num.optional(),
    positions: z.array(z.object({ id, x: num, y: num })).min(1).max(10000).optional(),
    rotation: num.optional(), scaleFactor: num.positive().optional(), flip: z.boolean().optional(),
    /** Rotation steps: each piece turns by this many of its component's rotation step. */
    turns: z.number().int().min(-360).max(360).optional(), snap: z.boolean().optional() }),
  z.object({ type: z.literal('drawSelection'), ids: z.array(id).min(1), playerId: id, faceUp: z.boolean().optional() }),
  z.object({ type: z.literal('delete'), ids: z.array(id) }),
  z.object({ type: z.literal('stack'), ids: z.array(id), stackId: id }),
  /** Drops pieces (whole stacks) onto a stack or piece, on top of it; pieces from your hand can come with them. */
  z.object({ type: z.literal('dropStack'), ids: z.array(id).min(1), targetId: id, stackId: id }),
  z.object({ type: z.literal('unstack'), id }),
  z.object({ type: z.literal('reorder'), ids: z.array(id) }),
  z.object({ type: z.literal('shuffle'), id, seed: z.number().int() }),
  z.object({ type: z.literal('draw'), id, playerId: id, faceUp: z.boolean().optional() }),
  z.object({ type: z.literal('drawMany'), id, playerId: id, count: z.number().int().min(1).max(1000), faceUp: z.boolean().optional() }),
  z.object({ type: z.literal('release'), id, x: num, y: num, snap: z.boolean().optional() }),
  z.object({ type: z.literal('dropFromHand'), id, targetId: id, stackId: id }),
  z.object({ type: z.literal('reorderHand'), ids: z.array(id), playerId: id }),
  z.object({ type: z.literal('player'), player: playerSchema }),
  z.object({ type: z.literal('removePlayer'), playerId: id }),
  z.object({ type: z.literal('reorderPlayers'), ids: z.array(id).min(1) }),
  z.object({ type: z.literal('endTurn') }),
  /** Asks to pass the turn to a seat, as End turn at a shared screen does: it passes once accepted (answerPass). */
  z.object({ type: z.literal('passTurn'), to: id }),
  /** Accepts (the turn passes) or declines (it stays) the turn pass waiting to be taken; with none waiting, nothing happens. */
  z.object({ type: z.literal('answerPass'), accept: z.boolean() }),
  /** Locks the turn with a reason (null unlocks it); only scripts may (game.lockTurn, game.unlockTurn). */
  z.object({ type: z.literal('lockTurn'), reason: z.string().min(1).max(200).nullable() }),
  z.object({ type: z.literal('handSettings'), playerId: id, patch: playerSchema.pick({ allowHandInsert: true, allowHandTake: true, handFaceUp: true, tableHandHidden: true, tableHandUnlocked: true }) }),
  z.object({ type: z.literal('settings'), patch: projectSchema.shape.settings.partial() }),
  z.object({ type: z.literal('rename'), name: z.string().min(1).max(100) }),
  /** The project's name, description and icon (a component id, or null for none), from the project settings. */
  z.object({ type: z.literal('projectInfo'), name: z.string().min(1).max(100).optional(), description: z.string().max(1000).optional(), icon: id.nullable().optional() }),
  /** Sets pieces to a variant, page or face (zero-based row). */
  z.object({ type: z.literal('setRow'), ids: z.array(id).min(1), row: z.number().int().min(0) }),
  /** Adds a script, or replaces the one with its id in place. Scripts then reload (onUnload, then onLoad). */
  z.object({ type: z.literal('script'), script: scriptSchema }),
  z.object({ type: z.literal('removeScript'), id }),
  z.object({ type: z.literal('reorderScripts'), ids: z.array(id).max(50) }),
  /** Adds a converter (a Lua function layer bindings use), or replaces the one with its id in place. */
  z.object({ type: z.literal('converter'), converter: converterSchema }),
  z.object({ type: z.literal('removeConverter'), id }),
  /** Runs the scripts' onUnload and onLoad again, as if they had just been saved. */
  z.object({ type: z.literal('reloadScripts') }),
  /** Sets values in memory (or removes them, without a value). An empty path replaces all of memory. */
  z.object({ type: z.literal('memory'), changes: z.array(z.object({ path: memoryPathSchema, value: memoryValueSchema.optional() })).min(1).max(1000) }),
  /** Calls a global script function: a button press (with its piece), Run on a piece, or the script editor's Run. */
  /** Runs a script function with (piece or popup, player, ...args): `piece` for a piece's action, `popup` for a click on a popup. */
  z.object({ type: z.literal('call'), name: scriptName, piece: id.optional(), popup: id.optional(), args: z.array(memoryValueSchema).max(20).default([]), seed: z.number().int() }),
  /** Runs the scripts' update(dt). Live rooms get these from the server's timer, offline tables from the app's. */
  z.object({ type: z.literal('tick'), dt: num.min(0).max(3600), seed: z.number().int() }),
  /**
   * Something a player did that changes nothing by itself, for the scripts' events: clicked a piece (onClick), picked
   * pieces up (onPickUp), rested the pointer on a piece (onHover), or sat down at a seat (onSeat, the actor's seat, with
   * `previous` the seat they left). Players send these only when the scripts mention the event.
   */
  z.object({ type: z.literal('interact'), event: z.enum(['click', 'pickUp', 'hover', 'seat']), ids: z.array(id).max(1000).default([]), previous: id.optional(), seed: z.number().int() }),
  z.object({ type: z.literal('clearScriptLog') }),
  /** Highlights pieces for every player (not an undo step). */
  /** Pulses pieces for every player, or for `players` only. */
  z.object({ type: z.literal('ping'), ids: z.array(id).min(1).max(1000), players: z.array(id).max(100).optional() }),
  /**
   * Puts the table back as a save had it (Actions → Reset table): its pieces (in hands too, and empty pieces), persistent
   * stacks, grids, script memory and table settings (older saves' groups become empty pieces), with the turn at the seat that had it. Designs, scripts and seats stay as
   * they are now. One undo step, like any action.
   */
  z.object({ type: z.literal('resetTable'), table: z.object({
    instances: z.array(instanceSchema).max(10000),
    stacks: z.array(persistentStackSchema).max(2000).optional(),
    groups: z.array(pieceGroupSchema).max(2000).optional(),
    grids: z.array(gridSchema).max(50).optional(),
    memory: memorySchema.optional(),
    settings: projectSchema.shape.settings,
    turnSeat: id.optional(),
  }) }),
  /**
   * Sets what a player typed into an input field (see src/inputFields.ts): the piece's own (`field` '') or a nested one.
   * `from` is the source value a one-way bound field showed; `open` keeps the undo step open for the next change of a
   * live edit (the last change, or Escape's revert, closes it); `submit` marks the edit's end (scripts' action); `clear`
   * (Escape's revert of a field the piece had no value of its own for) drops the piece's value instead of keeping one.
   */
  z.object({ type: z.literal('input'), id, field: z.string().max(1000).default(''), value: z.string().max(MAX_INPUT_LENGTH),
    from: z.string().max(MAX_INPUT_LENGTH).optional(), open: z.boolean().optional(), submit: z.boolean().optional(), clear: z.boolean().optional() }),
  /** Shows a popup component on screen, to everyone or the seats in `popup.to` (scripts' game.popup). */
  z.object({ type: z.literal('openPopup'), popup: popupSchema }),
  /**
   * Closes popups: for `players`, or for the acting seat (for everyone when the popup's `dismiss` is 'all'), or with
   * neither (a script) for everyone. Popups already gone are skipped.
   */
  z.object({ type: z.literal('closePopup'), ids: z.array(id).min(1).max(POPUP_LIMIT), players: z.array(id).max(100).optional() }),
  /** Hides table pieces (with their whole stacks) from these seats; an empty list shows them to everyone. */
  /** Hides table pieces (with their stacks) from these seats only (older form of `hide` with `hidden` off). */
  z.object({ type: z.literal('hideFrom'), ids: z.array(id).min(1).max(10000), players: z.array(id).max(100) }),
  /** Hides table pieces (with their stacks): from everyone but `players` (`hidden`), or from `players` only. */
  z.object({ type: z.literal('hide'), ids: z.array(id).min(1).max(10000), hidden: z.boolean(), players: z.array(id).max(100) }),
  /** Adds a grid layer, or replaces the one with its id in place. */
  z.object({ type: z.literal('grid'), grid: gridSchema }),
  z.object({ type: z.literal('removeGrid'), id }),
  z.object({ type: z.literal('reorderGrids'), ids: z.array(id).max(50) }),
  /** Puts pieces (with their whole stacks) on a grid point, turning them to its rotation if it has one. */
  z.object({ type: z.literal('snapTo'), ids: z.array(id).min(1), grid: z.string().min(1).max(201), point: z.string().min(1).max(100) }),
]);
export type Command = z.infer<typeof commandSchema>;

export function uid(prefix = 'id'): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

export function bind(text: string, row: Record<string, string> = {}): string {
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key: string) => row[key] ?? '');
}

export function safeImage(url: string): string | undefined {
  if (/^https?:\/\//i.test(url) || /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(url)) return url;
  return undefined;
}

// Component arrays that already passed validation. Projects are updated immutably, so a command that keeps the same
// array (every non-design command) only revalidates tabletop state instead of every design.
const validatedComponents = new WeakSet<Component[]>();

function validateComponents(components: Component[]) {
  const componentIds = new Set(components.map(c => c.id));
  let assetBytes = 0;
  for (const c of components) {
    if (isAsset(c)) {
      // A model's mesh is imported, or read from its web address (model.url).
      const linked = c.kind === 'model' && !c.asset && !!c.model?.url;
      const matches = c.kind === 'texture' ? c.asset?.mime.startsWith('image/') || c.asset?.mime === 'application/pdf'
        : c.kind === 'model' ? c.asset?.mime === 'model/obj' || linked : c.asset?.mime.startsWith('font/');
      if ((!c.asset && !linked) || !matches) throw new Error('Asset component needs a matching texture, font or 3D model file.');
      if (c.front.length || c.back.length || c.rows.length || c.hand || c.flippable || c.stackable || c.shufflable) throw new Error('Assets cannot contain layers, variants or piece behaviors.');
      // A model's snapshots are pictures it carries, so they count as imported files too.
      for (const data of [...(c.asset ? [c.asset.data] : []), ...(c.model?.snapshots ?? []).map(snapshot => snapshot.data)]) {
        const bytes = data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
        if (bytes > MAX_ASSET_BYTES) throw new Error('Each imported asset must be at most 5 MiB.');
        assetBytes += bytes;
      }
      if (assetBytes > 20 * 1024 * 1024) throw new Error('Imported assets in one project must total at most 20 MiB.');
    } else if (c.asset) throw new Error('Only texture, font and model components can own imported assets.');
    if (c.model) {
      if (c.kind !== 'model') throw new Error('Only models have model settings.');
      if (new Set(c.model.snapshots.map(snapshot => snapshot.name.trim().toLowerCase())).size !== c.model.snapshots.length) throw new Error(`${c.name} has two snapshots with the same name.`);
      for (const material of c.model.materials) {
        if (!material.texture) continue;
        const texture = components.find(item => item.id === material.texture);
        if (texture ? texture.kind !== 'texture' : !safeImage(material.texture)) throw new Error(`${c.name}'s material uses a missing texture.`);
      }
    }
    if (c.grids?.length && isAsset(c)) throw new Error('Assets cannot carry grids.');
    if (c.bag && c.kind !== 'bag') throw new Error('Only bags have bag settings.');
    if (c.tooltip) {
      if (c.kind === 'popup' || isAsset(c)) throw new Error('Popups and assets have no hover tooltip.');
      if (components.find(item => item.id === c.tooltip!.popup)?.kind !== 'popup') throw new Error(`${c.name}'s hover tooltip shows a missing popup.`);
    }
    if (c.bag?.infinite) {
      const template = components.find(item => item.id === c.bag!.infinite!.componentId);
      if (!template || !isPlaceable(template)) throw new Error(`${c.name} hands out a piece of a component that can't be on the table.`);
      if (!template.stackable) throw new Error(`${c.name} hands out ${template.name}, which can't be stacked: make it stackable first.`);
      if (c.bag.infinite.row >= Math.max(1, template.rows.length)) throw new Error(`${c.name} hands out a variant ${template.name} doesn't have.`);
    }
    validateGrids(c.grids);
    for (const face of [c.front, c.back]) {
      const nodes = new Map(face.map(n => [n.id, n]));
      if (nodes.size !== face.length) throw new Error('Duplicate layer identifiers.');
      for (const node of face) {
        if (node.textureId && (node.type !== 'image' || !['texture', 'model'].includes(components.find(item => item.id === node.textureId)?.kind ?? ''))) throw new Error('Image layer references a missing texture.');
        if (node.fontId && (node.type !== 'text' || components.find(item => item.id === node.fontId)?.kind !== 'font')) throw new Error('Text layer references a missing font.');
        if (node.type === 'shape' && node.shapeKind === 'path' && node.points.length < (node.pathClosed ? 3 : 2)) {
          throw new Error(`Path “${node.name}” needs at least ${node.pathClosed ? 3 : 2} points.`);
        }
        // A linked component layer may not have chosen its component yet; it renders a placeholder.
        if (node.type === 'component' && node.componentId !== undefined) {
          if (!componentIds.has(node.componentId)) throw new Error(`Nested component “${node.name}” references a missing component.`);
          const nested = components.find(item => item.id === node.componentId)!;
          if (isAsset(nested)) throw new Error('Assets must be used through image or text layers, not nested as pieces.');
          if (node.dataSource === 'row' && node.dataRow >= nested.rows.length) {
            throw new Error(`Nested component “${node.name}” row ${node.dataRow} is out of range.`);
          }
        }
        if (node.type === 'compound' && face.filter(child => child.parent === node.id).length < 2) {
          throw new Error(`Live compound “${node.name}” needs at least two source shapes.`);
        }
        if (node.parent) {
          const parentNode = nodes.get(node.parent);
          if (parentNode?.type === 'compound' && !['shape', 'compound'].includes(node.type)) {
            throw new Error('Live compounds can contain only vector shapes and other compounds.');
          }
        }
        const seen = new Set([node.id]);
        let parent = node.parent;
        while (parent) {
          if (seen.has(parent)) throw new Error('Layer hierarchy contains a cycle.');
          seen.add(parent);
          const ancestor = nodes.get(parent);
          if (!ancestor) throw new Error('Layer parent must be an existing layer.');
          parent = ancestor.parent;
        }
      }
    }
  }
  const links = new Map(components.map(component => [component.id, new Set(
    [...component.front, ...component.back].flatMap(node => node.type === 'component' && node.componentId ? [node.componentId] : []),
  )]));
  const references = new Map(components.map(component => [component.id,
    [...component.front, ...component.back].flatMap(node => node.type === 'component' && node.componentId ? [node.componentId] : []),
  ]));
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (componentId: string, depth: number) => {
    if (depth > 32) throw new Error('Nested components cannot be more than 32 levels deep.');
    if (visiting.has(componentId)) throw new Error('Nested component references contain a cycle.');
    if (visited.has(componentId)) return;
    visiting.add(componentId);
    for (const linkedId of links.get(componentId) ?? []) visit(linkedId, depth + 1);
    visiting.delete(componentId); visited.add(componentId);
  };
  for (const component of components) visit(component.id, 0);
  const renderCosts = new Map<string, number>();
  const renderCost = (componentId: string): number => {
    const cached = renderCosts.get(componentId);
    if (cached !== undefined) return cached;
    const component = components.find(item => item.id === componentId)!;
    const ownNodes = Math.max(component.front.length, component.back.length);
    const total = ownNodes + (references.get(componentId) ?? []).reduce((sum, linkedId) => sum + renderCost(linkedId), 0);
    if (total > MAX_NESTED_RENDER_NODES) throw new Error(`Nested component rendering exceeds ${MAX_NESTED_RENDER_NODES} layers.`);
    renderCosts.set(componentId, total);
    return total;
  };
  components.forEach(component => { renderCost(component.id); });
}

export function validateProject(project: Project): Project {
  const trusted = validatedComponents.has(project.components);
  (trusted ? projectSchema.omit({ components: true }) : projectSchema).parse(project);
  const componentIds = new Map(project.components.map(c => [c.id, c]));
  const playerIds = new Set(project.players.map(p => p.id));
  if (componentIds.size !== project.components.length || playerIds.size !== project.players.length ||
    new Set(project.instances.map(i => i.id)).size !== project.instances.length) throw new Error('Duplicate identifiers in project.');
  const popups = project.popups ?? [];
  if (new Set(popups.map(popup => popup.id)).size !== popups.length) throw new Error('Duplicate popup identifiers.');
  if (popups.some(popup => componentIds.get(popup.componentId)?.kind !== 'popup')) throw new Error('An open popup shows a component that is not a popup.');
  if (!trusted) validateComponents(project.components);
  // A piece shows a component that goes on the table; an empty piece shows none (see emptyPieceComponent). So do the
  // pieces they carry.
  const placeable = (i: Pick<Instance, 'componentId' | 'empty'>) => {
    if (i.empty) {
      if (i.componentId !== EMPTY_PIECE) throw new Error('An empty piece shows no component.');
      return;
    }
    if (!componentIds.has(i.componentId)) throw new Error('Broken component or player reference.');
    if (isAsset(componentIds.get(i.componentId)!)) throw new Error('Textures and fonts cannot be placed on the playground.');
    if (componentIds.get(i.componentId)!.kind === 'popup') throw new Error('Popups are shown on screen by scripts (game.popup), not placed on the table.');
    if (componentIds.get(i.componentId)!.kind === 'bag') throw new Error('Bags go on the table as bags, not as pieces.');
  };
  for (const i of project.instances) {
    if (i.holder && !playerIds.has(i.holder)) throw new Error('Broken component or player reference.');
    placeable(i);
    i.carried?.forEach(placeable);
    if (i.stack && i.holder) throw new Error('A held component cannot belong to a stack.');
  }
  if (new Set(project.instances.flatMap(i => [i.id, ...i.carried?.map(part => part.id) ?? []])).size !== project.instances.reduce((count, i) => count + 1 + (i.carried?.length ?? 0), 0)) {
    throw new Error('Duplicate identifiers in project.');
  }
  const groups = new Map<string, Instance[]>();
  let family: Family | undefined;
  for (const i of project.instances) if (i.stack) groups.set(i.stack, [...(groups.get(i.stack) ?? []), i]);
  const persistent = new Map((project.stacks ?? []).map(record => [record.id, record]));
  if (persistent.size !== (project.stacks ?? []).length) throw new Error('Duplicate persistent stack identifiers.');
  for (const record of persistent.values()) if (record.bag && componentIds.get(record.bag)?.kind !== 'bag') throw new Error('A bag on the table shows a component that is not a bag.');
  for (const [stack, group] of groups) {
    const record = persistent.get(stack);
    if (group.some(i => !(i.empty ? emptyPieceComponent(project, i, 0, family ??= buildFamily(project.instances)) : componentIds.get(i.componentId)!).stackable)) throw new Error('Incompatible components in stack.');
    if (record ? group.some(i => i.stackFilter) : group.some(i => !sameFilter(i.stackFilter, group[0].stackFilter))) throw new Error('Every piece in a stack must share its stack filter.');
    if (record ? group.some(i => i.stackSearchFlip !== undefined) : group.some(i => i.stackSearchFlip !== group[0].stackSearchFlip)) throw new Error('Every piece in a stack must share how searching it shows them.');
    if (group.some(i => !!i.stackReversed !== !!group[0].stackReversed)) throw new Error('Inconsistent stack orientation.');
  }
  if (project.instances.some(i => !i.stack && i.stackReversed)) throw new Error('Only stacks can have a stack orientation.');
  if (project.instances.some(i => !i.stack && i.stackFilter)) throw new Error('Only stacks can have a stack filter.');
  if (project.instances.some(i => !i.stack && i.stackSearchFlip !== undefined)) throw new Error('Only stacks can say how searching them shows their pieces.');
  validateParents(project);
  validateScripting(project);
  validateGrids(project.grids);
  validatedComponents.add(project.components);
  return project;
}

function validateScripting(project: Project) {
  if (new Set((project.scripts ?? []).map(script => script.id)).size !== (project.scripts ?? []).length) throw new Error('Duplicate script identifiers.');
  const converters = project.converters ?? [];
  if (new Set(converters.map(converter => converter.id)).size !== converters.length) throw new Error('Duplicate converter identifiers.');
  if (new Set(converters.map(converter => converter.name.toLowerCase())).size !== converters.length) throw new Error('Two converters have the same name.');
  if (project.memory) {
    const depth = (value: MemoryValue, level: number): void => {
      if (level > 64) throw new Error('Memory nests more than 64 levels deep.');
      if (value && typeof value === 'object') for (const item of Array.isArray(value) ? value : Object.values(value)) depth(item, level + 1);
    };
    depth(project.memory, 0);
    if (JSON.stringify(project.memory).length > MAX_MEMORY_BYTES) throw new Error('Memory can hold at most 512 KB of JSON.');
  }
}

/** Reads the value at a memory path (lists index from 1). */
export function memoryAt(memory: Memory | undefined, path: MemoryPath): MemoryValue | undefined {
  let current: MemoryValue | undefined = memory;
  for (const key of path) {
    if (current === undefined || typeof current !== 'object') return undefined;
    current = Array.isArray(current) ? typeof key === 'number' ? current[key - 1] : undefined : typeof key === 'string' ? current[key] : current[String(key)];
  }
  return current;
}

/** A deep copy of a memory value. Memory is plain data, and the server module's runtime has no structuredClone. */
function copyMemoryValue<T extends MemoryValue>(value: T): T {
  if (Array.isArray(value)) return value.map(copyMemoryValue) as T;
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copyMemoryValue(item)])) as T;
  return value;
}

/**
 * Sets (or, without a value, removes) the value at a memory path, creating tables on the way. Positions in lists count
 * from 1; setting the position after the last appends, and removing one closes the gap.
 */
export function setMemory(memory: Memory | undefined, path: MemoryPath, value: MemoryValue | undefined): Memory | undefined {
  if (!path.length) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Memory must be a table of named values.');
    return Object.keys(value).length ? copyMemoryValue(value) as Memory : undefined;
  }
  const root = copyMemoryValue((memory ?? {}) as MemoryTable) as Memory;
  let parent: MemoryValue = root;
  for (let index = 0; index < path.length - 1; index++) {
    const key = path[index], next = path[index + 1];
    const container = parent as Record<string, MemoryValue> | MemoryValue[];
    let child: MemoryValue | undefined = Array.isArray(container) ? typeof key === 'number' ? container[key - 1] : undefined : container[String(key)];
    if (child === undefined || typeof child !== 'object') {
      if (value === undefined) return Object.keys(root).length ? root : undefined;
      child = typeof next === 'number' ? [] : {};
      if (Array.isArray(container)) {
        if (typeof key !== 'number' || key > container.length + 1) throw new Error(`Memory path ${memoryPathText(path)} skips positions in a list.`);
        container[key - 1] = child;
      } else container[String(key)] = child;
    }
    parent = child;
  }
  const key = path.at(-1)!;
  if (Array.isArray(parent)) {
    if (typeof key !== 'number') throw new Error(`Memory path ${memoryPathText(path)} names a key in a list.`);
    if (value === undefined) { if (key <= parent.length) parent.splice(key - 1, 1); }
    else if (key > parent.length + 1) throw new Error(`Memory path ${memoryPathText(path)} skips positions in a list.`);
    else parent[key - 1] = copyMemoryValue(value);
  } else if (value === undefined) delete (parent as Record<string, MemoryValue>)[String(key)];
  else (parent as Record<string, MemoryValue>)[String(key)] = copyMemoryValue(value);
  return Object.keys(root).length ? root : undefined;
}

/** A memory path as Lua would write it, such as `score.red` or `log[2]`. */
export function memoryPathText(path: MemoryPath): string {
  return path.map((key, index) => typeof key === 'number' ? `[${key}]` : /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${index ? '.' : ''}${key}` : `[${JSON.stringify(key)}]`).join('') || 'memory';
}

/** Adds lines to the script log, merging repeats of the last line and keeping the newest entries. */
export function appendScriptLog(log: ScriptLogEntry[] | undefined, entries: Omit<ScriptLogEntry, 'seq'>[]): ScriptLogEntry[] | undefined {
  if (!entries.length) return log;
  const next = [...log ?? []];
  let seq = next.at(-1)?.seq ?? 0;
  for (const entry of entries) {
    const last = next.at(-1), text = entry.text.slice(0, 4000);
    if (last && last.text === text && last.level === entry.level && last.player === entry.player && JSON.stringify(last.to) === JSON.stringify(entry.to)) next[next.length - 1] = { ...last, seq: ++seq, count: (last.count ?? 1) + 1 };
    else next.push({ ...entry, text, seq: ++seq });
  }
  return next.slice(-SCRIPT_LOG_LIMIT);
}

/** A component's stack tags (its legacy single tag included). */
export function componentTags(component: Pick<Component, 'stackTag' | 'stackTags'>): string[] {
  return normalizeTags([...component.stackTags ?? [], ...component.stackTag ? [component.stackTag] : []]);
}

/** The filter a new stack of these components gets: any of the tags they all share (untagged pieces don't count). */
export const newStackFilter = (components: Component[]): TagFilter => filterFromTags(commonTags(components.map(componentTags)).tags);

/** A persistent stack's own filter: its record's, or its legacy single tag. Undefined when it has neither. */
const recordFilter = (record: Pick<PersistentStack, 'tag' | 'filter'>): TagFilter | undefined => record.filter ?? (record.tag ? filterFromTags([record.tag]) : undefined);

/**
 * The filter deciding which pieces may join a stack (by id): a persistent stack's record filter, or the filter its
 * pieces share. Stacks from before filters (and persistent stacks without one) take their pieces' shared tags.
 */
export function stackFilterOf(project: Pick<Project, 'instances' | 'components' | 'stacks' | 'memory' | 'converters'>, stackId: string): TagFilter {
  const record = project.stacks?.find(stack => stack.id === stackId);
  const members = project.instances.filter(i => i.stack === stackId);
  const own = record ? recordFilter(record) : members[0]?.stackFilter;
  if (own) return own;
  return newStackFilter(members.flatMap(i => project.components.filter(c => c.id === i.componentId).map(c => pieceComponent(project, i, c))));
}

/** Whether searching a stack (by id) shows its flippable pieces turned over: unless its record or pieces say not to. */
export function stackSearchFlipOf(project: Pick<Project, 'instances' | 'stacks'>, stackId: string): boolean {
  const record = project.stacks?.find(stack => stack.id === stackId);
  return record ? record.searchFlip !== false : project.instances.find(i => i.stack === stackId)?.stackSearchFlip !== false;
}

/** Whether pieces of these components may go into an empty persistent stack. */
export function fitsPersistentStack(record: Pick<PersistentStack, 'tag' | 'filter'>, components: Component[]): boolean {
  return components.every(c => c.stackable && matchesTags(recordFilter(record), componentTags(c)));
}

/**
 * Why `moving` can't go onto `target` (a stack, or a loose piece they would form a new stack with), or undefined when
 * they can. Locks and hands are checked by the commands themselves.
 */
export function stackJoinError(project: Pick<Project, 'instances' | 'components' | 'stacks' | 'memory' | 'converters'>, target: Instance, moving: Instance[]): string | undefined {
  const comp = (item: Instance) => componentOfPiece(project as Project, item)!;
  const members = target.stack ? project.instances.filter(i => i.stack === target.stack) : [target];
  const bag = target.stack ? project.stacks?.find(record => record.id === target.stack && record.bag) : undefined;
  const blocked = [...members, ...moving].map(comp).find(c => !c.stackable);
  if (blocked) return `${blocked.name} can't be stacked.`;
  const refused = bag && infiniteRefusal(project, bag, moving);
  if (refused) return refused;
  if (target.stack) {
    const filter = stackFilterOf(project, target.stack);
    const outsider = moving.map(comp).find(c => !matchesTags(filter, componentTags(c)));
    return outsider && `${outsider.name} doesn't fit this stack (it takes ${describeFilter(filter)}).`;
  }
  return commonTags([...members, ...moving].map(i => componentTags(comp(i)))).shared ? undefined : 'These pieces have no stack tag in common.';
}

/**
 * Merging stacks gives the merged stack a new id. When the pieces of a persistent stack end up together in such a stack,
 * it takes the persistent stack's id, so the stack stays persistent; where two persistent stacks merged, the one at the
 * bottom keeps the pieces and the other stays behind, empty.
 */
function keepPersistentStacks(source: Project, p: Project) {
  const records = p.stacks ?? [];
  if (!records.length) return;
  const before = new Map(source.instances.map(i => [i.id, i.stack]));
  const ids = new Set(records.map(record => record.id));
  // Persistent stacks that still have pieces under their own id keep them.
  const taken = new Set(p.instances.flatMap(i => i.stack && ids.has(i.stack) ? [i.stack] : []));
  const merged = new Map<string, Instance[]>();
  for (const i of p.instances) if (i.stack && !ids.has(i.stack)) merged.set(i.stack, [...merged.get(i.stack) ?? [], i]);
  for (const members of merged.values()) {
    const bottom = [...members].sort((a, b) => a.order - b.order)[0];
    const owner = records.find(record => !taken.has(record.id) && before.get(bottom.id) === record.id)
      ?? records.find(record => !taken.has(record.id) && members.some(i => before.get(i.id) === record.id));
    if (!owner) continue;
    members.forEach(i => { i.stack = owner.id; });
    taken.add(owner.id);
  }
}

/**
 * Every piece of an ordinary stack shares its bottom piece's filter and search setting (so merged stacks keep those of
 * the stack they went onto); persistent stacks keep theirs on their record, and pieces outside stacks have none.
 */
function normalizeStackFilters(p: Project) {
  const persistent = new Set((p.stacks ?? []).map(record => record.id));
  const bottoms = new Map<string, Instance>();
  for (const item of p.instances) if (item.stack && (!bottoms.has(item.stack) || item.order < bottoms.get(item.stack)!.order)) bottoms.set(item.stack, item);
  for (const item of p.instances) {
    const bottom = item.stack && !persistent.has(item.stack) ? bottoms.get(item.stack)! : undefined;
    if (bottom?.stackFilter) item.stackFilter = bottom.stackFilter; else delete item.stackFilter;
    if (bottom?.stackSearchFlip === false) item.stackSearchFlip = false; else delete item.stackSearchFlip;
  }
}

/** Persistent stacks with pieces follow their bottom piece; empty ones keep their place. Bags keep their own turn and size. */
function syncPersistentStacks(p: Project) {
  if (!p.stacks?.length) { delete p.stacks; return; }
  for (const record of p.stacks) {
    const bottom = p.instances.filter(i => i.stack === record.id).sort((a, b) => a.order - b.order)[0];
    if (bottom) Object.assign(record, record.bag ? { x: bottom.x, y: bottom.y, componentId: bottom.componentId } : { x: bottom.x, y: bottom.y, rotation: bottom.rotation, scale: bottom.scale, componentId: bottom.componentId });
  }
}

/**
 * Saves from before bags held stackable pieces only (they took any piece): the components of what bags hold, and of
 * what infinite bags hand out, become stackable, so those projects and rooms still load.
 */
export function upgradeBagContents<T extends Pick<Project, 'components' | 'instances' | 'stacks'>>(project: T): T {
  const bags = new Set((project.stacks ?? []).filter(record => record.bag).map(record => record.id));
  const held = new Set(project.instances.filter(item => item.stack && bags.has(item.stack)).map(item => item.componentId));
  for (const component of project.components) if (component.bag?.infinite) held.add(component.bag.infinite.componentId);
  if (!project.components.some(component => held.has(component.id) && !component.stackable)) return project;
  return { ...project, components: project.components.map(component => held.has(component.id) && !component.stackable ? { ...component, stackable: true } : component) };
}

/** The piece an infinite bag hands out (its component and variant), if the bag is infinite. */
export function bagTemplate(project: Pick<Project, 'components'>, record: Pick<PersistentStack, 'bag'>) {
  const bag = record.bag ? project.components.find(c => c.id === record.bag) : undefined;
  return bag?.bag?.infinite;
}
/** Why these pieces can't go into this bag: an infinite bag only takes back copies of the piece it hands out. */
function infiniteRefusal(project: Pick<Project, 'components'>, record: Pick<PersistentStack, 'bag'>, moving: Instance[]): string | undefined {
  const template = bagTemplate(project, record);
  if (!template || moving.every(i => i.componentId === template.componentId && i.row === template.row)) return undefined;
  const name = project.components.find(c => c.id === template.componentId)?.name ?? 'its own piece';
  return `This bag only takes back ${name}.`;
}
/** A seeded shuffle (mulberry32), the same on every device for the same seed. */
function seededOrder<T>(items: T[], seed: number): T[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
/**
 * Bags after every command: a bag whose component is gone becomes an ordinary persistent stack; pieces that go into a
 * bag are shuffled in (seeded by the command, so every device agrees), so taking from a bag takes a random piece; and
 * an infinite bag always holds exactly one copy of its piece: taking it leaves a new one (its id follows from the bag's,
 * so every device makes the same), and copies put back are absorbed.
 */
function normalizeBags(source: Project, p: Project, command: Command) {
  // A bag whose component is gone empties out where it stood.
  const gone = new Set((p.stacks ?? []).filter(record => record.bag && p.components.find(c => c.id === record.bag)?.kind !== 'bag').map(record => record.id));
  if (gone.size) {
    p.stacks = p.stacks!.filter(record => !gone.has(record.id));
    for (const item of p.instances) if (item.stack && gone.has(item.stack)) Object.assign(item, { stack: null, stackReversed: false });
  }
  for (const record of p.stacks ?? []) {
    if (!record.bag) continue;
    const members = p.instances.filter(i => i.stack === record.id).sort((a, b) => a.order - b.order);
    const template = bagTemplate(p, record);
    if (template) {
      const copies = members.filter(i => i.componentId === template.componentId && i.row === template.row);
      if (copies.length > 1) { const extra = new Set(copies.slice(1).map(i => i.id)); p.instances = p.instances.filter(i => !extra.has(i.id)); }
      if (!copies.length) {
        let n = 1;
        while (p.instances.some(i => i.id === `${record.id}-${n}` || i.stack === `${record.id}-${n}`)) n++;
        p.instances.push({ id: `${record.id}-${n}`, componentId: template.componentId, row: template.row, x: record.x, y: record.y, rotation: record.rotation,
          scale: record.scale ?? 1, flipped: false, holder: null, stack: record.id, order: members.length, locked: false });
      }
      continue;
    }
    const before = new Set(source.instances.filter(i => i.stack === record.id).map(i => i.id));
    if (members.length < 2 || members.every(i => before.has(i.id))) continue;
    let seed = 0x811c9dc5;
    const text = `${JSON.stringify(command)}|${record.id}|${members.length}`;
    for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 0x01000193);
    seededOrder(members, seed).forEach((item, order) => { item.order = order; });
  }
}

function validateParents(project: Project) {
  if (project.groups?.length || project.instances.some(item => item.group !== undefined)) throw new Error('Older saves’ piece groups must be upgraded to empty pieces first (upgradeGroups).');
  const byId = new Map(project.instances.map(item => [item.id, item]));
  for (const item of project.instances) {
    let depth = 0;
    for (let at = item.parent; at; at = byId.get(at)?.parent) {
      if (!byId.has(at)) throw new Error('A piece references a missing parent.');
      if (at === item.id || ++depth > 64) throw new Error('Pieces cannot hold themselves or nest more than 64 levels deep.');
    }
  }
  const stackParents = new Map<string, string>();
  for (const item of project.instances) {
    if (!item.stack || item.holder) continue;
    const seen = stackParents.get(item.stack);
    if (seen !== undefined && seen !== (item.parent ?? '')) throw new Error('Every piece in a stack must share its parent.');
    stackParents.set(item.stack, item.parent ?? '');
  }
}

/**
 * The project as a seat plays it: each piece's `locked`, `orderLocked` and `hidden` say whether its own settings or
 * those of the pieces holding it cover that seat (with no seat, only settings for everyone do; a combined piece's parts
 * go by it), and the seat lists are left out. The saved project keeps the settings themselves. Returns `p` itself when
 * there's nothing to resolve.
 */
export function withGroupLocks(p: Project, seat?: string): Project {
  const set = (holder: Instance) => ACCESS_KINDS.some(kind => scopeActive(scopeOf(holder, kind)));
  if (!p.instances.some(set)) return p;
  let changed = false;
  const instances = p.instances.map(item => {
    const locked = covers(item, p.instances, 'lock', seat), orderLocked = covers(item, p.instances, 'orderLock', seat), hidden = covers(item, p.instances, 'hide', seat);
    if (item.locked === locked && !!item.orderLocked === orderLocked && !!item.hidden === hidden && !item.lockPlayers && !item.orderLockPlayers && !item.hidePlayers && !item.hiddenFrom) return item;
    changed = true;
    const { lockPlayers: _lock, orderLockPlayers: _order, hidePlayers: _hide, hiddenFrom: _from, orderLocked: _ordered, hidden: _hidden, ...rest } = item;
    return { ...rest, locked, ...orderLocked ? { orderLocked } : {}, ...hidden ? { hidden } : {} };
  });
  return changed ? { ...p, instances } : p;
}

/** Rotations land on tenths of a degree, so steps such as 3 × 0.1 or 360 / 7 don't leave floating-point leftovers. */
export const snapAngle = (degrees: number) => { const snapped = Math.round(degrees * 10) / 10; return snapped === 0 ? 0 : snapped; };

/** Stacks take their bottom piece's layer, under or over the table's grids (see `underGrids`); held pieces keep theirs for when they're back. */
function normalizeGridLayers(p: Project) {
  if (!p.instances.some(item => item.underGrids)) return;
  const bottoms = new Map<string, Instance>();
  for (const item of p.instances) if (item.stack && !item.holder && (!bottoms.has(item.stack) || item.order < bottoms.get(item.stack)!.order)) bottoms.set(item.stack, item);
  for (const item of p.instances) {
    if (item.stack && !item.holder ? bottoms.get(item.stack)?.underGrids : item.underGrids) item.underGrids = true;
    else delete item.underGrids;
  }
}

/** Table order with every parent right under what it holds (see gatherFamilies), boards and held pieces first. */
export function gatherGroups(p: Project): Instance[] {
  const kinds = new Map(p.components.map(component => [component.id, component.kind]));
  return gatherFamilies(p, item => kinds.get(item.componentId) === 'board');
}

const componentLookups = new WeakMap<readonly Component[], Map<string, Component>>();
/** The component with this id, looked up once per components array. */
export function componentById(components: readonly Component[], key: string): Component | undefined {
  let lookup = componentLookups.get(components);
  if (!lookup) componentLookups.set(components, lookup = new Map(components.map(component => [component.id, component])));
  return lookup.get(key);
}

type PieceContext = Pick<Project, 'components' | 'instances' | 'memory' | 'converters'>;
/**
 * A piece's component as the table's rules see it: its component with its bindings set for that piece (see
 * pieceComponent), or for an empty piece the component it stands for (see emptyPieceComponent).
 */
export function componentOfPiece(project: PieceContext, item: Instance, depth = 0, family?: Family): Component | undefined {
  if (item.empty) return depth > 32 ? undefined : emptyPieceComponent(project, item, depth, family);
  const c = componentById(project.components, item.componentId);
  return c && pieceComponent(project, item, c);
}

/** What an empty piece does until it has children (a blank component's Behavior tab). */
const EMPTY_DEFAULTS = { flippable: true, hand: true, hideInHand: true, stackable: true, shufflable: true } satisfies EmptyBehavior;
export const EMPTY_BEHAVIOR_KEYS = Object.keys(emptyBehaviorSchema.shape) as (keyof EmptyBehavior)[];
const emptyComponents = new WeakMap<readonly Instance[], WeakMap<Instance, Component>>();
/**
 * The component an empty piece stands for: as big as what it holds (the box around it in its own frame, its pivot at
 * the piece's X/Y), drawing nothing, with its own Behavior-tab settings or those of its reference child (or its
 * topmost one; a blank component's while it has none). Kept per pieces array and piece, unless `family` (the pieces'
 * lookups as they are now) is given: a command changes its pieces as it runs.
 */
export function emptyPieceComponent(project: PieceContext, item: Instance, depth = 0, given?: Family): Component {
  let byItem = given ? undefined : emptyComponents.get(project.instances);
  if (!byItem && !given) emptyComponents.set(project.instances, byItem = new WeakMap());
  const known = byItem?.get(item);
  if (known) return known;
  const family = given ?? familyOf(project.instances);
  const children = [...family.children.get(item.id) ?? []].reverse();
  const carriedChildren = (item.carried ?? []).filter(part => part.parent === item.id).reverse() as Instance[];
  let behavior: EmptyBehavior = EMPTY_DEFAULTS, stackTag = '';
  if (item.empty?.behavior) behavior = { ...EMPTY_DEFAULTS, ...item.empty.behavior };
  else {
    const candidates = [...children.filter(child => !child.holder), ...carriedChildren, ...children.filter(child => child.holder)];
    const reference = candidates.find(child => child.id === item.empty?.reference) ?? candidates[0];
    const source = reference && componentOfPiece(project, reference, depth + 1, given);
    if (source) {
      behavior = Object.fromEntries(EMPTY_BEHAVIOR_KEYS.flatMap(key => source[key] === undefined ? [] : [[key, source[key]]])) as EmptyBehavior;
      stackTag = source.stackTag;
    }
  }
  // What it holds, in its own frame: its table descendants, or what it carries.
  const parts = item.carried?.length ? item.carried.map(part => ({ piece: part as Instance, pose: part as Pose }))
    : descendantsOf(family, item.id).filter(piece => !piece.holder).map(piece => ({ piece, pose: partOf(item, piece) }));
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const { piece, pose } of parts) {
    if (piece.empty) continue;
    const c = componentOfPiece(project, piece, depth + 1, given);
    if (!c) continue;
    const bounds = pieceBounds(pose, c);
    left = Math.min(left, bounds.left); top = Math.min(top, bounds.top); right = Math.max(right, bounds.right); bottom = Math.max(bottom, bounds.bottom);
  }
  if (!Number.isFinite(left)) { left = -30; top = -30; right = 30; bottom = 30; }
  const width = Math.max(20, right - left), height = Math.max(20, bottom - top);
  const c: Component = {
    id: EMPTY_PIECE, name: item.empty?.name ?? 'Empty', kind: 'artwork', width, height, color: 'transparent', front: [], back: [], csv: '', rows: [],
    flippable: true, hand: true, hideInHand: true, stackable: true, shufflable: true, stackTag, clipContent: false,
    ...behavior, pivotX: -left / width, pivotY: -top / height,
  };
  byItem?.set(item, c);
  return c;
}

/**
 * Older saves' Pieces-panel groups as empty pieces (same ids, unless a piece already has one): each in the middle of its
 * table pieces, with the group's name, locks and hiding, holding its pieces and subgroups. A combined group combines
 * them and copies its reference's settings, and the pieces it carried along come back to the table.
 */
export function upgradeGroups<T extends Pick<Project, 'instances' | 'components'> & { groups?: PieceGroup[] }>(project: T): T {
  const groups = project.groups ?? [];
  if (!groups.length && !project.instances.some(item => item.group !== undefined)) return project;
  const taken = new Set(project.instances.map(item => item.id));
  const ids = new Map(groups.map(group => [group.id, taken.has(group.id) ? uid('empty') : group.id]));
  const groupOf = new Map([...ids].map(([key, value]) => [value, key]));
  const byGroup = new Map(groups.map(group => [group.id, group]));
  const stowed = groups.flatMap(group => group.combined?.stowed ?? []).map(item => ({ ...item, holder: null, stack: null }));
  const instances: Instance[] = [...project.instances, ...stowed].map(item => {
    const { group, ...rest } = item;
    return group && ids.has(group) && !rest.parent ? { ...rest, parent: ids.get(group)! } : rest;
  });
  const members = new Map<string, Instance[]>();
  for (const item of instances) if (!item.holder) {
    const seen = new Set<string>();
    for (let at = item.parent ? groupOf.get(item.parent) : undefined; at && !seen.has(at); at = byGroup.get(at)?.parent ?? undefined) {
      seen.add(at); members.set(at, [...members.get(at) ?? [], item]);
    }
  }
  const middle = (values: number[]) => values.length ? Math.round((Math.min(...values) + Math.max(...values)) / 2 * 1000) / 1000 : 0;
  const empties = new Map(groups.map(group => {
    const inside = members.get(group.id) ?? [];
    const empty: Instance = {
      id: ids.get(group.id)!, componentId: EMPTY_PIECE, row: 0, x: middle(inside.map(item => item.x)), y: middle(inside.map(item => item.y)),
      rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: !!group.locked,
      ...group.lockPlayers ? { lockPlayers: group.lockPlayers } : {}, ...group.orderLocked ? { orderLocked: true } : {},
      ...group.orderLockPlayers ? { orderLockPlayers: group.orderLockPlayers } : {}, ...group.hidden ? { hidden: true } : {},
      ...group.hidePlayers ? { hidePlayers: group.hidePlayers } : {}, ...group.parent && ids.has(group.parent) ? { parent: ids.get(group.parent)! } : {},
      empty: { name: group.name, ...group.combined ? { reference: group.combined.reference } : {} }, ...group.combined ? { combine: true as const } : {},
    };
    return [group.id, empty];
  }));
  // Each empty piece goes right under the first of its pieces in table order (with the empty pieces around it).
  const ordered: Instance[] = [], placed = new Set<string>();
  const placeEmpty = (key: string | undefined) => {
    if (!key || placed.has(key) || !empties.has(key)) return;
    placed.add(key);
    placeEmpty(byGroup.get(key)?.parent ?? undefined);
    ordered.push(empties.get(key)!);
  };
  for (const item of instances) { if (!item.holder) placeEmpty(item.parent ? groupOf.get(item.parent) : undefined); ordered.push(item); }
  for (const key of empties.keys()) placeEmpty(key);
  const { groups: _groups, ...rest } = project;
  const kinds = new Map(project.components.map(component => [component.id, component.kind]));
  return { ...rest, instances: gatherFamilies({ instances: ordered }, item => kinds.get(item.componentId) === 'board') } as unknown as T;
}

/** Whether two JSON values hold the same data: keys in any order, and a key set to undefined counts as absent. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameData(value, b[index]));
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  let keys = 0;
  for (const key in left) {
    if (left[key] === undefined) continue;
    keys++;
    if (!sameData(left[key], right[key])) return false;
  }
  for (const key in right) if (right[key] !== undefined) keys--;
  return keys === 0;
}

/** Reuses previous records (by id) whose data is unchanged, and the previous list when nothing in it changed. */
export function shareRecords<T extends { id: string }>(previous: readonly T[] | undefined, next: T[]): T[] {
  if (!previous || next === previous) return next;
  const known = new Map(previous.map(record => [record.id, record]));
  const shared = next.map(record => {
    const old = known.get(record.id);
    return old && old !== record && sameData(old, record) ? old : record;
  });
  return shared.length === previous.length && shared.every((record, index) => record === previous[index]) ? previous as T[] : shared;
}
/** Reuses previous component objects whose content is unchanged (and the previous array when nothing changed). */
export const shareComponents = (previous: Component[], next: Component[]): Component[] => shareRecords(previous, next);

/**
 * Gives `next` back the objects of `previous` whose data it left as it was: pieces, seats, groups, stacks, grids and
 * components, the settings, and each list itself when nothing in it changed. Commands work on a parsed copy of the whole
 * project, and room updates arrive as one, so without this every piece would be a new object after any change, and every
 * memoized table piece and Pieces panel row would render again. Changes `next` (a fresh copy) in place and returns it.
 */
export function shareUnchanged(previous: Project, next: Project): Project {
  if (next === previous) return next;
  next.instances = shareRecords(previous.instances, next.instances);
  next.players = shareRecords(previous.players, next.players);
  next.components = shareRecords(previous.components, next.components);
  if (next.groups) next.groups = shareRecords(previous.groups, next.groups);
  if (next.stacks) next.stacks = shareRecords(previous.stacks, next.stacks);
  if (next.grids) next.grids = shareRecords(previous.grids, next.grids);
  if (next.settings !== previous.settings && sameData(previous.settings, next.settings)) next.settings = previous.settings;
  return next;
}

/** Whether these components can form a stack: all stackable, with the tagged ones sharing at least one stack tag. */
export function canStack(components: Component[]): boolean {
  if (!components.length || components.some(c => !c.stackable)) return false;
  return commonTags(components.map(componentTags)).shared;
}

export function stackMembers(project: Project, instance: Instance): Instance[] {
  return (instance.stack ? project.instances.filter(i => i.stack === instance.stack) : [instance]).sort((a, b) => a.order - b.order);
}
export function visibleStackMembers(project: Project, instance: Instance): Instance[] {
  const members = stackMembers(project, instance);
  return instance.stack && instance.stackReversed ? members.reverse() : members;
}
export function visibleBack(instance: Pick<Instance, 'flipped' | 'stack' | 'stackReversed'>): boolean {
  return instance.flipped !== !!(instance.stack && instance.stackReversed);
}

const designCommands = new Set<Command['type']>(['component', 'addComponents', 'syncLinkedComponents', 'removeComponent', 'reorderComponent']);

/**
 * Applies a command, with the project's scripts: `call`, `tick` and script changes run Lua, and other commands give
 * scripts' event handlers (onDraw, onMove, ...) a chance to react. See src/scripting.ts.
 */
export function applyCommand(source: Project, raw: Command, actor?: string): Project {
  return shareUnchanged(source, runCommand(source, commandSchema.parse(raw), actor, applyTableCommand));
}

/** The state undo should go back to after `project`, when a script kept some of its changes out of undo. */
export { undoBaseOf } from './scripting';

/** Applies one command to the table alone, without running scripts. Scripts' own actions go through here. */
export function applyTableCommand(source: Project, raw: Command, actor?: string): Project {
  const command = commandSchema.parse(raw);
  // Only design commands change components. Other commands keep the source component objects, so memoized
  // faces skip re-rendering and callers can detect design changes by reference; validateProject still checks them.
  const p = designCommands.has(command.type) ? projectSchema.parse(source)
    : { ...projectSchema.omit({ components: true }).parse(source), components: source.components };
  const get = (key: string) => {
    const item = p.instances.find(i => i.id === key);
    if (!item) throw new Error('Component instance no longer exists.');
    return item;
  };
  const editable = (i: Instance) => {
    if (i.holder && i.holder !== actor) throw new Error("Switch to this player's seat to edit their hand.");
  };
  // A piece is held in place by its own lock or by a locked piece holding it.
  // Locks cover the acting seat by the piece's own settings or those of the pieces holding it (see src/access.ts);
  // actions without a seat (scripts) are held only by locks for everyone.
  const lockedByParent = (i: Instance) => !i.holder && !!i.parent && groupCovers(p.instances, i.parent, 'lock', actor);
  const ownLocked = (i: Instance) => appliesTo(scopeOf(i, 'lock'), actor);
  const isLocked = (i: Instance) => covers(i, p.instances, 'lock', actor);
  // A piece keeps its place in the hierarchy (table order and parent) by its own order lock or an order-locked parent.
  const isOrderLocked = (i: Instance) => covers(i, p.instances, 'orderLock', actor);
  const ORDER_LOCKED = 'Its place in the order is locked. Unlock its order first.';
  /** Refuses to move pieces (with everything they hold as one block) to another place in the hierarchy. */
  const keepOrder = (pieces: Instance[]) => {
    if (pieces.some(isOrderLocked)) throw new Error(ORDER_LOCKED);
  };
  // A piece's component as the rules see it (see componentOfPiece): the rules below use its settings. Pieces change as
  // the command runs, so an empty piece's is worked out from the pieces as they are.
  const component = (i: Instance) => {
    const c = componentOfPiece(p, i, 0, i.empty ? buildFamily(p.instances) : undefined);
    if (!c) throw new Error('Component no longer exists.');
    return c;
  };
  // Snaps each moved unit (a stack, or a loose piece) to the grids: the stack's bottom piece decides where it snaps.
  // Units that carry grids snap first, so pieces moved with them land on their grids where they end up; a unit never
  // snaps to its own grids.
  const snapUnits = (items: Instance[]) => {
    const units = new Map<string, Instance[]>();
    for (const item of items) if (!item.holder) units.set(item.stack ?? item.id, item.stack ? stackMembers(p, item) : [item]);
    const carries = (members: Instance[]) => members.some(member => !!component(member).grids?.length);
    for (const members of [...units.values()].sort((a, b) => Number(carries(b)) - Number(carries(a)))) {
      const target = snapTarget(p, component(members[0]), members[0].x, members[0].y, new Set(members.map(member => member.id)));
      if (target) members.forEach(member => Object.assign(member, { x: target.x, y: target.y }, target.rotation === undefined ? {} : { rotation: snapAngle(((target.rotation % 360) + 360) % 360) }));
    }
  };
  // Pieces going onto a target piece or stack must fit its filter (onto a loose piece: share a stack tag with it).
  // A new stack gets the tags its pieces share as its filter; an existing one keeps its own (its bottom piece's).
  const joinFilter = (target: Instance, items: Instance[]) => {
    const problem = stackJoinError(p, target, items);
    if (problem) throw new Error(problem);
    return target.stack ? undefined : newStackFilter([target, ...items].map(component));
  };
  const applyFilter = (stackId: string, filter: TagFilter | undefined) => {
    if (filter) p.instances.filter(i => i.stack === stackId).forEach(i => { i.stackFilter = filter; });
  };
  // When a stack is dismantled or merged, materialize its visible order/faces.
  const materialize = (items: Instance[]) => {
    if (!items[0]?.stackReversed) return;
    [...items].reverse().forEach((item, order) => {
      item.order = order;
      if (component(item).flippable) item.flipped = !item.flipped;
      item.stackReversed = false;
    });
  };
  // Parenting is organisational: it takes whole table stacks (locked pieces too) and never moves anything on the table.
  const familyPieces = (ids: string[]) => {
    const pieces = new Set<Instance>();
    for (const item of [...new Set(ids)].map(get)) {
      if (item.holder) throw new Error('Only table pieces can be moved into other pieces.');
      stackMembers(p, item).forEach(member => pieces.add(member));
    }
    return [...pieces];
  };
  // A parent for pieces: on the table, in no stack, and not one of them or inside one of them.
  const parentFor = (key: string | null, pieces: Instance[]) => {
    if (!key) return undefined;
    const parent = get(key);
    if (parent.holder || parent.stack) throw new Error('Pieces in a hand or a stack can’t hold others.');
    const family = buildFamily(p.instances);
    if (pieces.some(item => item === parent || isInside(family, parent, item.id))) throw new Error('A piece can’t be moved into itself.');
    return parent;
  };
  const setParent = (pieces: Instance[], parent: Instance | undefined) => pieces.forEach(item => { if (parent) item.parent = parent.id; else delete item.parent; });
  // Whether a piece moves with these pieces (everything they hold).
  const inBlock = (pieces: Instance[]) => {
    const family = buildFamily(p.instances), chosen = new Set(pieces);
    pieces.forEach(item => descendantsOf(family, item.id).forEach(child => chosen.add(child)));
    return (item: Instance) => chosen.has(item);
  };
  const setUnderGrids = (items: Instance[], under: boolean) => items.forEach(item => { if (under) item.underGrids = true; else delete item.underGrids; });
  // Table render order works on units: a stack or a single piece. Held pieces and boards (always drawn underneath)
  // are not ordered and keep their places at the start of the array.
  /**
   * Pieces played from a hand land on top, as pieces picked up on the table are raised (see `front`): unless their
   * order is locked (as they are on the table, in their groups) or, joining a stack, the stack's is.
   */
  const raisePlayed = (items: Instance[], stack: Instance[] = []) => {
    if (stack.some(isOrderLocked)) return;
    const raised = items.filter(item => !isOrderLocked(item));
    if (raised.length) p.instances = [...p.instances.filter(item => !raised.includes(item)), ...raised];
  };
  const tableUnits = () => {
    const units = new Map<string, Instance[]>(), rest: Instance[] = [];
    for (const item of p.instances) {
      if (item.holder || component(item).kind === 'board') { rest.push(item); continue; }
      const key = item.stack ?? item.id;
      units.set(key, [...units.get(key) ?? [], item]);
    }
    return { rest, units: [...units.values()] };
  };
  const drawOrder = (items: Instance[]) => {
    const seen = new Set<string>();
    return items.flatMap(item => {
      if (!item.stack) return [item];
      if (seen.has(item.stack)) return [];
      seen.add(item.stack);
      return items.filter(other => other.stack === item.stack)
        .sort((a, b) => item.stackReversed ? a.order - b.order : b.order - a.order);
    });
  };
  switch (command.type) {
    case 'component': {
      const index = p.components.findIndex(c => c.id === command.component.id);
      assertComponentEdit(p.components, command.component, command.removedDataRow);
      if (command.removedDataRow !== undefined) {
        const previous = p.components[index];
        const removed = command.removedDataRow;
        const remap = (row: number) => Math.min(row > removed ? row - 1 : row, command.component.rows.length - 1);
        p.instances.filter(item => item.componentId === previous.id).forEach(item => { item.row = remap(item.row); });
        for (const owner of [...p.components.filter(item => item.id !== previous.id), command.component]) {
          for (const node of [...owner.front, ...owner.back]) {
            if (node.type === 'component' && node.componentId === previous.id && node.dataSource === 'row') node.dataRow = remap(node.dataRow);
          }
        }
      }
      const before = index < 0 ? undefined : p.components[index];
      if (index < 0) p.components.push(command.component);
      else p.components[index] = command.component;
      // A new pivot keeps the pieces (and the slots and bags drawn with it) where they are, as a layer's does.
      const pivot = componentPivot(command.component);
      if (before && (componentPivot(before).x !== pivot.x || componentPivot(before).y !== pivot.y)) {
        const moved = (place: { x: number; y: number; rotation: number; scale?: number }) => Object.assign(place, repivotedPiece(place, before, command.component));
        p.instances.filter(i => i.componentId === before.id && !i.holder).forEach(moved);
        (p.stacks ?? []).filter(record => (record.bag ?? record.componentId) === before.id).forEach(moved);
      }
      for (const i of p.instances.filter(i => i.componentId === command.component.id)) {
        if (!command.component.flippable) i.flipped = false;
        if (!command.component.hand) i.holder = null;
        if (!command.component.stackable) i.stack = null;
      }
      break;
    }
    case 'addComponents':
    case 'syncLinkedComponents': {
      const ids = new Set<string>();
      for (const component of command.components) {
        if (ids.has(component.id)) throw new Error('Duplicate component identifier.');
        ids.add(component.id);
        const previous = p.components.find(c => c.id === component.id);
        if (command.type === 'addComponents') {
          if (previous) throw new Error('Component identifier already exists.');
          assertUniqueAssetName(p.components, component);
          p.components.push(component);
        } else {
          // A link made by name may gain its project's id; otherwise a refresh keeps the project and component it links.
          const sameProject = (before: NonNullable<Component['source']>, after: NonNullable<Component['source']>) =>
            before.projectId === after.projectId || (!before.projectId && before.projectName === after.projectName);
          if (!component.source || (previous && (!previous.source ||
            !sameProject(previous.source, component.source) || component.source.componentId !== previous.source.componentId))) {
            throw new Error('Only matching read-only component links can be refreshed.');
          }
          if (previous) p.components[p.components.indexOf(previous)] = component;
          else p.components.push(component);
        }
      }
      if (command.type === 'syncLinkedComponents') {
        for (const instance of p.instances.filter(item => ids.has(item.componentId))) {
          const component = p.components.find(c => c.id === instance.componentId)!;
          instance.row = Math.min(instance.row, Math.max(0, component.rows.length - 1));
          if (!component.flippable) instance.flipped = false;
          if (!component.hand) instance.holder = null;
          if (!component.stackable) instance.stack = null;
        }
        for (const component of p.components) for (const node of [...component.front, ...component.back]) {
          if (node.type === 'component' && node.componentId && ids.has(node.componentId) && node.dataSource === 'row') {
            node.dataRow = Math.min(node.dataRow, Math.max(0, p.components.find(c => c.id === node.componentId)!.rows.length - 1));
          }
        }
      }
      break;
    }
    case 'reorderComponent': {
      const moving = p.components.find(c => c.id === command.id);
      if (!moving || !p.components.some(c => c.id === command.targetId)) throw new Error('Component no longer exists.');
      if (command.id === command.targetId) break;
      p.components = p.components.filter(c => c.id !== command.id);
      const index = p.components.findIndex(c => c.id === command.targetId);
      p.components.splice(index + (command.position === 'after' ? 1 : 0), 0, moving);
      break;
    }
    case 'removeComponent': {
      if (!p.components.some(component => component.id === command.id)) throw new Error('Component no longer exists.');
      const referencing = p.components.find(component => [...component.front, ...component.back].some(node => node.type === 'component' && node.componentId === command.id));
      if (referencing) throw new Error(`“${referencing.name}” links this component. Remove or relink that nested instance first.`);
      const handing = p.components.find(component => component.bag?.infinite?.componentId === command.id);
      if (handing) throw new Error(`The bag “${handing.name}” hands out this component. Choose another piece for it first.`);
      for (const component of p.components) for (const node of [...component.front, ...component.back]) {
        if (node.textureId === command.id) { delete node.textureId; node.text = ''; }
        if (node.fontId === command.id) { delete node.fontId; node.font = 'DM Sans'; }
      }
      // Models' materials lose the texture (they keep their colour), and components showing it as a tooltip their tooltip.
      for (const component of p.components) for (const material of component.model?.materials ?? []) if (material.texture === command.id) delete material.texture;
      for (const component of p.components) if (component.tooltip?.popup === command.id) delete component.tooltip;

      p.components = p.components.filter(c => c.id !== command.id);
      if (p.icon === command.id) delete p.icon;
      p.instances = p.instances.filter(i => i.componentId !== command.id);
      break;
    }
    case 'spawn':
      for (const item of command.instances) {
        if (p.instances.some(i => i.id === item.id)) throw new Error('Instance identifier already exists.');
        if (item.holder || item.stack || item.carried) throw new Error('Spawn components onto the table first.');
        component(item);
        p.instances.push(item);
      }
      break;
    case 'paste':
      for (const item of command.instances) {
        if (p.instances.some(i => i.id === item.id)) throw new Error('Instance identifier already exists.');
        if (item.holder || item.carried || ownLocked(item)) throw new Error('Pasted components must be unlocked and on the table.');
        if (item.stack && source.instances.some(existing => existing.stack === item.stack)) throw new Error('Stack identifier already exists.');
        p.instances.push(item);
      }
      // Pasted pieces keep their parents among themselves or on the table (stacks stay together: see normalizeParents).
      for (const item of command.instances) {
        const pasted = p.instances.find(i => i.id === item.id)!;
        const parent = pasted.parent ? p.instances.find(i => i.id === pasted.parent) : undefined;
        if (pasted.parent && (!parent || parent.holder || parent.stack)) delete pasted.parent;
        component(pasted);
      }
      break;
    case 'duplicate': {
      const originals = command.copies.map(copy => get(copy.sourceId));
      if (new Set(command.copies.map(copy => copy.sourceId)).size !== originals.length ||
          new Set(command.copies.map(copy => copy.id)).size !== originals.length ||
          command.copies.some(copy => p.instances.some(i => i.id === copy.id))) throw new Error('Duplicate identifiers in copies.');
      originals.forEach(i => {
        editable(i);
        if (i.stack && stackMembers(p, i).some(member => !originals.includes(member))) throw new Error('Copy the entire stack.');
      });
      const groups = new Map<string, string>();
      command.copies.forEach((copy, index) => {
        const original = originals[index];
        if (original.stack) {
          if (!copy.stack || (groups.has(original.stack) && groups.get(original.stack) !== copy.stack)) throw new Error('Copies must preserve their stack.');
          groups.set(original.stack, copy.stack);
        } else if (copy.stack) throw new Error('Cannot add a copy to a stack.');
      });
      if (new Set(groups.values()).size !== groups.size || [...groups.values()].some(stack => p.instances.some(i => i.stack === stack))) throw new Error('Stack identifier already exists.');
      if (originals.some(i => i.carried?.length)) throw new Error('Put it back on the table first.');
      const copyOf = new Map(command.copies.map((copy, index) => [originals[index].id, copy.id]));
      command.copies.forEach((copy, index) => {
        const original = originals[index], copied: Instance = { ...original, id: copy.id, stack: copy.stack, holder: null, locked: false, x: original.x + command.dx, y: original.y + command.dy };
        // Copies held by copied pieces are held by the copies; others stay beside their originals.
        if (original.parent && copyOf.has(original.parent)) copied.parent = copyOf.get(original.parent);
        if (original.empty) copied.empty = { ...original.empty, ...original.empty.reference && copyOf.has(original.empty.reference) ? { reference: copyOf.get(original.empty.reference) } : {} };
        p.instances.push(copied);
      });
      break;
    }
    case 'front': {
      // Raising is a side effect of picking pieces up, so order-locked pieces simply stay where they are.
      const items = [...new Set(command.ids)].map(get).filter(item => !isOrderLocked(item));
      items.forEach(editable);
      p.instances = [...p.instances.filter(i => !items.includes(i)), ...items];
      break;
    }
    case 'zOrder': {
      const ids = new Set(command.ids.map(key => get(key).id));
      const { rest, units } = tableUnits();
      const chosen = new Set(units.filter(members => members.some(item => ids.has(item.id))));
      chosen.forEach(members => members.forEach(editable));
      keepOrder([...chosen].flat());
      const box = (members: Instance[]) => { const item = members.at(-1)!; return pieceBounds(item, component(item)); };
      const overlaps = (a: Instance[], b: Instance[]) => {
        const first = box(a), second = box(b);
        return first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
      };
      p.instances = [...rest, ...reorder(units, members => chosen.has(members), command.move, overlaps).flat()];
      break;
    }
    case 'extractMove': {
      const item = get(command.id);
      editable(item);
      if (item.holder || isLocked(item)) throw new Error('Only unlocked tabletop components can be moved.');
      if (item.stackReversed && component(item).flippable) item.flipped = !item.flipped;
      Object.assign(item, { stack: null, stackReversed: false, x: command.x, y: command.y });
      if (command.snap) snapUnits([item]);
      break;
    }
    case 'roll': {
      let seed = command.seed >>> 0;
      for (const key of new Set(command.ids)) {
        const item = get(key), c = component(item);
        editable(item);
        if (isLocked(item) || c.kind !== 'dice') throw new Error('Only unlocked dice can be rolled.');
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        item.row = seed % Math.max(c.rows.length, 1);
        item.rolls = (item.rolls ?? 0) + 1;
      }
      break;
    }
    case 'cycleVariant':
      for (const key of new Set(command.ids)) {
        const item = get(key), c = component(item);
        editable(item);
        if (!hasPages(c)) throw new Error('Only books and dice have pages or faces to turn.');
        if (c.kind === 'dice' && isLocked(item)) throw new Error('Unlock this die first.');
        const count = Math.max(c.rows.length, 1);
        item.row = c.kind === 'dice' ? ((item.row + command.delta) % count + count) % count : Math.max(0, Math.min(count - 1, item.row + command.delta));
      }
      break;
    case 'createEmpty': {
      if (p.instances.some(item => item.id === command.id || item.carried?.some(part => part.id === command.id))) throw new Error('Instance identifier already exists.');
      const pieces = familyPieces(command.ids), parent = parentFor(command.parent, pieces);
      keepOrder(pieces);
      // In the middle of what it holds, unless it says where.
      let { x, y } = command;
      if (x === undefined || y === undefined) {
        if (!pieces.length) throw new Error('Choose where to put the empty piece.');
        const boxes = pieces.map(item => pieceBounds(item, component(item)));
        const round = (value: number) => Math.round(value * 1000) / 1000;
        x ??= round((Math.min(...boxes.map(box => box.left)) + Math.max(...boxes.map(box => box.right))) / 2);
        y ??= round((Math.min(...boxes.map(box => box.top)) + Math.max(...boxes.map(box => box.bottom))) / 2);
      }
      const empty: Instance = {
        id: command.id, componentId: EMPTY_PIECE, row: 0, x, y, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false,
        empty: { name: command.name }, ...parent ? { parent: parent.id } : {}, ...pieces.length && pieces.every(item => item.underGrids) ? { underGrids: true } : {},
      };
      // Right under the lowest of its pieces (they're gathered around it afterwards).
      const lowest = pieces.length ? Math.min(...pieces.map(item => p.instances.indexOf(item))) : p.instances.length;
      p.instances.splice(lowest, 0, empty);
      setParent(pieces, empty);
      break;
    }
    case 'renameEmpty': {
      const item = get(command.id);
      if (!item.empty) throw new Error('Only empty pieces have names of their own.');
      item.empty.name = command.name;
      break;
    }
    case 'pieceFamily': {
      const items = [...new Set(command.ids)].map(get);
      if (command.boxSelect !== undefined && items.some(item => !item.empty)) throw new Error('Only empty pieces can be left out of box selections.');
      items.forEach(editable);
      for (const item of items) {
        if (command.boxSelect !== undefined) { if (command.boxSelect) item.empty!.boxSelect = true; else delete item.empty!.boxSelect; }
        if (command.combine !== undefined) { if (command.combine) item.combine = true; else delete item.combine; }
        if (command.follow !== undefined) { if (command.follow) delete item.follow; else item.follow = false; }
      }
      break;
    }
    case 'emptyBehavior': {
      const item = get(command.id);
      if (!item.empty) throw new Error('Only empty pieces have behavior settings of their own.');
      editable(item);
      if (command.behavior === null) delete item.empty.behavior;
      else if (command.behavior) item.empty.behavior = command.behavior;
      if (command.reference === null) delete item.empty.reference;
      else if (command.reference) {
        const held = [...p.instances, ...item.carried ?? []].some(child => child.id === command.reference && child.parent === item.id);
        if (!held) throw new Error('Choose one of the pieces it holds.');
        item.empty.reference = command.reference;
      }
      break;
    }
    case 'persistStack': {
      const records = p.stacks ??= [];
      const items = [...new Set(command.ids)].map(get);
      items.forEach(i => { editable(i); if (isLocked(i) || i.holder) throw new Error('Only unlocked tabletop pieces can form a persistent stack.'); });
      if (!items.every(i => component(i).stackable)) throw new Error('These pieces can\'t be stacked.');
      const stacks = new Set(items.map(i => i.stack));
      let stackId: string;
      if (stacks.size === 1 && items[0].stack && stackMembers(p, items[0]).every(i => items.includes(i))) stackId = items[0].stack;
      else {
        // Stack the pieces first: whole stacks keep their order, the first selected piece goes on the bottom.
        if (items.some(i => i.stack && stackMembers(p, i).some(other => !items.includes(other)))) throw new Error('Select the entire stack.');
        if (!canStack(items.map(component))) throw new Error('These pieces have no stack tag in common.');
        if (p.instances.some(i => i.stack === command.stackId) || records.some(record => record.id === command.stackId)) throw new Error('Stack identifier already exists.');
        items.forEach(i => { i.stackFilter = newStackFilter(items.map(component)); });
        stacks.forEach(stack => { if (stack) materialize(stackMembers(p, items.find(i => i.stack === stack)!)); });
        const seen = new Set<string>();
        const ordered = items.flatMap(item => {
          if (!item.stack) return [item];
          if (seen.has(item.stack)) return [];
          seen.add(item.stack);
          return items.filter(other => other.stack === item.stack).sort((a, b) => a.order - b.order);
        });
        ordered.forEach((i, order) => Object.assign(i, { stack: command.stackId, stackReversed: false, order, x: items[0].x, y: items[0].y }));
        stackId = command.stackId;
      }
      if (records.some(record => record.id === stackId)) throw new Error('This stack is already persistent.');
      const bottom = p.instances.filter(i => i.stack === stackId).sort((a, b) => a.order - b.order)[0];
      records.push({ id: stackId, tag: '', filter: stackFilterOf(p, stackId), ...stackSearchFlipOf(p, stackId) ? {} : { searchFlip: false as const },
        x: bottom.x, y: bottom.y, rotation: bottom.rotation, scale: bottom.scale, componentId: bottom.componentId });
      break;
    }
    case 'unpersistStack': {
      if (!(p.stacks ?? []).some(record => record.id === command.stackId)) throw new Error('This stack isn\'t persistent.');
      // Its pieces keep the filter and search setting as an ordinary stack.
      const filter = stackFilterOf(p, command.stackId), flip = stackSearchFlipOf(p, command.stackId);
      p.instances.filter(i => i.stack === command.stackId).forEach(i => { i.stackFilter = filter; if (!flip) i.stackSearchFlip = false; });
      p.stacks = p.stacks!.filter(record => record.id !== command.stackId);
      break;
    }
    case 'setStackFilter': {
      const record = (p.stacks ?? []).find(item => item.id === command.stackId);
      const members = p.instances.filter(i => i.stack === command.stackId);
      if (!record && !members.length) throw new Error('This stack no longer exists.');
      members.forEach(editable);
      if (record) Object.assign(record, { filter: command.filter, tag: '' });
      else members.forEach(i => { i.stackFilter = command.filter; });
      break;
    }
    case 'setStackSearchFlip': {
      const record = (p.stacks ?? []).find(item => item.id === command.stackId);
      const members = p.instances.filter(i => i.stack === command.stackId);
      if (!record && !members.length) throw new Error('This stack no longer exists.');
      members.forEach(editable);
      if (record) { if (command.flip) delete record.searchFlip; else record.searchFlip = false; }
      else members.forEach(i => { if (command.flip) delete i.stackSearchFlip; else i.stackSearchFlip = false; });
      break;
    }
    case 'moveStack': {
      const record = (p.stacks ?? []).find(item => item.id === command.stackId);
      if (!record) throw new Error('This stack isn\'t persistent.');
      if (p.instances.some(i => i.stack === record.id)) throw new Error('Move the stack by its pieces.');
      Object.assign(record, { x: command.x, y: command.y });
      break;
    }
    case 'dropIntoStack': {
      const record = (p.stacks ?? []).find(item => item.id === command.stackId);
      if (!record) throw new Error('This stack no longer exists.');
      const members = p.instances.filter(i => i.stack === record.id).sort((a, b) => a.order - b.order);
      const items = [...new Set(command.ids)].map(get);
      if (items.some(i => members.includes(i))) throw new Error('Choose a different stack.');
      items.forEach(i => {
        editable(i);
        if (isLocked(i)) throw new Error('Unlock these pieces first.');
        if (i.holder && i.holder !== actor) throw new Error("Switch to this player's seat to play from their hand.");
      });
      if (items.some(i => i.stack && stackMembers(p, i).some(other => !items.includes(other)))) throw new Error('Select the entire stack.');
      if (members.some(i => isLocked(i))) throw new Error('Unlock the stack first.');
      const refused = record.bag && infiniteRefusal(p, record, items);
      if (refused) throw new Error(refused);
      const filter = stackFilterOf(p, record.id), outsider = items.map(component).find(c => !c.stackable || !matchesTags(filter, componentTags(c)));
      if (outsider) throw new Error(outsider.stackable ? `${outsider.name} doesn't fit this stack (it takes ${describeFilter(filter)}).` : `${outsider.name} can't be stacked.`);
      materialize(members);
      new Set(items.flatMap(i => i.stack ? [i.stack] : [])).forEach(stack => materialize(stackMembers(p, items.find(i => i.stack === stack)!)));
      const seen = new Set<string>();
      const ordered = items.flatMap(item => {
        if (!item.stack) return [item];
        if (seen.has(item.stack)) return [];
        seen.add(item.stack);
        return items.filter(other => other.stack === item.stack).sort((a, b) => a.order - b.order);
      });
      const at = members[0] ?? record, played = ordered.filter(i => i.holder);
      ordered.forEach((i, n) => Object.assign(i, { holder: null, stack: record.id, stackReversed: false, order: members.length + n, x: at.x, y: at.y }));
      raisePlayed(played, members);
      break;
    }
    case 'addBag': {
      const bag = p.components.find(c => c.id === command.componentId);
      if (bag?.kind !== 'bag') throw new Error('Only bag components go on the table as bags.');
      if (p.instances.some(i => i.id === command.stackId || i.stack === command.stackId) || p.stacks?.some(record => record.id === command.stackId)) throw new Error('Stack identifier already exists.');
      (p.stacks ??= []).push({ id: command.stackId, tag: '', x: command.x, y: command.y, rotation: 0, scale: 1, bag: bag.id });
      break;
    }
    case 'unwrap': {
      const items = [...new Set(command.ids)].map(get);
      if (items.some(item => item.carried?.length)) throw new Error('Put it back on the table first.');
      const family = buildFamily(p.instances);
      keepOrder(items.flatMap(item => [item, ...family.children.get(item.id) ?? []]));
      items.forEach(editable);
      // Outermost first, so what's taken out of nested pieces goes all the way up.
      const removed = new Set<Instance>();
      for (const item of items.sort((a, b) => ancestorsOf(family, a).length - ancestorsOf(family, b).length)) {
        // Pieces taken out of an outer one already point past it.
        const up = item.parent;
        for (const child of p.instances) if (child.parent === item.id) { if (up) child.parent = up; else delete child.parent; }
        if (item.empty) removed.add(item);
      }
      p.instances = p.instances.filter(item => !removed.has(item));
      break;
    }
    case 'reparent': {
      const pieces = familyPieces(command.ids), parent = parentFor(command.parent, pieces);
      keepOrder(pieces);
      setParent(pieces, parent);
      break;
    }
    case 'arrangePieces': {
      const pieces = familyPieces(command.ids), parent = parentFor(command.parent, pieces);
      keepOrder(pieces);
      setParent(pieces, parent);
      // Next to the target with what it holds: a piece holding others is drawn under them, so above it is above them.
      const targetPieces = command.target.map(get), inTarget = inBlock(targetPieces), target = new Set(targetPieces.map(item => item.id));
      const inMoving = inBlock(pieces);
      // They join the layer of the pieces they're placed next to: under the table's grids, or over them.
      const beside = p.instances.filter(item => target.has(item.id) && !item.holder);
      if (beside.length) setUnderGrids(p.instances.filter(inMoving), command.position === 'above' ? beside.every(item => item.underGrids) : beside.some(item => item.underGrids));
      const { rest, units } = tableUnits();
      const block = units.filter(members => members.some(inMoving)), others = units.filter(members => !block.includes(members));
      block.flat().forEach(editable);
      const targets = others.flatMap((members, index) => members.some(inTarget) ? [index] : []);
      if (!block.length || !targets.length) break;
      const at = command.position === 'above' ? targets.at(-1)! + 1 : targets[0];
      p.instances = [...rest, ...[...others.slice(0, at), ...block, ...others.slice(at)].flat()];
      break;
    }
    case 'gridLayer': {
      const pieces = familyPieces(command.ids);
      const moved = p.instances.filter(inBlock(pieces));
      keepOrder(moved);
      moved.forEach(editable);
      setUnderGrids(moved, command.under);
      // Next to the grids: on top of the pieces under them, or under the pieces over them (boards stay first).
      const chosen = new Set(moved), { rest, units } = tableUnits();
      const block = units.filter(members => members.some(item => chosen.has(item))), others = units.filter(members => !block.includes(members));
      p.instances = [...rest, ...(command.under ? [...others, ...block] : [...block, ...others]).flat()];
      break;
    }
    case 'releaseMany': {
      const items = [...new Set(command.ids)].map(get), held = items.filter(item => item.holder), onTable = items.filter(item => !item.holder);
      items.forEach(item => {
        editable(item);
        if (isLocked(item)) throw new Error(item.holder ? 'Only unlocked held components can be released.' : 'Unlock this component first.');
      });
      if (!held.length) throw new Error('Only unlocked held components can be released.');
      if (onTable.some(item => item.stack && stackMembers(p, item).some(member => !items.includes(member)))) throw new Error('Select the entire stack.');
      held.forEach((item, index) => Object.assign(item, { holder: null, x: command.x + index * 24, y: command.y + index * 24 }));
      onTable.forEach(item => { item.x += command.dx ?? 0; item.y += command.dy ?? 0; });
      if (command.snap) snapUnits(items);
      raisePlayed(held);
      break;
    }
    case 'dropManyFromHand': {
      const items = command.ids.map(get), target = get(command.targetId);
      if (new Set(command.ids).size !== items.length) throw new Error('Choose each held component once.');
      items.forEach(item => {
        editable(item);
        if (!item.holder || isLocked(item)) throw new Error('Only unlocked held components can be released.');
      });
      const targetItems = stackMembers(p, target);
      if (targetItems.some(i => i.holder || isLocked(i))) throw new Error('Select compatible unlocked tabletop components.');
      const filter = joinFilter(target, items);
      if (p.instances.some(i => i.stack === command.stackId && !targetItems.includes(i))) throw new Error('Stack identifier already exists.');
      materialize(targetItems);
      [...stackMembers(p, target), ...items].forEach((item, order) => Object.assign(item, { holder: null, stack: command.stackId, stackReversed: false, order, x: target.x, y: target.y }));
      applyFilter(command.stackId, filter);
      raisePlayed(items, targetItems);
      break;
    }
    case 'transferToHand': {
      if (!p.settings.hands) throw new Error('Enable hands before transferring components.');
      if (!actor || !p.players.some(player => player.id === actor) || !p.players.some(player => player.id === command.playerId)) throw new Error('Choose a valid active player and destination.');
      const items = command.ids.map(get);
      if (command.playerId !== actor && !handPermissions(p, command.playerId).insert && items.some(i => i.holder !== command.playerId)) throw new Error('Inserting into this player’s hand is disabled.');
      if (items.some(i => i.holder && i.holder !== actor && !handPermissions(p, i.holder).take)) throw new Error('Taking from this player’s hand is disabled.');
      if (new Set(command.ids).size !== items.length) throw new Error('Choose each component once.');
      items.forEach(item => {
        if (isLocked(item) || !component(item).hand) throw new Error('Only unlocked components that support hands can be transferred.');
      });
      const remaining = p.instances.filter(i => i.holder === command.playerId && !items.includes(i)).sort((a, b) => a.order - b.order);
      const index = command.index ?? remaining.length;
      if (index > remaining.length) throw new Error('Hand insertion position is out of range.');
      const moving = drawOrder(items);
      moving.forEach(item => {
        if (item.stackReversed && component(item).flippable) item.flipped = !item.flipped;
        if (item.holder !== command.playerId && command.faceUp !== false) item.flipped = false;
        Object.assign(item, { holder: command.playerId, stack: null, stackReversed: false });
      });
      remaining.splice(index, 0, ...moving);
      remaining.forEach((item, order) => { item.order = order; });
      break;
    }
    case 'playVisibleHand': {
      if (!p.settings.hands) throw new Error('Enable hands before playing components.');
      if (!actor || !p.players.some(player => player.id === actor)) throw new Error('Choose a valid active player.');
      const item = get(command.id);
      if (item.holder && item.holder !== actor && !handPermissions(p, item.holder).take) throw new Error('Taking from this player’s hand is disabled.');
      if (!item.holder || isLocked(item)) throw new Error('Only unlocked held components can be released.');
      if (command.targetId) {
        const target = get(command.targetId), members = stackMembers(p, target);
        if (!command.stackId || members.some(i => i.holder || isLocked(i))) throw new Error('Select compatible unlocked tabletop components.');
        const filter = joinFilter(target, [item]);
        if (p.instances.some(i => i.stack === command.stackId && !members.includes(i))) throw new Error('Stack identifier already exists.');
        materialize(members);
        stackMembers(p, target).forEach((i, order) => Object.assign(i, { stack: command.stackId, stackReversed: false, order, x: target.x, y: target.y }));
        Object.assign(item, { holder: null, stack: command.stackId, stackReversed: false, order: members.length, x: target.x, y: target.y });
        applyFilter(command.stackId, filter);
        raisePlayed([item], members);
      } else {
        Object.assign(item, { holder: null, x: command.x, y: command.y });
        if (command.snap) snapUnits([item]);
        raisePlayed([item]);
      }
      break;
    }
    case 'move':
      for (const key of command.ids) {
        const item = get(key);
        editable(item);
        // Its locks are separate from its place on the table, so they change even while the piece is held in place.
        const lockKeys = new Set(['locked', 'lockPlayers', 'orderLocked', 'orderLockPlayers']);
        const locksOnly = Object.keys(command.patch).every(key => lockKeys.has(key));
        if (ownLocked(item) && command.patch.locked !== false && !locksOnly) throw new Error('Unlock this component first.');
        // A piece held by a locked piece can only change its own locks.
        if (lockedByParent(item) && !locksOnly) throw new Error('Unlock the piece holding it first.');
        if (command.patch.flipped !== undefined && !component(item).flippable) throw new Error('This component is not flippable.');
        if ([...command.patch.lockPlayers ?? [], ...command.patch.orderLockPlayers ?? []].some(player => !p.players.some(seat => seat.id === player))) throw new Error('That seat no longer exists.');
        Object.assign(item, command.patch);
        if (command.patch.rotation !== undefined) item.rotation = snapAngle(item.rotation);
      }
      break;
    case 'transform': {
      const selectedIds = new Set(command.ids);
      const positions = command.positions ? new Map(command.positions.map(position => [position.id, position])) : undefined;
      if (positions) {
        if (command.dx !== undefined || command.dy !== undefined) throw new Error('Use absolute positions or relative movement, not both.');
        if (positions.size !== command.positions!.length || positions.size !== selectedIds.size || [...selectedIds].some(key => !positions.has(key))) {
          throw new Error('Provide exactly one destination for each selected piece.');
        }
        const stacks = new Map<string, { x: number; y: number }>();
        for (const key of selectedIds) {
          const item = get(key), destination = positions.get(key)!;
          if (!item.stack) continue;
          if (p.instances.some(member => member.stack === item.stack && !selectedIds.has(member.id))) throw new Error('Select the entire stack.');
          const first = stacks.get(item.stack);
          if (first && (first.x !== destination.x || first.y !== destination.y)) throw new Error('Stack members must move to the same destination.');
          stacks.set(item.stack, destination);
        }
      }
      const flippedStacks = new Set<string>();
      if (command.flip) for (const key of selectedIds) {
        const item = get(key);
        if (item.stack && stackMembers(p, item).some(member => component(member).flippable) && stackMembers(p, item).every(member => selectedIds.has(member.id))) flippedStacks.add(item.stack);
      }
      // What a piece also being transformed holds goes along with it (see followParents), not on its own as well; given
      // its own destination, it goes there.
      const family = positions ? undefined : buildFamily(p.instances);
      for (const key of new Set(command.ids)) {
        const item = get(key);
        editable(item);
        if (family && !item.holder && followsOneOf(family, item, selectedIds)) continue;
        if (isLocked(item)) throw new Error(lockedByParent(item) && !ownLocked(item) ? 'Unlock the piece holding it first.' : 'Unlock this component first.');
        item.x = positions?.get(key)?.x ?? item.x + (command.dx ?? 0);
        item.y = positions?.get(key)?.y ?? item.y + (command.dy ?? 0);
        item.rotation = snapAngle((item.rotation + (command.rotation ?? 0) + (command.turns ?? 0) * (component(item).rotationStep ?? 90)) % 360);
        // Rounding keeps relative factors such as target / current from drifting below the typed value.
        item.scale = Math.round(item.scale * (command.scaleFactor ?? 1) * 1e9) / 1e9;
        if (command.flip && item.stack && flippedStacks.has(item.stack)) item.stackReversed = !item.stackReversed;
        else if (command.flip && component(item).flippable) item.flipped = !item.flipped;
      }
      if (command.snap) snapUnits([...selectedIds].map(get));
      break;
    }
    case 'delete': {
      // What a piece holds on the table goes with it (held pieces stay in their hands).
      const family = buildFamily(p.instances), gone = new Set<Instance>();
      for (const key of command.ids) {
        const item = get(key);
        editable(item);
        gone.add(item);
        descendantsOf(family, item.id).forEach(child => { if (!child.holder) gone.add(child); });
      }
      p.instances = p.instances.filter(i => !gone.has(i));
      break;
    }
    case 'stack': {
      const items = command.ids.map(get);
      // Cards from your hand can be stacked with pieces on the table: the stack is where its first table piece is.
      items.forEach(i => { editable(i); if (isLocked(i)) throw new Error('Only unlocked tabletop components can be stacked.'); });
      const onTable = items.filter(i => !i.holder), played = items.filter(i => i.holder);
      if (items.length && !onTable.length) throw new Error('Only unlocked tabletop components can be stacked.');
      if (items.length < 2 || new Set(command.ids).size !== items.length) throw new Error('Select at least two stackable pieces.');
      const blocked = items.map(component).find(c => !c.stackable);
      if (blocked) throw new Error(`${blocked.name} can't be stacked.`);
      if (!canStack(items.map(component))) throw new Error('These pieces have no stack tag in common.');
      if (items.some(i => i.stack && p.instances.some(other => other.stack === i.stack && !command.ids.includes(other.id)))) throw new Error('Select the entire stack.');
      if (p.instances.some(i => i.stack === command.stackId && !items.includes(i))) throw new Error('Stack identifier already exists.');
      const priorStacks = new Set(items.flatMap(i => i.stack ? [i.stack] : []));
      priorStacks.forEach(stack => materialize(stackMembers(p, items.find(i => i.stack === stack)!)));
      const seenStacks = new Set<string>();
      const ordered = items.flatMap(item => {
        if (!item.stack) return [item];
        if (seenStacks.has(item.stack)) return [];
        seenStacks.add(item.stack);
        return items.filter(other => other.stack === item.stack).sort((a, b) => a.order - b.order);
      });
      const at = onTable[0];
      ordered.forEach((i, order) => Object.assign(i, { holder: null, stack: command.stackId, stackReversed: false, order, x: at.x, y: at.y }));
      // A new stack takes every stack tag its pieces share.
      applyFilter(command.stackId, newStackFilter(items.map(component)));
      raisePlayed(played);
      break;
    }
    case 'dropStack': {
      const target = get(command.targetId);
      const targetItems = stackMembers(p, target);
      const items = command.ids.map(get);
      if (new Set(command.ids).size !== items.length || items.some(i => targetItems.includes(i))) throw new Error('Choose a different stack.');
      if (items.some(i => i.stack && stackMembers(p, i).some(other => !command.ids.includes(other.id)))) throw new Error('Select the entire stack.');
      const combined = [...targetItems, ...items];
      // Pieces from your hand can join too (a drag can carry them with table pieces); the stack itself is on the table.
      combined.forEach(i => { editable(i); if (isLocked(i) || (i.holder && targetItems.includes(i))) throw new Error('Only unlocked tabletop components can be stacked.'); });
      const played = items.filter(i => i.holder);
      const filter = joinFilter(target, items);
      if (p.instances.some(i => i.stack === command.stackId && !combined.includes(i))) throw new Error('Stack identifier already exists.');
      const priorStacks = new Set(combined.flatMap(i => i.stack ? [i.stack] : []));
      priorStacks.forEach(stack => materialize(stackMembers(p, combined.find(i => i.stack === stack)!)));
      const orderedTarget = stackMembers(p, target);
      const seenStacks = new Set<string>();
      const orderedMoving = items.flatMap(item => {
        if (!item.stack) return [item];
        if (seenStacks.has(item.stack)) return [];
        seenStacks.add(item.stack);
        return items.filter(other => other.stack === item.stack).sort((a, b) => a.order - b.order);
      });
      [...orderedTarget, ...orderedMoving].forEach((i, order) => Object.assign(i, { holder: null, stack: command.stackId, stackReversed: false, order, x: target.x, y: target.y }));
      applyFilter(command.stackId, filter);
      raisePlayed(played, orderedTarget);
      break;
    }
    case 'unstack': {
      const items = stackMembers(p, get(command.id));
      materialize(items);
      items.forEach((i, n) => { editable(i); if (isLocked(i)) throw new Error('Unlock the stack first.'); Object.assign(i, { stack: null, x: i.x + n * 36, y: i.y + n * 12 }); });
      break;
    }
    case 'shuffle': {
      const items = stackMembers(p, get(command.id));
      if (!items.every(i => component(i).shufflable)) throw new Error('This stack cannot be shuffled.');
      let seed = command.seed >>> 0;
      for (let n = items.length - 1; n > 0; n--) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const j = seed % (n + 1);
        [items[n], items[j]] = [items[j], items[n]];
      }
      items.forEach((i, n) => { editable(i); i.order = n; i.shuffles = (i.shuffles ?? 0) + 1; });
      break;
    }
    case 'reorder': {
      const items = command.ids.map(get);
      if (!items.length || !items[0].stack || items.some(i => i.stack !== items[0].stack) ||
        stackMembers(p, items[0]).length !== items.length || new Set(command.ids).size !== items.length) throw new Error('Reorder must contain every item in one stack.');
      items.forEach((i, order) => { editable(i); i.order = order; });
      break;
    }
    case 'draw':
    case 'drawMany': {
      if (!p.settings.hands) throw new Error('Enable hands before drawing.');
      if (!p.players.some(player => player.id === command.playerId)) throw new Error('Choose a player first.');
      if (actor && command.playerId !== actor) throw new Error('Draw into your active hand.');
      const items = visibleStackMembers(p, get(command.id));
      if (items.some(i => i.holder)) throw new Error('Draw from the table.');
      const drawn = items.slice(-Math.min(command.type === 'drawMany' ? command.count : 1, items.length)).reverse();
      drawn.forEach(item => { editable(item); if (isLocked(item) || !component(item).hand) throw new Error('This component cannot be put in hand.'); });
      let order = Math.max(-1, ...p.instances.filter(i => i.holder === command.playerId).map(i => i.order));
      drawn.forEach(item => {
        if (item.stackReversed && component(item).flippable) item.flipped = !item.flipped;
        if (command.faceUp !== false) item.flipped = false;
        Object.assign(item, { holder: command.playerId, stack: null, stackReversed: false, order: ++order });
      });
      break;
    }
    case 'drawSelection': {
      if (!p.settings.hands) throw new Error('Enable hands before drawing.');
      if (!p.players.some(player => player.id === command.playerId)) throw new Error('Choose a player first.');
      if (actor && command.playerId !== actor) throw new Error('Draw into your active hand.');
      const items = drawOrder([...new Set(command.ids)].map(get));
      let order = Math.max(-1, ...p.instances.filter(i => i.holder === command.playerId).map(i => i.order));
      for (const item of items) {
        editable(item);
        if (item.holder || isLocked(item) || !component(item).hand) throw new Error('Only unlocked tabletop components that support hands can be drawn.');
        if (item.stackReversed && component(item).flippable) item.flipped = !item.flipped;
        if (command.faceUp !== false) item.flipped = false;
        Object.assign(item, { holder: command.playerId, stack: null, stackReversed: false, order: ++order });
      }
      break;
    }
    case 'release':
    case 'dropFromHand': {
      const item = get(command.id);
      editable(item);
      if (!item.holder) throw new Error('This component is not in a hand.');
      if (isLocked(item)) throw new Error('Unlock this component first.');
      if (command.type === 'dropFromHand') {
        const target = get(command.targetId);
        const items = stackMembers(p, target);
        if (!command.stackId || items.some(i => i.holder || isLocked(i))) throw new Error('Select compatible unlocked tabletop components.');
        const filter = joinFilter(target, [item]);
        if (p.instances.some(i => i.stack === command.stackId && !items.includes(i))) throw new Error('Stack identifier already exists.');
        materialize(items);
        stackMembers(p, target).forEach((i, order) => Object.assign(i, { stack: command.stackId, stackReversed: false, order, x: target.x, y: target.y }));
        Object.assign(item, { holder: null, stack: command.stackId, stackReversed: false, order: items.length, x: target.x, y: target.y });
        applyFilter(command.stackId, filter);
        raisePlayed([item], items);
        break;
      }
      Object.assign(item, { holder: null, x: command.x, y: command.y });
      if (command.snap) snapUnits([item]);
      raisePlayed([item]);
      break;
    }
    case 'reorderHand': {
      if (actor && command.playerId !== actor) throw new Error('Reorder your active hand.');
      const held = p.instances.filter(i => i.holder === command.playerId);
      const items = command.ids.map(get);
      if (!p.players.some(player => player.id === command.playerId) || items.length !== held.length ||
        new Set(command.ids).size !== items.length || items.some(i => i.holder !== command.playerId)) throw new Error('Reorder must contain every item in one hand.');
      items.forEach((i, order) => { editable(i); i.order = order; });
      break;
    }
    case 'handSettings': {
      const player = p.players.find(player => player.id === command.playerId);
      // Seat owners change their own settings; servers additionally let the room host and game masters override other seats.
      if (!player) throw new Error('Seat no longer exists.');
      Object.assign(player, command.patch);
      break;
    }
    case 'player': {
      const index = p.players.findIndex(player => player.id === command.player.id);
      if (index < 0) p.players.push(command.player);
      else p.players[index] = command.player;
      break;
    }
    case 'removePlayer': {
      const index = p.players.findIndex(player => player.id === command.playerId);
      if (index < 0) throw new Error('Seat no longer exists.');
      const seat = p.players[index];
      // Lay the hand out in rows centered on the seat, growing toward the table along the seat's facing.
      const held = p.instances.filter(i => i.holder === seat.id).sort((a, b) => a.order - b.order);
      const step = Math.max(0, ...held.map(i => component(i).width * i.scale)) + 16;
      const rowStep = Math.max(0, ...held.map(i => component(i).height * i.scale)) + 16;
      const perRow = 8, angle = seat.rotation * Math.PI / 180;
      const along = { x: Math.cos(angle), y: Math.sin(angle) }, inward = { x: Math.sin(angle), y: -Math.cos(angle) };
      held.forEach((item, n) => {
        const row = Math.floor(n / perRow), columns = Math.min(perRow, held.length - row * perRow);
        const offset = (n % perRow - (columns - 1) / 2) * step, depth = row * rowStep;
        Object.assign(item, { holder: null, stack: null, stackReversed: false, x: Math.round(seat.x + along.x * offset + inward.x * depth), y: Math.round(seat.y + along.y * offset + inward.y * depth) });
      });
      p.players.splice(index, 1);
      if (index < p.settings.turn) p.settings.turn--;
      p.settings.turn = p.players.length ? p.settings.turn % p.players.length : 0;
      delete p.turnPass;
      break;
    }
    case 'reorderPlayers': {
      const players = command.ids.map(id => p.players.find(player => player.id === id));
      if (new Set(command.ids).size !== p.players.length || players.length !== p.players.length || players.some(player => !player)) throw new Error('Reorder must contain every seat once.');
      const current = p.players[p.settings.turn % p.players.length]?.id;
      p.players = players as Player[];
      p.settings.turn = Math.max(0, p.players.findIndex(player => player.id === current));
      break;
    }
    case 'endTurn':
      if (!p.settings.turns) throw new Error('Turn on the turn tracker first.');
      if (!p.players.length) throw new Error('Add a player first.');
      p.settings.turn = (p.settings.turn + 1) % p.players.length;
      delete p.turnPass;
      break;
    case 'passTurn': {
      if (!p.settings.turns) throw new Error('Turn on the turn tracker first.');
      const index = p.players.findIndex(player => player.id === command.to);
      if (index < 0) throw new Error('Seat no longer exists.');
      // Passing the turn to the seat that has it passes nothing.
      if (index === p.settings.turn % p.players.length) delete p.turnPass; else p.turnPass = { to: command.to };
      break;
    }
    case 'answerPass': {
      const index = p.turnPass ? p.players.findIndex(player => player.id === p.turnPass!.to) : -1;
      delete p.turnPass;
      if (command.accept && index >= 0 && p.settings.turns) p.settings.turn = index;
      break;
    }
    case 'lockTurn':
      if (command.reason === null) delete p.settings.turnLock; else p.settings.turnLock = command.reason;
      break;
    case 'settings': {
      if (command.patch.allowOtherHands !== undefined || command.patch.allowHandInsert !== undefined || command.patch.allowHandTake !== undefined) throw new Error('Change hand permissions using the per-hand settings.');
      const was = p.players.length ? p.settings.turn % p.players.length : 0;
      Object.assign(p.settings, command.patch);
      if (p.players.length) p.settings.turn %= p.players.length;
      // The turn moving any other way (or the tracker going off) drops a pass waiting to be taken.
      if (p.settings.turn !== was || !p.settings.turns) delete p.turnPass;
      break;
    }
    case 'rename': p.name = command.name; break;
    case 'projectInfo':
      if (command.name !== undefined) p.name = command.name;
      if (command.description !== undefined) p.description = command.description;
      if (command.icon === null) delete p.icon;
      else if (command.icon !== undefined) {
        if (!p.components.some(component => component.id === command.icon)) throw new Error('That component no longer exists.');
        p.icon = command.icon;
      }
      break;
    case 'setRow':
      for (const key of new Set(command.ids)) {
        const item = get(key), c = component(item);
        if (command.row >= Math.max(1, c.rows.length)) throw new Error(`${c.name} has ${Math.max(1, c.rows.length)} variant${c.rows.length === 1 ? '' : 's'}.`);
        item.row = command.row;
      }
      break;
    case 'script': {
      const scripts = p.scripts ?? [];
      const index = scripts.findIndex(script => script.id === command.script.id);
      if (index < 0 && scripts.length >= 50) throw new Error('A project can have at most 50 scripts.');
      if (scripts.some(script => script.id !== command.script.id && script.name.toLowerCase() === command.script.name.toLowerCase())) throw new Error(`There is already a script called ${command.script.name}.`);
      p.scripts = index < 0 ? [...scripts, command.script] : scripts.map(script => script.id === command.script.id ? command.script : script);
      break;
    }
    case 'removeScript':
      if (!p.scripts?.some(script => script.id === command.id)) throw new Error('Script no longer exists.');
      p.scripts = p.scripts.filter(script => script.id !== command.id);
      if (!p.scripts.length) delete p.scripts;
      break;
    case 'reorderScripts': {
      const scripts = command.ids.map(key => p.scripts?.find(script => script.id === key));
      if (scripts.length !== (p.scripts ?? []).length || new Set(command.ids).size !== scripts.length || scripts.some(script => !script)) throw new Error('Reorder must contain every script once.');
      if (scripts.length) p.scripts = scripts as Script[];
      break;
    }
    case 'converter': {
      const converters = p.converters ?? [];
      const index = converters.findIndex(converter => converter.id === command.converter.id);
      if (index < 0 && converters.length >= 100) throw new Error('A project can have at most 100 converters.');
      if (isBuiltInConverter(command.converter.name)) throw new Error(`${command.converter.name} is a built-in converter: choose another name.`);
      if (converters.some(converter => converter.id !== command.converter.id && converter.name.toLowerCase() === command.converter.name.toLowerCase())) throw new Error(`There is already a converter called ${command.converter.name}.`);
      p.converters = index < 0 ? [...converters, command.converter] : converters.map(converter => converter.id === command.converter.id ? command.converter : converter);
      break;
    }
    case 'removeConverter':
      if (!p.converters?.some(converter => converter.id === command.id)) throw new Error('Converter no longer exists.');
      p.converters = p.converters.filter(converter => converter.id !== command.id);
      if (!p.converters.length) delete p.converters;
      break;
    case 'memory':
      for (const change of command.changes) p.memory = setMemory(p.memory, change.path, change.value);
      if (!p.memory) delete p.memory;
      break;
    case 'clearScriptLog': delete p.scriptLog; break;
    case 'input': {
      // Typing goes into locked pieces too (as pressing locked buttons does), but not into others' hands.
      const item = get(command.id);
      editable(item);
      // A nested field's own bound settings read the piece's data, as the piece's own do.
      const nested = fieldAt(component(item), p.components, command.field, item.flipped);
      if (!nested) throw new Error('That input field is no longer there.');
      const field = command.field ? applyComponentBindings(nested, pieceBindingData(memoryFieldsOf(p.memory), component(item), item), p.converters) : nested;
      const settings = field.input ?? {};
      const value = cleanInput(settings, command.value);
      if (value !== command.value) throw new Error('That input field doesn’t take some of those characters.');
      const problem = command.submit ? inputProblem(settings, value) : undefined;
      if (problem) throw new Error(problem);
      const binding = fieldBinding(field), source = bindsToSource(binding) ? sourceOf(binding!, item.id) : undefined;
      // Bound to write back: the value goes to memory through the binding's converters, backwards.
      if (source) {
        const back = bindingSourceValue(binding!, value, p.converters).value;
        const current = memoryAt(p.memory, source);
        const numeric = settings.accept === 'integer' || settings.accept === 'decimal' || typeof current === 'number';
        const number = back.trim() === '' ? undefined : Number(back.replace(',', '.'));
        p.memory = setMemory(p.memory, source, numeric && back.trim() === '' ? undefined
          : numeric && number !== undefined && Number.isFinite(number) ? number
          : typeof current === 'boolean' && /^(true|false)$/i.test(back.trim()) ? back.trim().toLowerCase() === 'true' : back);
        if (!p.memory) delete p.memory;
      }
      // A two-way field's value is its source's; the others keep what was typed on the piece.
      if (source && binding!.mode === 'twoWay' || command.clear) {
        if (item.inputs) { delete item.inputs[command.field]; if (!Object.keys(item.inputs).length) delete item.inputs; }
      } else {
        // `from` matters only to a field bound one way: what it was typed over shows until the source changes.
        const typedOver = !source && bindsToLayer(binding) && command.from !== undefined;
        item.inputs = { ...item.inputs, [command.field]: { text: value, ...(typedOver ? { from: command.from } : {}) } };
      }
      break;
    }
    case 'ping':
      for (const key of new Set(command.ids)) {
        const item = get(key);
        item.pings = (item.pings ?? 0) + 1;
        if (actor) item.pingedBy = actor; else delete item.pingedBy;
        if (command.players) item.pingedFor = command.players; else delete item.pingedFor;
      }
      break;
    case 'openPopup': {
      const shown = p.components.find(c => c.id === command.popup.componentId);
      if (!shown || shown.kind !== 'popup') throw new Error('Only popup components can be shown as popups.');
      if (command.popup.to?.some(seat => !p.players.some(player => player.id === seat))) throw new Error('That seat no longer exists.');
      if (command.popup.row >= Math.max(1, shown.rows.length)) throw new Error(`“${shown.name}” has no data row ${command.popup.row + 1}.`);
      if (p.popups?.some(popup => popup.id === command.popup.id)) throw new Error('That popup is already open.');
      const { closed: _closed, ...popup } = command.popup;
      // The oldest popups make room for new ones.
      p.popups = [...p.popups ?? [], { ...popup, ...actor && !popup.player ? { player: actor } : {} }].slice(-POPUP_LIMIT);
      break;
    }
    case 'closePopup': {
      const seats = command.players ?? (actor ? [actor] : undefined);
      const shared = (popup: Popup) => !command.players && popupSettings(popupComponent(p, popup) ?? {}, popup).dismiss === 'all';
      const open = closePopups(p.popups ?? [], new Set(command.ids), seats, p.players.map(player => player.id), shared);
      p.popups = open.length ? open : undefined;
      break;
    }
    case 'hideFrom': case 'hide': {
      if (command.players.some(player => !p.players.some(seat => seat.id === player))) throw new Error('That seat no longer exists.');
      const items = new Set(command.ids.map(get).flatMap(item => {
        if (item.holder) throw new Error('Only table pieces can be hidden.');
        return stackMembers(p, item);
      }));
      const scope = { all: command.type === 'hide' && command.hidden, players: command.players };
      items.forEach(item => applyScope(item, 'hide', scope));
      break;
    }
    case 'grid': {
      const grids = projectGrids(p);
      const index = grids.findIndex(grid => grid.id === command.grid.id);
      if (index < 0 && grids.length >= 50) throw new Error('A table can have at most 50 grids.');
      if (command.grid.shape !== 'points') { delete command.grid.points; delete command.grid.pointGroups; }
      p.grids = index < 0 ? [...grids, command.grid] : grids.map(grid => grid.id === command.grid.id ? command.grid : grid);
      break;
    }
    case 'removeGrid':
      if (!projectGrids(p).some(grid => grid.id === command.id)) throw new Error('Grid no longer exists.');
      p.grids = projectGrids(p).filter(grid => grid.id !== command.id);
      break;
    case 'reorderGrids': {
      const grids = projectGrids(p), ordered = command.ids.map(key => grids.find(grid => grid.id === key));
      if (ordered.length !== grids.length || new Set(command.ids).size !== grids.length || ordered.some(grid => !grid)) throw new Error('Reorder must contain every grid once.');
      p.grids = ordered as typeof grids;
      break;
    }
    case 'snapTo': {
      // The grid's key: a table grid's id, or "piece id/grid id" for a grid a piece carries.
      const placed = placedGrids(p).find(item => item.key === command.grid);
      if (!placed) throw new Error('Grid no longer exists.');
      const at = placedPointPosition(placed, command.point);
      if (!at) throw new Error(`${placed.grid.name} has no point ${command.point}.`);
      const pieces = new Set([...new Set(command.ids)].flatMap(key => stackMembers(p, get(key))));
      for (const item of pieces) {
        editable(item);
        if (item.id === placed.host) throw new Error('A piece can’t snap to a grid it carries.');
        if (item.holder) throw new Error('Only table pieces can snap to a grid.');
        if (isLocked(item)) throw new Error('Unlock this component first.');
        Object.assign(item, { x: at.x, y: at.y });
        if (at.rotation !== undefined) item.rotation = snapAngle(((at.rotation % 360) + 360) % 360);
      }
      break;
    }
    case 'resetTable': {
      // An older save's groups come back as empty pieces.
      const table = upgradeGroups({ ...command.table, components: p.components });
      const known = new Set(p.components.map(component => component.id)), seats = new Set(p.players.map(seat => seat.id));
      if (table.instances.some(item => [item, ...item.carried ?? []].some(piece => !piece.empty && !known.has(piece.componentId)))) throw new Error('The saved table has pieces of components that are no longer in the project.');
      if (table.instances.some(item => item.holder && !seats.has(item.holder))) throw new Error('The saved table has pieces in the hand of a seat that is no longer at the table.');
      p.instances = table.instances;
      if (table.stacks?.length) p.stacks = table.stacks; else delete p.stacks;
      delete p.groups;
      if (table.grids) p.grids = table.grids; else delete p.grids;
      if (table.memory && Object.keys(table.memory).length) p.memory = table.memory; else delete p.memory;
      const turn = table.turnSeat ? p.players.findIndex(seat => seat.id === table.turnSeat) : -1;
      p.settings = { ...table.settings, turn: turn >= 0 ? turn : Math.min(table.settings.turn, Math.max(0, p.players.length - 1)) };
      delete p.turnPass;
      break;
    }
    // Script runs are handled around the table engine (runCommand); on their own they change nothing.
    case 'reloadScripts': case 'call': case 'tick': case 'interact': break;
  }
  keepPersistentStacks(source, p);
  normalizeBags(source, p, command);
  const persistent = new Set((p.stacks ?? []).map(record => record.id));
  const counts = new Map<string, number>();
  p.instances.forEach(i => { if (i.stack) counts.set(i.stack, (counts.get(i.stack) ?? 0) + 1); });
  p.instances.forEach(i => {
    if (i.stack && counts.get(i.stack) === 1 && !persistent.has(i.stack)) i.stack = null;
    if (!i.stack && i.stackReversed) {
      if (component(i).flippable) i.flipped = !i.flipped;
      i.stackReversed = false;
    }
  });
  normalizeStackFilters(p);
  // A stack is hidden as its bottom piece is (older saves' hiddenFrom lists become hidePlayers); held pieces keep their
  // own hiding for when they're back on the table (it doesn't cover them in a hand, see covers in src/access.ts).
  // Removed seats leave every seat list, of pieces and groups.
  const seats = new Set(p.players.map(player => player.id));
  const known = (players: string[]) => players.filter(player => seats.has(player));
  const stackBottoms = new Map<string, Instance>();
  for (const item of p.instances) if (item.stack && (!stackBottoms.has(item.stack) || item.order < stackBottoms.get(item.stack)!.order)) stackBottoms.set(item.stack, item);
  const hideOf = new Map(p.instances.map(item => [item, scopeOf(item.stack ? stackBottoms.get(item.stack)! : item, 'hide')]));
  for (const item of p.instances) {
    const hide = hideOf.get(item)!;
    applyScope(item, 'hide', { all: hide.all, players: known(hide.players) });
    for (const kind of ['lock', 'orderLock'] as const) {
      const scope = scopeOf(item, kind);
      applyScope(item, kind, { all: scope.all, players: known(scope.players) }, kind === 'lock');
    }
  }
  // Pieces held by others follow them, and go along out of sight into hands and stacks (see src/pieceFamilies.ts).
  if (p.instances.some(item => item.parent || item.carried) || source.instances.some(item => item.parent || item.carried)) {
    const lookup = buildFamily(p.instances);
    const rules = {
      flippable: (item: Instance) => componentOfPiece(p, item, 0, lookup)?.flippable !== false,
      clampScale: (scale: number) => Math.min(MAX_PIECE_SCALE, Math.max(MIN_PIECE_SCALE, scale)),
    };
    emptiesFollowChildren(source, p);
    followParents(source, p, rules);
    normalizeParents(p);
    carryChildren(source, p, rules);
    normalizeParents(p);
  }
  normalizeGridLayers(p);
  syncPersistentStacks(p);
  // Every parent sits right under what it holds (see gatherGroups), so raising a piece raises its whole family and the
  // Pieces panel always lists pieces in table order.
  p.instances = gatherGroups(p);
  if (p.popups && ['component', 'removeComponent', 'removePlayer'].includes(command.type)) keepOpenPopups(p);
  return validateProject(p);
}

/**
 * Drops popups whose component is gone or no longer a popup, and seats that left from who they're for (a popup for
 * no remaining seat closes).
 */
function keepOpenPopups(p: Project) {
  const seats = new Set(p.players.map(player => player.id));
  const open = (p.popups ?? []).flatMap(popup => {
    if (p.components.find(c => c.id === popup.componentId)?.kind !== 'popup') return [];
    const to = popup.to?.filter(seat => seats.has(seat)), closed = popup.closed?.filter(seat => seats.has(seat));
    if (to && !to.length) return [];
    return [{ ...popup, ...to ? { to } : {}, ...closed ? { closed } : {} }];
  });
  p.popups = open.length ? open : undefined;
}

/** The checks a `component` command makes on the edited design itself, before it touches table state. */
function assertComponentEdit(components: Component[], component: Component, removedDataRow?: number) {
  const previous = components.find(c => c.id === component.id);
  if (previous?.source || component.source) throw new Error('Linked components are read-only. Make a local copy to edit them.');
  assertUniqueAssetName(components, component);
  if (removedDataRow === undefined) return;
  if (!previous || !hasPages(previous) || previous.kind !== component.kind ||
    previous.rows.length < 2 || removedDataRow >= previous.rows.length ||
    JSON.stringify(previous.rows.filter((_, row) => row !== removedDataRow)) !== JSON.stringify(component.rows)) {
    throw new Error(`Remove exactly one existing ${previous?.kind === 'book' ? 'page' : 'dice variant'} and keep at least one.`);
  }
}

/**
 * Checks one design change against the other components as the `component` command would, without parsing the
 * whole project (imported asset data included) or table state. Returns the components with the change applied.
 * Table fix-ups (unstacking, dropping held pieces, remapping removed pages) still happen when the command runs.
 */
export function validateComponentEdit(components: Component[], raw: Component, removedDataRow?: number): Component[] {
  const component = componentSchema.parse(raw);
  assertComponentEdit(components, component, removedDataRow);
  const index = components.findIndex(c => c.id === component.id);
  const next = index < 0 ? [...components, component] : components.map((c, i) => i === index ? component : c);
  validateComponents(next);
  return next;
}

function assertUniqueAssetName(components: Component[], component: Component) {
  if (!isAsset(component) || component.source) return;
  const clash = components.find(other => other.id !== component.id && isAsset(other) && assetKey(other.name) === assetKey(component.name));
  if (clash) throw new Error(`An asset named “${clash.name}” already exists. Give each texture and font a unique name.`);
}

/** Renames incoming local textures and fonts whose names are already used by the project's (or each other's) assets. */
export function withUniqueAssetNames(incoming: Component[], existing: Component[]): Component[] {
  const known: Pick<Component, 'id' | 'kind' | 'name'>[] = [...existing];
  return incoming.map(component => {
    if (!isAsset(component) || component.source) return component;
    const name = uniqueAssetName(component.name, known, component.id);
    known.push({ id: component.id, kind: component.kind, name });
    return name === component.name ? component : { ...component, name };
  });
}

export function makeInstance(componentId: string, row = 0, x = 700, y = 450): Instance {
  return { id: uid('piece'), componentId, row, x, y, rotation: 0, scale: 1, flipped: false, holder: null, stack: null, order: 0, locked: false };
}

// Seats sit on an ellipse around the table. Angle 0 is the bottom edge, 90 the left, 180 the top and 270 the right;
// a seat's rotation equals its angle, so every seat faces the table centre.
const SEAT_RING = { x: 980, y: 550, rx: 760, ry: 450 };
const SEAT_ANGLES = (() => {
  const angles = [0, 180, 90, 270];
  for (let step = 45; angles.length < 128; step /= 2) {
    for (let angle = step; angle < 360; angle += step * 2) for (const offset of [0, 180]) {
      const candidate = (angle + offset) % 360;
      if (!angles.includes(candidate)) angles.push(candidate);
    }
  }
  return angles;
})();

/** The seat whose turn it is, while the turn tracker is on. */
export function turnSeat(project: Project): Player | undefined {
  return project.settings.turns && project.players.length ? project.players[project.settings.turn % project.players.length] : undefined;
}

export function nextSeatPlacement(players: Pick<Player, 'x' | 'y'>[]): Pick<Player, 'x' | 'y' | 'rotation'> {
  const taken = players.map(seat => (Math.atan2(-(seat.x - SEAT_RING.x) / SEAT_RING.rx, (seat.y - SEAT_RING.y) / SEAT_RING.ry) * 180 / Math.PI + 360) % 360);
  const gap = (angle: number) => Math.min(360, ...taken.map(other => { const d = Math.abs(angle - other) % 360; return Math.min(d, 360 - d); }));
  // Take the first spot in "opposite, left, right, then in between" order that is furthest from every existing seat.
  return seatPlacementAt(SEAT_ANGLES.reduce((best, candidate) => gap(candidate) > gap(best) + 0.01 ? candidate : best));
}

/** The seat at an angle of the ring around the table (0 the bottom edge, 90 the left, 180 the top, 270 the right), facing the centre. */
export function seatPlacementAt(angle: number): Pick<Player, 'x' | 'y' | 'rotation'> {
  const radians = angle * Math.PI / 180;
  return { x: Math.round(SEAT_RING.x - SEAT_RING.rx * Math.sin(radians)), y: Math.round(SEAT_RING.y + SEAT_RING.ry * Math.cos(radians)),
    rotation: angle > 180 ? angle - 360 : angle };
}

/**
 * A new layer. Without a pivot it is placed by its top-left corner; one given a rotation but no pivot turns about its
 * centre, as layers did before pivots (its X/Y then move to the centre, see `withPivot`).
 */
export function makeNode(type: DesignNode['type'], values: Partial<DesignNode> = {}): DesignNode {
  return withPivot({
    id: values.id ?? uid('layer'), parent: null, name: type[0].toUpperCase() + type.slice(1), type,
    x: 16, y: 16, width: 150, height: 40, text: type === 'text' ? 'Your text' : '',
    fill: type === 'text' ? 'transparent' : '#e8b86d', color: '#253d37',
    fontSize: 20, font: 'DM Sans', radius: 0, rotation: 0,
    layout: 'absolute', gap: 8, padding: 0, align: 'start', opacity: 1,
    // A pivot is a point: a small marker centred on it (only the designer draws it).
    ...(type === 'pivot' ? { width: 16, height: 16, fill: 'transparent', pivotX: 0.5, pivotY: 0.5 } : {}), ...values,
    shapeKind: values.shapeKind ?? 'rectangle', points: values.points ?? [], pathClosed: values.pathClosed ?? true,
    sides: values.sides ?? 5, innerRadius: values.innerRadius ?? 0.5, stroke: values.stroke ?? 'transparent',
    strokeWidth: values.strokeWidth ?? 0, compoundOperation: values.compoundOperation ?? 'union',
    dataSource: values.dataSource ?? 'inherit', dataRow: values.dataRow ?? 0, dataField: values.dataField ?? '',
    nestedFit: values.nestedFit ?? 'stretch',
    visible: values.visible ?? true,
    widthMode: values.widthMode ?? 'fixed', heightMode: values.heightMode ?? 'fixed', wrap: values.wrap ?? false,
    paddingTop: values.paddingTop ?? values.padding ?? 0, paddingRight: values.paddingRight ?? values.padding ?? 0,
    paddingBottom: values.paddingBottom ?? values.padding ?? 0, paddingLeft: values.paddingLeft ?? values.padding ?? 0,
  });
}

/** The names of a layer and the layers it's in, outermost first (empty for a layer that isn't there). */
export function layerPath(nodes: DesignNode[], id: string): string[] {
  const path: string[] = [];
  for (let node = nodes.find(item => item.id === id), seen = 0; node && seen < 1000; node = node.parent ? nodes.find(item => item.id === node!.parent) : undefined, seen++) path.unshift(node.name);
  return path;
}

/** Reparent a layer (any layer can hold others; a live compound only vector shapes) and place it before a sibling, or last among its new siblings. */
export function moveLayer(nodes: DesignNode[], id: string, parent: string | null, beforeId?: string): DesignNode[] {
  const source = nodes.find(node => node.id === id);
  if (!source) throw new Error('Layer to move does not exist.');
  if (parent && !nodes.some(node => node.id === parent)) throw new Error('Layer parent must be an existing layer.');
  if (parent && nodes.find(node => node.id === parent)?.type === 'compound' && !['shape', 'compound'].includes(source.type)) {
    throw new Error('Live compounds can contain only vector shapes and other compounds.');
  }
  const descendants = new Set([id]);
  let previousSize = -1;
  while (previousSize !== descendants.size) {
    previousSize = descendants.size;
    nodes.forEach(node => { if (node.parent && descendants.has(node.parent)) descendants.add(node.id); });
  }
  if (parent && descendants.has(parent)) throw new Error('A layer cannot be moved into itself or its descendants.');
  if (beforeId === id) return nodes;
  const withoutSource = nodes.filter(node => node.id !== id);
  const target = beforeId ? withoutSource.find(node => node.id === beforeId) : undefined;
  if (beforeId && (!target || target.parent !== parent)) throw new Error('Layer order target must be a sibling.');
  const siblings = withoutSource.filter(node => node.parent === parent);
  const insertAt = target ? withoutSource.indexOf(target) : siblings.length ? withoutSource.indexOf(siblings[siblings.length - 1]) + 1 : withoutSource.length;
  const result = [...withoutSource];
  result.splice(insertAt, 0, { ...source, parent });
  return result;
}
