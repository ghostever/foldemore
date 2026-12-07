/**
 * Shared 16×16 line icons for the panel.
 *
 * Source of truth: `design/icons/*.svg` (viewBox 0 0 16 16, stroke 1.6,
 * currentColor). Keep the path data in sync when the design files change.
 *
 * All icons are decorative: callers own the accessible name on the button.
 */
import React from 'react';

const h = React.createElement;

const SVG_BASE = {
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
  focusable: 'false',
};

function IconBase({ size = 12, className, children }) {
  return h(
    'svg',
    {
      ...SVG_BASE,
      width: size,
      height: size,
      className: 'pfd-icon' + (className ? ' ' + className : ''),
    },
    children,
  );
}

const CHEVRON_ROTATION = { down: 0, left: 90, up: 180, right: 270 };

/** One down-pointing chevron; direction is applied with an SVG rotation. */
export function ChevronIcon({ size = 12, direction = 'down', className } = {}) {
  const angle = CHEVRON_ROTATION[direction] === undefined ? 0 : CHEVRON_ROTATION[direction];
  return h(
    IconBase,
    { size, className },
    h(
      'g',
      { transform: `rotate(${angle} 8 8)` },
      h('path', { key: 'chevron', d: 'M3.5 5.75 L8 10.25 L12.5 5.75' }),
    ),
  );
}

/** Timeline channel key button: outline when empty, filled when a key exists. */
export function KeyframeIcon({ size = 12, filled = false, className } = {}) {
  return h(
    IconBase,
    { size, className },
    h('path', {
      key: 'diamond',
      d: 'M8 1.75 L14.25 8 L8 14.25 L1.75 8 Z',
      fill: filled ? 'currentColor' : 'none',
    }),
  );
}

/** Timeline channel identity icons: pose / position / rotation / camera. */
export function ChannelIcon({ channel, size = 12, className } = {}) {
  let body = null;
  if (channel === 'pose') {
    body = [
      h('path', { key: 'bone', d: 'M5.76 10.24 L10.24 5.76' }),
      h('circle', { key: 'bone-a', cx: 4.2, cy: 11.8, r: 2.2 }),
      h('circle', { key: 'bone-b', cx: 11.8, cy: 4.2, r: 2.2 }),
    ];
  } else if (channel === 'position') {
    body = [
      h('path', { key: 'axis', d: 'M8 4.4 L8 11.6 M4.4 8 L11.6 8' }),
      h('path', {
        key: 'arrows',
        d: 'M6.4 4.6 L8 3 L9.6 4.6 M6.4 11.4 L8 13 L9.6 11.4 M4.6 6.4 L3 8 L4.6 9.6 M11.4 6.4 L13 8 L11.4 9.6',
      }),
    ];
  } else if (channel === 'rotation') {
    body = [
      h('path', { key: 'arc', d: 'M8 12.3 A4.3 4.3 0 1 1 12.3 8' }),
      h('path', { key: 'arrow', d: 'M12.3 8 L11.0 6.4 M12.3 8 L13.6 6.4' }),
    ];
  } else if (channel === 'camera') {
    body = [
      h('rect', { key: 'body', x: 1.8, y: 4.8, width: 12.4, height: 8.4, rx: 2 }),
      h('path', { key: 'bump', d: 'M5.6 4.8 L6.6 2.8 H9.4 L10.4 4.8' }),
      h('circle', { key: 'lens', cx: 8, cy: 9, r: 2.6 }),
    ];
  }
  return body ? h(IconBase, { size, className }, body) : null;
}
/** Previous / next keyframe transport: bar + chevron, line style. */
export function KeyframeStepIcon({ size = 12, direction = 'prev', className } = {}) {
  const prev = direction !== 'next';
  return h(
    IconBase,
    { size, className },
    h('path', { key: 'bar', d: prev ? 'M12.4 3.2 V12.8' : 'M3.6 3.2 V12.8' }),
    h('path', {
      key: 'chevron',
      d: prev ? 'M9.6 4.4 L5.8 8 L9.6 11.6' : 'M6.4 4.4 L10.2 8 L6.4 11.6',
    }),
  );
}

/** Draw tool: pencil. */
export function DrawIcon({ size = 16, className } = {}) {
  return h(
    IconBase,
    { size, className },
    h('path', { key: 'body', d: 'M3 13 L3.9 9.7 L10.7 2.9 L13.1 5.3 L6.3 12.1 Z' }),
    h('path', { key: 'tip', d: 'M9.5 4.1 L11.9 6.5' }),
  );
}

/** Calibrate tool: diagonal ruler with a tick. */
export function CalibrateIcon({ size = 16, className } = {}) {
  return h(
    IconBase,
    { size, className },
    h('path', { key: 'body', d: 'M2.4 10.9 L10.9 2.4 L13.6 5.1 L5.1 13.6 Z' }),
    h('path', { key: 'tick', d: 'M5.2 8.1 L6.9 9.8' }),
    h('path', { key: 'tick2', d: 'M7.8 5.5 L9.5 7.2' }),
  );
}

/** Measure tool: horizontal ruler with ticks. */
export function MeasureIcon({ size = 16, className } = {}) {
  return h(
    IconBase,
    { size, className },
    h('rect', { key: 'body', x: 1.8, y: 5.2, width: 12.4, height: 5.6, rx: 1 }),
    h('path', { key: 'ticks', d: 'M4.6 5.2 V7.2 M8 5.2 V8 M11.4 5.2 V7.2' }),
  );
}

/** Fit view: four corner brackets. */
export function FitIcon({ size = 16, className } = {}) {
  return h(
    IconBase,
    { size, className },
    h('path', {
      key: 'corners',
      d: 'M3 6 V3 H6 M10 3 H13 V6 M13 10 V13 H10 M6 13 H3 V10',
    }),
    h('rect', { key: 'inner', x: 6, y: 6, width: 4, height: 4, rx: 0.6 }),
  );
}
