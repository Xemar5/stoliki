import { memo, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { pivotOf } from './layerGeometry';
import { fontStack } from './fonts';
import { sizingOf } from './layoutRules';
import { MAX_SIZE, assetFontFamily, assetUrl, bind, modelSnapshot, snapshotUrl, resolveFontFamily, resolveImage, type Component, type DesignNode, type Instance } from './domain';
import { cleanInput, fieldText, fieldTextNode, inputProblem, type InputSettings } from './inputFields';
import { ProjectConverters, pieceMemoryFields, useMemoryFields } from './memoryBindings';
import { applyBindings, applyComponentBindings } from './bindings';
import { pathBounds, pathForCompound, pathForShape } from './vectorGeometry';
import { clipsContent, componentExtent, strokeAlignOf } from './componentExtent';
import { isPdf, pdfPagePicture } from './pdfPages';
import { pieceBounds, pieceTransform } from './pieceGeometry';

type ViewProps = {
  component: Component; components?: Component[]; row?: number; back?: boolean; hidden?: boolean;
  onNode?: (id: string, event: PointerEvent<HTMLDivElement>) => void; selectedNode?: string; selectedNodes?: string[];
  onNodeDoubleClick?: (id: string, event: MouseEvent<HTMLDivElement>) => void;
  /** The scale the face is shown at, so selection outlines keep a constant on-screen width. */
  zoom?: number;
  inheritedData?: Record<string, string>;
  nestedPath?: string[];
  /** The table piece it shows, whose own memory its layers can bind as {{piece.…}} (see pieceMemoryFields). */
  piece?: string;
  /** What was typed into the piece's input fields (see src/inputFields.ts). */
  inputs?: Instance['inputs'];
  /** The ids of the nested component layers down to this face from the table piece's own: its input field's key. */
  fieldPath?: string[];
  /** The input field being typed into on this piece, if any. */
  editing?: FieldEditing;
  /** On the table: nested buttons and input fields take the pointer (and show its cursor) themselves. */
  controls?: boolean;
  /** A combined piece's parts (or what an empty piece carries), drawn over its face as one piece with it. */
  parts?: FacePart[];
};
/**
 * A piece drawn as part of another one's face (see ViewProps.parts): its own component, face and inputs, its pivot at
 * x, y in the face's box, turned and scaled about it as on the table. `under` draws it under the face (a combined piece
 * flipped over has its parts beneath it).
 */
export type FacePart = { piece: string; component: Component; row: number; back: boolean; inputs?: Instance['inputs']; x: number; y: number; rotation: number; scale: number; under?: boolean };
/**
 * A field being typed into: its key, and what to do as its text changes (live fields apply each change), when it's
 * submitted and when it's cancelled (with the text it had when editing began). `from` is the source value it showed.
 */
export type FieldEditing = {
  key: string;
  onLive: (value: string, from: string) => void;
  onSubmit: (value: string, from: string, initial: string) => void;
  onCancel: (initial: string, from: string) => void;
};

// Memoized: tables render hundreds of faces, and most re-renders (hover, selection, camera) leave their props unchanged.
export const ComponentView = memo(function ComponentView({ component: source, components = [source], row = 0, back = false, hidden = false, onNode, onNodeDoubleClick, selectedNode, selectedNodes,
  zoom = 1, inheritedData, nestedPath = [], piece, inputs, fieldPath = [], editing, controls, parts }: ViewProps) {
  const selectedIds = selectedNodes ?? (selectedNode ? [selectedNode] : []);
  // Layers can also bind script memory ({{memory.score}}, and the piece's own as {{piece.value}}); a row's own fields
  // win over memory fields.
  const shared = useMemoryFields(source), own = pieceMemoryFields(shared, piece);
  const memory = own === shared || !Object.keys(own).length ? shared : { ...shared, ...own };
  // Bound layer properties run through the built-in converters and the project's own (see src/bindings.ts).
  const converters = useContext(ProjectConverters);
  const rowData = inheritedData ?? source.rows[row] ?? {};
  const data = Object.keys(memory).length ? { ...memory, ...rowData } : rowData;
  // The component's own bound settings (its background, flippable, input field settings…) as this face's data sets them.
  const c = applyComponentBindings(source, data, converters);
  const face = hidden || (back && c.flippable) ? 'back' : 'front';
  // Whether the face clips what its layers draw to its box (Behavior → Clip content to bounds; see src/componentExtent.ts).
  const clipped = clipsContent(c);
  // Inside and outside strokes clip or mask a doubled stroke by the shape: ids unique to this face, however many show it.
  const faceId = useId().replace(/[^\w-]/g, '_');
  const [reveal, setReveal] = useState({ face, changed: false });
  if (reveal.face !== face) setReveal({ face, changed: true });
  const nodes = hidden ? c.back : back && c.flippable ? c.back : c.front;
  const catalog = new Map(components.map(item => [item.id, item]));
  // A bound linked component names the component it shows (or gives its id); a name that matches none keeps the layer's own.
  const byName = new Map(components.map(item => [item.name.trim().toLowerCase(), item]));
  const linkedOf = (node: DesignNode, layer: DesignNode) => !node.componentId ? undefined
    : catalog.get(node.componentId) ?? byName.get(node.componentId.trim().toLowerCase()) ?? (layer.componentId ? catalog.get(layer.componentId) : undefined);
  // A nested component layer crops what its component draws to its box, unless that component doesn't clip its own
  // content (then it draws past the layer as it would on the table); cover always crops what it scales up.
  const linkedOverflow = (node: DesignNode, layer: DesignNode): 'hidden' | 'visible' => {
    const linked = linkedOf(node, layer);
    return linked && !clipsContent(linked) && node.nestedFit !== 'cover' ? 'visible' : 'hidden';
  };
  const compoundEditing = new Set<string>();
  const nodeMap = new Map(nodes.map(node => [node.id, node]));
  selectedIds.forEach(id => {
    let current = nodeMap.get(id);
    while (current?.parent) {
      const parent = nodeMap.get(current.parent);
      if (parent?.type === 'compound') compoundEditing.add(parent.id);
      current = parent;
    }
    if (current?.type === 'compound') compoundEditing.add(current.id);
  });
  // An input field shows its value (or placeholder) in its text layer, and a text box there while it's typed into.
  const fieldKey = fieldPath.join('/');
  const fieldNode = c.kind === 'input' && face === 'front' ? fieldTextNode(c) : undefined;
  const fieldContent = (source: string) => {
    const settings = c.input ?? {}, shown = fieldText(c, source, inputs?.[fieldKey]);
    if (editing?.key === fieldKey) return <FieldEditor key={fieldKey} settings={settings} initial={shown} source={source} editing={editing} />;
    return shown === '' ? <span className="input-placeholder">{settings.placeholder ?? ''}</span> : shown;
  };
  const render = (layer: DesignNode, parent?: DesignNode, contextData = data, sourceOutline = false): React.ReactNode => {
    const node = applyBindings(layer, contextData, converters);
    if (node.visible === false) return null;
    // Pivots are points for scripts (src/pivots.ts): only the designer draws them, and X/Y place them even in a row or
    // column, where they take no space.
    if (node.type === 'pivot' && !onNode) return null;
    const flow = !!parent && parent.layout !== 'absolute' && node.type !== 'pivot';
    const text = bind(node.text, contextData);
    // Sizing and placement follow src/layoutRules.ts (Hug on a layer without contents to hug counts as Fixed).
    const widthMode = sizingOf(node, 'x'), heightMode = sizingOf(node, 'y');
    const rowFlow = parent?.layout === 'row', columnFlow = parent?.layout === 'column';
    const fillsMainAxis = flow && ((rowFlow && widthMode === 'fill') || (columnFlow && heightMode === 'fill'));
    const marginTop = node.marginTop ?? 0, marginRight = node.marginRight ?? 0, marginBottom = node.marginBottom ?? 0, marginLeft = node.marginLeft ?? 0;
    // X/Y place the pivot (src/layerGeometry.ts): the box is shifted back by the pivot's share of its size, in % so a Hug
    // size needs no measuring, and turns about it. Only axes that X/Y place shift; layouts place the others' boxes.
    const pivot = pivotOf(node);
    const shiftX = !flow && widthMode !== 'fill' ? pivot.x * 100 : 0, shiftY = !flow && heightMode !== 'fill' ? pivot.y * 100 : 0;
    // An identity transform still creates a transform node per layer, which makes large tables slow to composite.
    const transform = [shiftX || shiftY ? `translate(${-shiftX}%, ${-shiftY}%)` : '', node.rotation ? `rotate(${node.rotation}deg)` : ''].filter(Boolean).join(' ') || undefined;
    // In an absolute parent, X/Y place Fixed and Hug layers; Fill axes ignore them and are inset by their margins instead.
    const style: CSSProperties = {
      position: flow ? 'relative' : 'absolute',
      left: flow ? undefined : widthMode === 'fill' ? marginLeft : node.x, right: !flow && widthMode === 'fill' ? marginRight : undefined,
      top: flow ? undefined : heightMode === 'fill' ? marginTop : node.y, bottom: !flow && heightMode === 'fill' ? marginBottom : undefined,
      marginTop: flow ? marginTop : undefined, marginRight: flow ? marginRight : undefined, marginBottom: flow ? marginBottom : undefined, marginLeft: flow ? marginLeft : undefined,
      width: widthMode === 'hug' ? 'max-content' : widthMode === 'fill' ? flow && !rowFlow ? `calc(100% - ${marginLeft + marginRight}px)` : undefined : node.width,
      height: heightMode === 'hug' ? 'max-content' : heightMode === 'fill' ? flow && !columnFlow ? `calc(100% - ${marginTop + marginBottom}px)` : undefined : node.height,
      flex: fillsMainAxis ? '1 1 0' : undefined, flexShrink: widthMode === 'fill' || heightMode === 'fill' ? undefined : 0, boxSizing: 'border-box',
      background: sourceOutline || node.type === 'shape' || node.type === 'compound' ? 'transparent' : node.fill,
      color: node.color, borderRadius: node.type === 'shape' ? 0 : node.radius,
      fontSize: node.fontSize, fontFamily: fontStack(node.type === 'text' ? resolveFontFamily(node, contextData, catalog) : node.font),
      ...(node.type === 'text' ? textStyle(node) : {}),
      transform, transformOrigin: node.rotation ? `${pivot.x * 100}% ${pivot.y * 100}%` : undefined, opacity: node.opacity,
      paddingTop: node.paddingTop ?? node.padding, paddingRight: node.paddingRight ?? node.padding,
      paddingBottom: node.paddingBottom ?? node.padding, paddingLeft: node.paddingLeft ?? node.padding, gap: node.gap,
      display: node.type === 'frame' || node.type === 'text' ? 'flex' : 'block',
      flexDirection: node.layout === 'row' ? 'row' : 'column',
      flexWrap: node.type === 'frame' && node.wrap ? 'wrap' : 'nowrap',
      alignItems: node.type === 'text' ? undefined : node.align === 'center' ? 'center' : node.align === 'end' ? 'flex-end' : 'flex-start',
      justifyContent: node.type === 'text' ? node.verticalAlign === 'start' ? 'flex-start' : node.verticalAlign === 'end' ? 'flex-end' : 'center' : undefined,
      textAlign: node.align === 'start' ? 'left' : node.align === 'end' ? 'right' : node.align === 'justify' ? 'justify' : 'center',
      // A spread shadow (unlike an outline) keeps sub-pixel widths, so the selection stays 2px on screen at any zoom.
      boxShadow: selectedIds.includes(node.id) ? `0 0 0 ${2 / zoom}px #c5e497` : undefined,
      // A nested component's own svg crops it (see below): layers inside the layer draw past it as frames' children do.
      overflow: node.type === 'component' ? nodes.some(child => child.parent === node.id) ? 'visible' : linkedOverflow(node, layer) : node.type === 'frame' || (node.type === 'shape' && node.shapeKind === 'path') ? 'visible'
        // A shape or boolean group draws its whole stroke, except that a face that clips its content keeps the look
        // centred strokes always had there: cropped to the layer's box (an outside stroke would vanish, so it never is).
        : (node.type === 'shape' || node.type === 'compound') && (!clipped || strokeAlignOf(node) === 'outside') ? 'visible' : undefined,
      // Image layers measure themselves so the picture can be fitted and placed in container units.
      containerType: node.type === 'image' && widthMode !== 'hug' && heightMode !== 'hug' ? 'size' : undefined,
    };
    let nested: React.ReactNode;
    if (node.type === 'component') {
      const linked = linkedOf(node, layer);
      if (!node.componentId) nested = <div className="nested-component-empty">Choose a linked component in the Design panel</div>;
      else if (!linked) nested = <div className="nested-component-error" role="alert">Missing linked component: {node.componentId}</div>;
      else if (nestedPath.includes(linked.id) || nestedPath.length >= 32) nested = <div className="nested-component-error" role="alert">Nested component cycle or depth limit.</div>;
      else {
        let nestedRow = 0, inherited: Record<string, string> | undefined;
        let dataError = '';
        if (node.dataSource === 'inherit') inherited = contextData;
        else if (node.dataSource === 'row') {
          nestedRow = node.dataRow;
          if (nestedRow >= linked.rows.length) dataError = `Row ${nestedRow} is outside ${linked.name}'s data (zero-based).`;
        } else {
          const value = contextData[node.dataField];
          if (!node.dataField.trim()) dataError = 'Choose a parent CSV field for the nested row index.';
          else if (!/^(0|[1-9]\d*)$/.test(value ?? '')) dataError = `CSV field “${node.dataField}” must contain a zero-based integer row index.`;
          else if (Number(value) >= linked.rows.length) dataError = `Row index ${value} from “${node.dataField}” is outside ${linked.name}'s ${linked.rows.length} rows.`;
          else nestedRow = Number(value);
        }
        nested = dataError ? <div className="nested-component-error" role="alert">{dataError}</div> :
          <svg className="nested-component-content" viewBox={`0 0 ${linked.width} ${linked.height}`}
            preserveAspectRatio={node.nestedFit === 'contain' ? 'xMidYMid meet' : node.nestedFit === 'cover' ? 'xMidYMid slice' : 'none'}
            style={{ display: 'block', width: '100%', height: '100%', overflow: linkedOverflow(node, layer) }}>
            {/* A linked component that doesn't clip draws past its box: its foreignObject covers all it draws. */}
            {(() => {
              const reach = linkedOverflow(node, layer) === 'visible' ? componentExtent(linked, components) : undefined;
              return <foreignObject x={reach?.left ?? 0} y={reach?.top ?? 0} width={reach ? reach.right - reach.left : linked.width} height={reach ? reach.bottom - reach.top : linked.height}>
                <div style={reach ? { paddingLeft: -reach.left, paddingTop: -reach.top } : undefined}>
                  <ComponentView component={linked} components={components} row={nestedRow} back={false} inheritedData={inherited}
                    nestedPath={[...nestedPath, c.id]} piece={piece} inputs={inputs} fieldPath={[...fieldPath, node.id]} editing={editing} controls={controls} />
                </div>
              </foreignObject>;
            })()}
          </svg>;
      }
    }
    let shape: React.ReactNode;
    const bounds = node.type === 'shape' && node.shapeKind === 'path' && node.points.length ? pathBounds(node) : undefined;
    const left = bounds ? Math.min(0, bounds.minX) : 0, top = bounds ? Math.min(0, bounds.minY) : 0;
    const vectorWidth = bounds ? Math.max(node.width, bounds.maxX) - left : node.width;
    const vectorHeight = bounds ? Math.max(node.height, bounds.maxY) - top : node.height;
    const vectorStyle: CSSProperties = { left: `${left / node.width * 100}%`, top: `${top / node.height * 100}%`,
      width: `${vectorWidth / node.width * 100}%`, height: `${vectorHeight / node.height * 100}%`, right: 'auto', bottom: 'auto' };
    const vectorBox = `${left} ${top} ${vectorWidth} ${vectorHeight}`;
    if (node.type === 'shape' || node.type === 'compound') {
      const path = node.type === 'shape' ? pathForShape(node) : pathForCompound(nodes.filter(item => item.visible !== false), node);
      const openPath = node.type === 'shape' && node.shapeKind === 'path' && !node.pathClosed;
      const fill = sourceOutline || openPath ? 'none' : node.fill, fillRule = node.type === 'compound' ? 'evenodd' as const : undefined;
      const stroke = sourceOutline ? '#365d46' : node.stroke === 'transparent' ? openPath ? node.fill : undefined : node.stroke;
      const strokeWidth = sourceOutline ? Math.max(1.2, node.strokeWidth) : openPath ? Math.max(1, node.strokeWidth) : node.strokeWidth;
      const align = sourceOutline ? 'center' : strokeAlignOf(node);
      if (!stroke || !(strokeWidth > 0) || align === 'center') {
        shape = <svg className="vector-shape" style={vectorStyle} viewBox={vectorBox} preserveAspectRatio="none" aria-hidden="true">
          <path d={path} fill={fill} fillRule={fillRule} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round"
            strokeDasharray={sourceOutline ? '4 3' : undefined} />
        </svg>;
      } else {
        // An inside or outside stroke is a centred one twice as wide with the half on the other side cut away: clipped
        // to the shape (inside), or masked out of it (outside). Both stay vector, so they're sharp at any zoom, and paint
        // as part of the face (no layer of their own). An outside stroke under an opaque fill needs no mask: the fill
        // covers its inner half, and leaves no seam between them.
        const id = `${faceId}-${node.id.replace(/[^\w-]/g, '_')}`, wide = strokeWidth * 2;
        const under = align === 'outside' && opaqueColor(node.fill);
        const reach = wide + 1, area = { x: left - reach, y: top - reach, width: vectorWidth + reach * 2, height: vectorHeight + reach * 2 };
        const line = <path d={path} fill="none" stroke={stroke} strokeWidth={wide} strokeLinejoin="round" strokeLinecap="round"
          clipPath={align === 'inside' ? `url(#${id})` : undefined} mask={align === 'outside' && !under ? `url(#${id})` : undefined} />;
        shape = <svg className="vector-shape" style={vectorStyle} viewBox={vectorBox} preserveAspectRatio="none" aria-hidden="true">
          {align === 'inside' ? <clipPath id={id}><path d={path} clipRule={fillRule} /></clipPath>
            : !under && <mask id={id} maskUnits="userSpaceOnUse" {...area}><rect {...area} fill="#fff" /><path d={path} fill="#000" fillRule={fillRule} /></mask>}
          {under && line}
          <path d={path} fill={fill} fillRule={fillRule} />
          {!under && line}
        </svg>;
      }
    }
    // A nested button or input field acts on its own on the table (see Playground's startPiece).
    const linkedKind = controls && node.type === 'component' ? linkedOf(node, layer)?.kind : undefined;
    const control = linkedKind === 'button' || linkedKind === 'input' ? linkedKind : undefined;
    return <div key={node.id} style={style} className={`design-node node-${node.type}${control ? ` control-${control}` : ''}`} data-node-id={node.id}
      data-control={control} data-control-key={control ? [...fieldPath, node.id].join('/') : undefined}
      onPointerDown={onNode ? event => { event.stopPropagation(); onNode(node.id, event); } : undefined}
      onDoubleClick={onNodeDoubleClick ? event => { event.stopPropagation(); onNodeDoubleClick(node.id, event); } : undefined}>
      {node.type === 'text' && (fieldNode?.id === layer.id ? fieldContent(text) : node.autoFontSize
        ? <FitText text={text} max={node.fontSize} min={Math.min(node.fontSize, node.minFontSize ?? 8)} typography={style.fontFamily + JSON.stringify(textStyle(node))} />
        : text)}
      {node.type === 'image' && (() => {
        const src = resolveImage(node, contextData, catalog);
        // A PDF shows one of its pages: the layer's page (bound to the row, as in {{page}}), the first by default.
        if (src && (isPdf(src) || node.pdfPage !== undefined)) return <PdfPageLayer src={src} page={Number(bind(node.pdfPage ?? '1', contextData)) || 1} node={node} contained={style.containerType === 'size'} />;
        return src ? <ImageLayer src={src} node={node} contained={style.containerType === 'size'} /> : <div className="image-placeholder">Image / texture</div>;
      })()}
      {node.type === 'pivot' && <svg className="pivot-marker" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5" /><path d="M8 0v16M0 8h16" /></svg>}
      {shape}{nested}
      {node.type === 'compound'
        ? (sourceOutline || compoundEditing.has(node.id)) && nodes.filter(child => child.parent === node.id).map(child => render(child, node, contextData, true))
        : nodes.filter(n => n.parent === node.id).map(child => render(child, node, contextData))}
    </div>;
  };
  // A transparent face takes its shape from its layers, so it isn't rounded to its kind's usual shape.
  const open = hasOpenFace(c) && !(hidden && !nodes.length);
  const faceView = <div key={face} className={`component-face component-${c.kind}${open ? ' open-face' : ''}${clipped ? '' : ' unclipped-face'}${reveal.changed ? ' face-flipped' : ''}`} style={{
    width: c.width, height: c.height, background: hidden && !nodes.length ? '#365d46' : c.color,
    borderRadius: c.kind === 'artwork' || open ? 0 : c.kind === 'token' ? '50%' : c.kind === 'board' ? 16 : 12,
    boxShadow: c.kind === 'artwork' ? 'none' : undefined,
  }}>{c.kind === 'texture' ? c.asset?.mime === 'application/pdf' ? <PdfCover src={assetUrl(c)!} name={c.name} />
      : <img src={assetUrl(c)} alt={c.name} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      : c.kind === 'font' ? <div style={{ fontFamily: `"${assetFontFamily(c)}"`, fontSize: 64, textAlign: 'center', paddingTop: 50 }}>Aa</div>
      // A model shows its first snapshot (a 3D model has nothing flat to show before one is taken).
      : c.kind === 'model' ? (() => {
        const shot = modelSnapshot(c);
        return shot ? <img src={snapshotUrl(shot)} alt={c.name} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
          : <div className="model-placeholder"><svg viewBox="0 0 24 24" width="72" height="72" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M12 2 3 7v10l9 5 9-5V7z" /><path d="m3 7 9 5 9-5M12 12v10" /></svg><span>3D model</span></div>;
      })()
      : hidden && !nodes.length ? <div className="hidden-face" />
      : nestedPath.length ? nodes.filter(n => !n.parent).map(n => render(n))
      : <FaceLayers component={c} components={components} back={face === 'back'} clipped={clipped} typing={!!editing}>
        {nodes.filter(n => !n.parent).map(n => render(n))}</FaceLayers>}</div>;
  if (!parts?.length) return faceView;
  // The parts draw over the face (or under it), past its box (it clips only its own layers), each taking the pointer on
  // its own box.
  const layer = (shown: FacePart[]) => shown.length > 0 && <div className="face-parts" style={{ width: c.width, height: c.height }}>{shown.map(part => {
    const { transform, transformOrigin } = pieceTransform(part.component, part.rotation, part.scale);
    return <div key={part.piece} className="face-part" data-part-id={part.piece}
      style={{ left: part.x, top: part.y, width: part.component.width, height: part.component.height, transform, transformOrigin }}>
      <ComponentView component={part.component} components={components} row={part.row} back={part.back} piece={part.piece} inputs={part.inputs} controls={controls} />
    </div>;
  })}</div>;
  return <>{layer(parts.filter(part => part.under))}{faceView}{layer(parts.filter(part => !part.under))}</>;
});

/**
 * How many layout pixels a face's layers get per component pixel (the CSS zoom of .face-layers, undone by its scale):
 * where they're placed and how big they are is kept to a twentieth of a pixel.
 */
export const LAYOUT_SCALE = 20;

/**
 * A top-level face's layers, laid out at LAYOUT_SCALE times their size and scaled back down. Browsers round boxes, shapes
 * and pictures to whole pixels of the space they're laid out in, which a face shown zoomed in turned into big steps
 * (a layer at x 5.3 drew at 5, at 5.5 at 6). A nested component's foreignObject carries the zoom into its own layers.
 *
 * The wrapper clips to its own box (`contain: paint`), which is what keeps Chrome from giving faces GPU layers: without
 * it, or with any clip margin, it layered most faces with nested components and shapes (Scraps went from 5 layers to
 * 265). So a face that doesn't clip its content gets a wrapper as big as all it draws (`componentExtent`), and its
 * layers are placed from the component's box inside it.
 *
 * While one of its input fields is typed into, the face is laid out at its own size: the caret is a layout pixel wide,
 * which the scale would shrink to nothing. Printed faces are too (src/print.css).
 */
function FaceLayers({ component, components, back, clipped, typing, children }: {
  component: Component; components: Component[]; back: boolean; clipped: boolean; typing: boolean; children: React.ReactNode;
}) {
  const reach = clipped ? undefined : componentExtent(back && !component.flippable ? { ...component, flippable: true } : component, components, back);
  const grown = !!reach && (reach.left !== 0 || reach.top !== 0 || reach.right !== component.width || reach.bottom !== component.height);
  // The scale is --layout-scale (zoom and transform in .face-layers), which printing sets back to 1. The wrapper's own
  // lengths are zoomed too, so its offset is divided by it.
  return <div className="face-layers" style={{
    '--layout-scale': typing ? 1 : LAYOUT_SCALE,
    left: grown ? `calc(${reach.left}px / var(--layout-scale))` : undefined, top: grown ? `calc(${reach.top}px / var(--layout-scale))` : undefined,
    width: grown ? reach.right - reach.left : component.width, height: grown ? reach.bottom - reach.top : component.height,
  } as CSSProperties}>{grown ? <div className="face-origin" style={{ left: -reach.left, top: -reach.top, width: component.width, height: component.height }}>{children}</div> : children}</div>;
}

/** Whether a colour is fully opaque (what it covers doesn't show through it at all). */
export function opaqueColor(value: string): boolean {
  const color = value.trim().toLowerCase();
  if (!color || color === 'transparent' || color === 'none' || color === 'currentcolor') return false;
  const hex = /^#(?:[0-9a-f]{3}([0-9a-f])?|[0-9a-f]{6}([0-9a-f]{2})?)$/.exec(color);
  if (hex) return hex[1] === undefined && hex[2] === undefined || /^f+$/.test(hex[1] ?? hex[2]);
  const functional = /^(?:rgba?|hsla?)\((.*)\)$/.exec(color);
  if (!functional) return /^[a-z]+$/.test(color);
  const parts = functional[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length < 4 || (parts[3].endsWith('%') ? parseFloat(parts[3]) >= 100 : parseFloat(parts[3]) >= 1);
}

/** Whether a component's background is fully transparent, so its layers alone give it its shape. */
export function hasOpenFace(component: Pick<Component, 'color'>): boolean {
  const color = component.color.trim().toLowerCase();
  if (!color || color === 'transparent') return true;
  const hex = /^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/.exec(color);
  if (hex) return /^0+$/.test(hex[1] ?? hex[2]);
  const functional = /^(?:rgba?|hsla?)\((.*)\)$/.exec(color);
  if (!functional) return false;
  const parts = functional[1].split(/[\s,/]+/).filter(Boolean);
  return parts.length === 4 && parseFloat(parts[3]) === 0;
}

const fittedSizes = new Map<string, number>();
const fontListeners = new Set<(families: readonly string[]) => void>();
/**
 * Whether text set in `typography` (its font families first) may fit differently now that these font families have
 * loaded. Without the families' names (a browser that doesn't give them), any text may.
 */
export function usesLoadedFont(typography: string, families: readonly string[]): boolean {
  return !families.length || families.some(family => typography.includes(family));
}
// A web font that finishes loading changes how much text in it fits, so that text is measured again. Only text in that
// font: measuring means laying the text out, and a big table has a lot of it (the interface loading a font of its own
// mustn't measure every card again).
if (typeof document !== 'undefined' && document.fonts?.addEventListener) {
  document.fonts.addEventListener('loadingdone', event => {
    const families = [...new Set(((event as FontFaceSetLoadEvent).fontfaces ?? []).map(face => face.family.replace(/^["']|["']$/g, '')).filter(Boolean))];
    for (const key of [...fittedSizes.keys()]) if (usesLoadedFont(key, families)) fittedSizes.delete(key);
    fontListeners.forEach(listener => listener(families));
  });
}

/**
 * Text whose font shrinks to fit its layer's box ("auto font size"): the largest size from `max` down to `min`, in
 * half pixels, at which the words neither overflow the box's height nor break out of its width. It is measured in the
 * page (only the layout can say how text wraps), again when the box resizes or a font loads, and remembered per text,
 * typography and box size so a table of the same cards measures each once.
 */
/**
 * The text box an input field is typed into, in place of its text layer's text and in its type (see src/inputFields.ts):
 * Enter submits (adds a line in a multiline field, where Ctrl+Enter or leaving the field submits), leaving it submits,
 * and Escape cancels. Characters the field doesn't take are left out; a value it can't submit yet says why.
 */
function FieldEditor({ settings, initial, source, editing }: { settings: InputSettings; initial: string; source: string; editing: FieldEditing }) {
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string>();
  const element = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const start = useRef({ initial, source }), done = useRef(false);
  useLayoutEffect(() => {
    const box = element.current;
    if (!box) return;
    box.focus({ preventScroll: true });
    box.setSelectionRange(box.value.length, box.value.length);
  }, []);
  const change = (raw: string) => {
    const value = cleanInput(settings, raw);
    setDraft(value); setProblem(undefined);
    if (!settings.delayed) editing.onLive(value, start.current.source);
  };
  const submit = () => {
    if (done.current) return true;
    const why = inputProblem(settings, draft);
    if (why) { setProblem(why); return false; }
    done.current = true;
    editing.onSubmit(draft, start.current.source, start.current.initial);
    return true;
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    editing.onCancel(start.current.initial, start.current.source);
  };
  const props = {
    ref: element, className: `field-editor${problem ? ' invalid' : ''}`, value: draft, placeholder: settings.placeholder,
    'aria-label': settings.placeholder ? `Input field: ${settings.placeholder}` : 'Input field', 'aria-invalid': !!problem, title: problem,
    spellCheck: false, autoComplete: 'off', maxLength: settings.maxLength,
    inputMode: settings.accept === 'integer' ? 'numeric' as const : settings.accept === 'decimal' ? 'decimal' as const : settings.accept === 'email' ? 'email' as const : undefined,
    onChange: (event: { target: { value: string } }) => change(event.target.value),
    onKeyDown: (event: React.KeyboardEvent) => {
      // The table's shortcuts (and its undo) stay out of the way while typing.
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); cancel(); }
      else if (event.key === 'Enter' && (!settings.multiline || event.ctrlKey || event.metaKey)) { event.preventDefault(); submit(); }
    },
    onBlur: () => { if (!submit()) cancel(); },
    onPointerDown: (event: PointerEvent) => event.stopPropagation(),
    onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
  };
  return <>
    {settings.multiline ? <textarea {...props} /> : <input type="text" {...props} />}
    {/* Said below the field, over the table (the field's own layers clip what overflows them). */}
    {problem && element.current && createPortal(<span className="field-problem" role="alert" style={{
      left: element.current.getBoundingClientRect().left, top: element.current.getBoundingClientRect().bottom + 4 }}>{problem}</span>, document.body)}
  </>;
}

function FitText({ text, max, min, typography }: { text: string; max: number; min: number; typography: string }) {
  const span = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState(max);
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    const listener = (families: readonly string[]) => { if (usesLoadedFont(typography, families)) setFonts(value => value + 1); };
    fontListeners.add(listener);
    return () => { fontListeners.delete(listener); };
  }, [typography]);
  useLayoutEffect(() => {
    const element = span.current, box = element?.parentElement;
    if (!element || !box) return;
    const fit = () => {
      const width = box.clientWidth, height = box.clientHeight;
      if (!width || !height) return; // Not laid out (hidden): keep the size until it is.
      const padding = getComputedStyle(box);
      const room = height - parseFloat(padding.paddingTop) - parseFloat(padding.paddingBottom);
      const key = JSON.stringify([text, typography, width, height, room, min, max]);
      let best = fittedSizes.get(key);
      if (best === undefined) {
        const fits = (candidate: number) => {
          element.style.fontSize = `${candidate}px`;
          return element.scrollWidth <= element.clientWidth + .5 && element.offsetHeight <= room + .5;
        };
        if (fits(max)) best = max;
        else {
          let low = min * 2, high = max * 2; // In half pixels: the largest that fits lies in [low, high).
          while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (fits(middle / 2)) low = middle; else high = middle; }
          best = low / 2;
        }
        if (fittedSizes.size > 2000) fittedSizes.delete(fittedSizes.keys().next().value!);
        if (document.fonts?.status !== 'loading') fittedSizes.set(key, best);
      }
      element.style.fontSize = `${best}px`;
      setSize(best);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text, typography, min, max, fonts]);
  return <span ref={span} className="fit-text" style={{ fontSize: size }}>{text}</span>;
}

/** Typography for text layers: weight, style, decoration, case, spacing, outline and shadow. */
function textStyle(node: DesignNode): CSSProperties {
  const strokeWidth = node.textStrokeWidth ?? 0;
  const shadow = node.textShadow && node.textShadow !== 'transparent'
    ? `${node.textShadowX ?? 0}px ${node.textShadowY ?? 0}px ${node.textShadowBlur ?? 0}px ${node.textShadow}` : undefined;
  return {
    fontWeight: node.fontWeight, fontStyle: node.italic ? 'italic' : undefined,
    textDecoration: node.textDecoration && node.textDecoration !== 'none' ? node.textDecoration : undefined,
    textTransform: node.textTransform && node.textTransform !== 'none' ? node.textTransform : undefined,
    letterSpacing: node.letterSpacing ? node.letterSpacing : undefined, lineHeight: node.lineHeight,
    // The outline is painted under the fill (as in design tools), so it is drawn twice as wide to show its full width.
    ...(strokeWidth > 0 && node.textStroke && node.textStroke !== 'transparent'
      ? { WebkitTextStroke: `${strokeWidth * 2}px ${node.textStroke}`, paintOrder: 'stroke fill' } : {}),
    textShadow: shadow,
  };
}

/**
 * The box a face draws in, in its component's coordinates (see src/componentExtent.ts), with what it's combined with,
 * which draws past its box too (as the table's TablePiece fits it).
 */
export function drawnExtent(component: Component, components: Component[], back: boolean, parts: readonly FacePart[] = []) {
  return parts.reduce((box, part) => {
    const at = pieceBounds({ x: part.x, y: part.y, rotation: part.rotation, scale: part.scale }, part.component, componentExtent(part.component, components, part.back));
    return { left: Math.min(box.left, at.left), top: Math.min(box.top, at.top), right: Math.max(box.right, at.right), bottom: Math.max(box.bottom, at.bottom) };
  }, componentExtent(component, components, back));
}

export const ComponentThumbnail = memo(function ComponentThumbnail({ component, components = [component], row = 0, back = false, hidden = false, width: fixedWidth = 100, height, piece, inputs, parts }: {
  component: Component; components?: Component[]; row?: number; back?: boolean; hidden?: boolean; width?: number;
  /** Fit this height instead of the width, keeping the component's aspect ratio. */
  height?: number;
  /** For a table piece: its id (for {{piece.…}} bindings) and what was typed into its input fields, shown as on the table. */
  piece?: string; inputs?: Instance['inputs'];
  /** What it's combined with (see ViewProps.parts), unless it's hidden. */
  parts?: FacePart[];
}) {
  // A component that draws past its box shows all it draws: the thumbnail fits that, with what it's combined with.
  const extent = drawnExtent(component, components, back || hidden, hidden ? undefined : parts);
  const extentWidth = extent.right - extent.left, extentHeight = extent.bottom - extent.top;
  const width = height !== undefined ? height * extentWidth / extentHeight : fixedWidth;
  const scale = width / extentWidth, shift = extent.left || extent.top ? `translate(${-extent.left * scale}px, ${-extent.top * scale}px) ` : '';
  return <div className="component-thumbnail" style={{ width, height: extentHeight * scale }}>
    <div style={{ transform: `${shift}scale(${scale})`, transformOrigin: 'top left' }}><ComponentView component={component} components={components} row={row} back={back} hidden={hidden} piece={piece} inputs={inputs} parts={hidden ? undefined : parts} /></div>
  </div>;
});

export type ImageFit = NonNullable<DesignNode['imageFit']>;
/** Where the picture sits inside an image layer, relative to its fitted, centred position. */
export function imagePlacement(node: Pick<DesignNode, 'imageOffsetX' | 'imageOffsetY' | 'imageScaleX' | 'imageScaleY' | 'imageRotation'>) {
  return { x: node.imageOffsetX ?? 0, y: node.imageOffsetY ?? 0, scaleX: node.imageScaleX ?? 1, scaleY: node.imageScaleY ?? 1, rotation: node.imageRotation ?? 0 };
}
/** The fitted picture size inside a layer box, before its placement is applied. Tiles cover the layer. */
export function fittedImageSize(fit: ImageFit, natural: { width: number; height: number } | undefined, width: number, height: number) {
  if (fit === 'stretch' || fit === 'tile' || !natural) return { width, height };
  const scale = fit === 'contain' ? Math.min(width / natural.width, height / natural.height)
    : fit === 'cover' ? Math.max(width / natural.width, height / natural.height) : 1;
  return { width: natural.width * scale, height: natural.height * scale };
}

const naturalSizes = new Map<string, { width: number; height: number }>();
/** The intrinsic size of an image source, loaded once and shared by every layer that shows it. */
export function useNaturalSize(src: string | undefined) {
  const [loaded, setLoaded] = useState<{ src: string; size: { width: number; height: number } }>();
  useEffect(() => {
    if (!src || naturalSizes.has(src)) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      const size = { width: image.naturalWidth, height: image.naturalHeight };
      if (!size.width || !size.height) return;
      if (naturalSizes.size > 256) naturalSizes.delete(naturalSizes.keys().next().value!);
      naturalSizes.set(src, size);
      if (live) setLoaded({ src, size });
    };
    image.src = src;
    return () => { live = false; };
  }, [src]);
  return src ? naturalSizes.get(src) ?? (loaded?.src === src ? loaded.size : undefined) : undefined;
}

/** An imported PDF (a texture) shows its first page. */
function PdfCover({ src, name }: { src: string; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let live = true;
    pdfPagePicture(src, 1, 600).then(picture => { if (live) setUrl(picture); }, () => undefined);
    return () => { live = false; };
  }, [src]);
  return url ? <img src={url} alt={name} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : <div className="image-placeholder">PDF</div>;
}

/** A page of a PDF as an image layer's picture, drawn once and shared (see src/pdfPages.ts). */
function PdfPageLayer({ src, page, node, contained }: { src: string; page: number; node: DesignNode; contained: boolean }) {
  const [shown, setShown] = useState<{ key: string; url?: string; failed?: boolean }>();
  const key = `${src.length}:${src.slice(-64)}#${page}`;
  useEffect(() => {
    let live = true;
    pdfPagePicture(src, page).then(url => { if (live) setShown({ key, url }); }, () => { if (live) setShown({ key, failed: true }); });
    return () => { live = false; };
  }, [src, page, key]);
  if (shown?.key === key && shown.url) return <ImageLayer src={shown.url} node={node} contained={contained} />;
  return <div className="image-placeholder">{shown?.key === key && shown.failed ? 'PDF unavailable' : `PDF page ${page}`}</div>;
}

/** An image layer's picture: fitted (stretch, contain, cover, original size or tiled), then moved, rotated and scaled; the layer crops it. */
function ImageLayer({ src, node, contained }: { src: string; node: DesignNode; contained: boolean }) {
  const fit: ImageFit = node.imageFit ?? 'cover';
  const natural = useNaturalSize(fit === 'contain' || fit === 'cover' ? src : undefined);
  const placed = imagePlacement(node);
  const moved = placed.x || placed.y || placed.rotation || placed.scaleX !== 1 || placed.scaleY !== 1;
  const transform = `translate(-50%, -50%)${moved ? ` translate(${placed.x}px, ${placed.y}px) rotate(${placed.rotation}deg) scale(${placed.scaleX}, ${placed.scaleY})` : ''}`;
  // Hug-sized layers can't be measured: keep the original fill-and-crop picture.
  if (!contained) return <img src={src} alt="" draggable={false} style={{ objectFit: fit === 'stretch' ? 'fill' : fit === 'original' ? 'none' : fit === 'tile' ? 'cover' : fit }} />;
  if (fit === 'tile') {
    const reach = Math.min(4 * MAX_SIZE, (node.width + node.height) * 3 / Math.max(.05, Math.min(placed.scaleX, placed.scaleY)));
    return <div className="image-tiles" aria-hidden="true" style={{ position: 'absolute', left: '50%', top: '50%', width: reach, height: reach, transform,
      backgroundImage: `url("${src}")`, backgroundRepeat: 'repeat', backgroundPosition: 'center' }} />;
  }
  const ratio = natural ? natural.width / natural.height : undefined;
  const size: CSSProperties = fit === 'original' ? { width: 'auto', height: 'auto' }
    : fit === 'stretch' || !ratio ? { width: '100%', height: '100%', objectFit: fit === 'stretch' ? 'fill' : fit }
    : fit === 'contain' ? { width: `min(100cqw, ${100 * ratio}cqh)`, height: `min(100cqh, ${100 / ratio}cqw)` }
    : { width: `max(100cqw, ${100 * ratio}cqh)`, height: `max(100cqh, ${100 / ratio}cqw)` };
  return <img src={src} alt="" draggable={false} style={{ position: 'absolute', left: '50%', top: '50%', maxWidth: 'none', maxHeight: 'none', ...size, transform }} />;
}
