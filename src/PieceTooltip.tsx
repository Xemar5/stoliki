import { useContext } from 'react';
import { ComponentView } from './ComponentView';
import { applyComponentBindings } from './bindings';
import type { Component } from './domain';
import { ProjectConverters, useMemoryFields } from './memoryBindings';
import { popupSettings } from './popups';
import { withTooltipData } from './tooltips';
import { cssPx } from './uiScale';
import './playgroundPreview.css';

const GAP = 18, EDGE = 8;

/**
 * A piece's hover tooltip (see src/tooltips.ts): its popup component, with the piece's data, beside the pointer at
 * (x, y) in screen pixels. It's drawn at the popup's own scale, shrunk to fit under half the window, and moves to the
 * other side of the pointer where it would leave the window. It never takes the pointer.
 */
export function PieceTooltip({ popup, data, x, y, components }: {
  popup: Component; data: Record<string, string>; x: number; y: number; components: Component[];
}) {
  const view = { width: cssPx(window.innerWidth), height: cssPx(window.innerHeight) };
  const at = { x: cssPx(x), y: cssPx(y) };
  // Its scale as its own bindings set it, from the piece's data (and memory), as its face shows.
  const shown = withTooltipData(popup, data), memory = useMemoryFields(shown), converters = useContext(ProjectConverters);
  const own = popupSettings(applyComponentBindings(shown, { ...memory, ...shown.rows[0] ?? {} }, converters)).scale;
  const scale = own * Math.min(1, view.width * .5 / (popup.width * own), view.height * .5 / (popup.height * own));
  const width = popup.width * scale, height = popup.height * scale;
  const side = (from: number, size: number, room: number) => {
    const after = from + GAP;
    const start = after + size > room - EDGE ? from - GAP - size : after;
    return Math.max(EDGE, Math.min(start, room - EDGE - size));
  };
  return <div className="piece-tooltip" role="tooltip" aria-label={popup.name}
    style={{ left: side(at.x, width, view.width), top: side(at.y, height, view.height), width, height }}>
    <div className="popup-face" style={{ width: popup.width, height: popup.height, transform: `scale(${scale})` }}>
      <ComponentView component={shown} components={components} row={0} />
    </div>
  </div>;
}
