/**
 * Styles for the paper-fold designer main panel.
 *
 * Rules:
 *  - every selector is prefixed with `.pfd-`;
 *  - V2: `.pfd-app` scopes all `--dsw-alias-*` tokens to the dark palette, so
 *    the panel looks identical inside the host and in the standalone build
 *    (the standalone theme.css uses the same values). These token definitions
 *    are the only place where literal palette colours are declared; component
 *    rules still consume `var(--dsw-alias-*)` exclusively;
 *  - the four paper art colours are allowed as literals for legend swatches
 *    (they describe the 3D mesh colours);
 *  - the canvas keeps `flex: 1; min-width: 0; min-height: 0; position: relative`
 *    because scene.js mounts an absolutely positioned canvas inside it.
 */

export const CSS = `
.pfd-app {
  /* ---- whyme paper palette (scoped; overrides the host theme) ---- */
  color-scheme: light;
  --dsw-alias-bg-base: #E7E5E1;
  --dsw-alias-bg-layer-1: #F4F0E7;
  --dsw-alias-bg-layer-2: #FDFBF7;
  --dsw-alias-bg-overlay: #EDE8DD;
  --dsw-alias-border-l1: #CFC8BC;
  --dsw-alias-border-l2: #1B254B;
  --dsw-alias-brand-primary: #1B254B;
  --dsw-alias-label-primary: #1B254B;
  --dsw-alias-label-secondary: #676D89;
  --dsw-alias-state-error-primary: #D8516B;
  --dsw-alias-state-idle-primary: #9A9FAA;
  --dsw-alias-state-success-primary: #6B9E4F;
  --dsw-alias-state-warn-primary: #C58A2A;
  --dsw-specific-sidebar-fill: #F4F0E7;

  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.4;
  -webkit-font-smoothing: antialiased;
}

/* 英文界面使用专用拉丁字体；中文仍回退到系统中文栈。 */
.pfd-app:lang(en) {
  font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI",
    "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}


.pfd-app *,
.pfd-app *::before,
.pfd-app *::after {
  box-sizing: border-box;
}

/* ---------- top toolbar (44px) ---------- */

.pfd-toolbar {
  display: flex;
  flex: 0 0 44px;
  align-items: center;
  gap: 8px;
  height: 44px;
  min-height: 44px;
  padding: 0 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
}

.pfd-toolbar::-webkit-scrollbar {
  height: 0;
}

.pfd-brand {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  margin-right: 24px;
}

.pfd-brand-icon {
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-brand-primary);
}

.pfd-brand-logo {
  display: inline-flex;
  align-items: center;
  max-width: 120px;
  color: var(--dsw-alias-label-primary);
}

.pfd-brand-copy {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 1px;
  min-width: 0;
  line-height: 1.05;
  white-space: nowrap;
}

.pfd-slogan {
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  text-overflow: ellipsis;
}

.pfd-version {
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 9px;
  font-weight: 500;
  letter-spacing: 0.01em;
}

.pfd-brand-logo--button {
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.pfd-brand-logo--button:hover {
  opacity: 0.78;
}

.pfd-logo {
  display: block;
  width: auto;
  height: 24px;
  fill: currentColor;
}

.pfd-tabs {
  display: flex;
  flex: 0 0 auto;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
}

.pfd-tab {
  height: 22px;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.pfd-tab:hover {
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
}

.pfd-tab--active,
.pfd-tab--active:hover {
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
  box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l1);
}

.pfd-tab:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}

.pfd-divider {
  flex: 0 0 auto;
  width: 1px;
  height: 20px;
  margin: 0 2px;
  background: var(--dsw-alias-border-l1);
}

.pfd-group {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
}

.pfd-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.pfd-btn:hover:not(:disabled) {
  background: var(--dsw-alias-bg-overlay);
}

.pfd-btn:active:not(:disabled) {
  background: var(--dsw-alias-bg-overlay);
}

.pfd-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}

.pfd-btn:disabled {
  opacity: 0.42;
  cursor: default;
}

.pfd-btn--active,
.pfd-btn--active:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}

.pfd-btn--danger {
  color: var(--dsw-alias-state-error-primary);
}

.pfd-btn--danger:hover:not(:disabled) {
  border-color: var(--dsw-alias-state-error-primary);
}

.pfd-btn svg {
  display: block;
}

.pfd-globals {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  margin-left: auto;
  padding-left: 4px;
}

.pfd-field {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 5px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  white-space: nowrap;
}

.pfd-field-label {
  color: var(--dsw-alias-label-secondary);
}

.pfd-select {
  height: 24px;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.pfd-select:hover {
  background: var(--dsw-alias-bg-overlay);
}

.pfd-select:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}

.pfd-range {
  width: 96px;
  height: 16px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  accent-color: var(--dsw-alias-brand-primary);
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
}

.pfd-range:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
  border-radius: 4px;
}

.pfd-range::-webkit-slider-runnable-track {
  height: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 2px;
  background: var(--dsw-alias-bg-overlay);
}

.pfd-range::-webkit-slider-thumb {
  width: 12px;
  height: 12px;
  margin-top: -4px;
  border: 2px solid var(--dsw-alias-bg-layer-1);
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
  -webkit-appearance: none;
  appearance: none;
}

.pfd-range::-moz-range-track {
  height: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 2px;
  background: var(--dsw-alias-bg-overlay);
}

.pfd-range::-moz-range-thumb {
  width: 10px;
  height: 10px;
  border: 2px solid var(--dsw-alias-bg-layer-1);
  border-radius: 50%;
  background: var(--dsw-alias-brand-primary);
}

.pfd-value {
  min-width: 34px;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.pfd-file-input {
  display: none;
}

/* ---------- main 3-column layout ---------- */

.pfd-main {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.pfd-sidebar {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding-bottom: var(--pfd-sidebar-cover, 0px);
  background: var(--dsw-alias-bg-layer-1);
}

.pfd-sidebar--left {
  flex: 0 0 232px;
  width: 232px;
  min-width: 232px;
  border-right: 1px solid var(--dsw-alias-border-l1);
}

.pfd-sidebar--right {
  flex: 0 0 264px;
  width: 264px;
  min-width: 264px;
  border-left: 1px solid var(--dsw-alias-border-l1);
}


.pfd-panel-sub {
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  font-weight: 400;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pfd-panel-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 6px;
  overflow: auto;
  scrollbar-width: thin;
}

.pfd-panel-body::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.pfd-panel-body::-webkit-scrollbar-track {
  background: transparent;
}

.pfd-panel-body::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--dsw-alias-border-l2);
}

.pfd-tree {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.pfd-tree-item {
  display: flex;
  align-items: center;
  gap: 5px;
  width: 100%;
  height: 26px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
}

.pfd-tree-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 14px;
  width: 14px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
  cursor: pointer;
}

.pfd-tree-toggle:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
}

.pfd-tree-toggle:focus-visible {
  outline: 1px solid var(--dsw-alias-brand-primary);
  outline-offset: 0;
}

.pfd-tree-toggle-spacer {
  flex: 0 0 14px;
  width: 14px;
}

.pfd-tree-item:hover {
  background: var(--dsw-alias-bg-overlay);
}

.pfd-tree-item:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: -2px;
}

.pfd-tree-item--active,
.pfd-tree-item--active:hover {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-layer-2);
}

.pfd-tree-item--active .pfd-tree-name {
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}

.pfd-tree-item--dim {
  opacity: 0.5;
}

.pfd-tree-item--dim:hover {
  opacity: 0.8;
}

.pfd-tree-item--hidden {
  opacity: 0.42;
}

.pfd-tree-item--hidden:hover {
  opacity: 0.72;
}

/* 父级被隐藏 → 子件跟着不可见，但自己的开关保持原样（不划线，只淡化） */
.pfd-tree-item--inherited-hidden {
  opacity: 0.55;
}

.pfd-tree-item--hidden .pfd-tree-name {
  color: var(--dsw-alias-label-secondary);
  text-decoration: line-through;
  text-decoration-color: var(--dsw-alias-label-secondary);
}

/* visibility (eye) toggle at the start of every part row */
.pfd-eye-btn {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}

.pfd-eye-btn:hover {
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
}

.pfd-eye-btn:focus-visible {
  outline: 1px solid var(--dsw-alias-brand-primary);
  outline-offset: 0;
}

.pfd-eye-btn--off {
  color: var(--dsw-alias-label-secondary);
  opacity: 0.7;
}

.pfd-eye-btn--off:hover {
  opacity: 1;
}

.pfd-tree-item--active .pfd-eye-btn {
  color: var(--dsw-alias-brand-primary);
}

.pfd-tree-name {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-primary);
  font-variant-numeric: tabular-nums;
}

.pfd-tree-parent {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  text-overflow: ellipsis;
}

.pfd-tree-angle {
  flex: 0 0 auto;
  margin-left: auto;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.pfd-tree-item .pfd-badge {
  flex: 0 0 auto;
}

.pfd-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-state-idle-primary);
}

.pfd-dot--on {
  background: var(--dsw-alias-state-success-primary);
}

.pfd-badge {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  height: 16px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
}

.pfd-badge--isolate {
  color: var(--dsw-alias-state-warn-primary);
}
.pfd-badge--avoid {
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-state-success-primary);
}


.pfd-empty-panel {
  padding: 12px 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.6;
}

/* ---------- canvas ---------- */

.pfd-canvas--face-align .pfd-canvas-tools,
.pfd-canvas--face-align .pfd-viewfinder,
.pfd-canvas--face-align .pfd-viewfinder-settings {
  display: none !important;
}

.pfd-canvas {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--dsw-alias-bg-base);
}

.pfd-canvas {
  /* 宿主主面板若没有显式高度，画布仍有可用的最小高度 */
  min-height: 320px;
}

.pfd-hinge-dial {
  position: absolute;
  z-index: 6;
  width: 140px;
  height: 140px;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.pfd-hinge-dial[hidden] {
  display: none;
}

.pfd-hinge-dial svg {
  display: block;
  width: 140px;
  height: 140px;
  overflow: visible;
}

.pfd-hinge-dial-guide {
  fill: none;
  stroke: #1B254B;
  stroke-opacity: 0.16;
  stroke-width: 1;
}

.pfd-hinge-dial-wedge {
  fill: rgb(216 81 107 / 20%);
}

.pfd-hinge-dial-arc {
  stroke: #C92A20;
  stroke-width: 2;
  stroke-linecap: round;
}

.pfd-hinge-dial-base {
  stroke: #D8516B;
  stroke-opacity: 0.55;
  stroke-width: 1.5;
  stroke-linecap: round;
}

.pfd-hinge-dial-edge {
  stroke: #B63B58;
  stroke-width: 2.5;
  stroke-linecap: round;
}

.pfd-hinge-dial-center {
  fill: #FDFBF7;
  stroke: #B63B58;
  stroke-width: 1.5;
}

.pfd-hinge-dial-ring {
  fill: none;
  stroke: #B63B58;
  stroke-opacity: 0.7;
  stroke-width: 1.2;
}

.pfd-hinge-fan-label {
  position: absolute;
  z-index: 6;
  pointer-events: none;
  padding: 3px 7px;
  border: 1.5px solid #1B254B;
  border-radius: 6px;
  background: #FDFBF7;
  color: #1B254B;
  font-size: 12px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  white-space: nowrap;
  box-shadow: 0 2px 0 rgb(27 37 75 / 14%);
}

.pfd-hinge-fan-label[hidden] {
  display: none;
}

.pfd-canvas > canvas {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* floating canvas tools (top-left) */
.pfd-canvas-tools {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 6px;
  pointer-events: none;
}

.pfd-canvas-toggle {
  pointer-events: auto;
  box-shadow: 0 1px 4px rgb(0 0 0 / 35%);
}

.pfd-canvas-toggle-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: inherit;
}

.pfd-canvas-toggle-label {
  font-size: 11px;
  line-height: 1;
}

/* 网格设置：工具栏内的小 popover */
.pfd-grid-menu {
  position: relative;
  pointer-events: auto;
}

.pfd-grid-menu-summary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 26px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 7px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
  list-style: none;
  box-shadow: 0 1px 4px rgb(0 0 0 / 25%);
}

.pfd-grid-menu-summary::-webkit-details-marker {
  display: none;
}

.pfd-grid-menu[open] > .pfd-grid-menu-summary {
  color: var(--dsw-alias-label-primary);
}

.pfd-grid-menu-body {
  position: absolute;
  top: calc(100% + 7px);
  left: 0;
  z-index: 30;
  width: 264px;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-base);
  box-shadow: 0 10px 26px rgb(27 37 75 / 18%);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.pfd-grid-menu-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--dsw-alias-label-primary);
}

.pfd-grid-step-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
}

.pfd-grid-snap-switch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.pfd-grid-snap-switch .pfd-switch-label {
  white-space: nowrap;
}

.pfd-grid-snap-switch .pfd-switch-hint {
  flex: 1 0 100%;
  margin-left: 40px;
  white-space: normal;
  line-height: 1.4;
}

.pfd-grid-step-row input {
  width: 78px;
  padding: 3px 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px;
  background: var(--dsw-alias-bg-base);
  color: inherit;
  font: inherit;
}

/* ---------- reference image (PNG) editing ---------- */

.pfd-texture-edit-layer {
  position: absolute;
  inset: 0;
  z-index: 7;
  cursor: move;
  touch-action: none;
}
.pfd-texture-edit-layer:active {
  cursor: grabbing;
}
.pfd-texture-edit-outline {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: visible;
}
.pfd-texture-edit-outline polygon {
  fill: rgb(255 216 79 / 8%);
  stroke: #FF8800;
  stroke-width: 1.5;
  stroke-dasharray: 6 4;
}
.pfd-texture-scale-handle {
  position: absolute;
  width: 12px;
  height: 12px;
  margin: -6px 0 0 -6px;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 2px;
  background: #FFFDF8;
  box-shadow: 0 1px 0 rgb(27 37 75 / 22%);
  cursor: nwse-resize;
}
.pfd-texture-scale-handle:hover {
  background: #FFD84F;
}
.pfd-texture-pin-target {
  position: absolute;
  box-sizing: border-box;
  width: 26px;
  height: 26px;
  margin: -13px 0 0 -13px;
  padding: 0;
  border: 2px solid #FF8800;
  border-radius: 50%;
  background: transparent;
  color: #FF8800;
  cursor: crosshair;
  overflow: visible;
}
.pfd-texture-pin-target::before,
.pfd-texture-pin-target::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 2px;
  height: 32px;
  border-radius: 1px;
  background: currentColor;
  transform: translate(-50%, -50%) rotate(45deg);
  pointer-events: none;
}
.pfd-texture-pin-target::after {
  transform: translate(-50%, -50%) rotate(-45deg);
}
.pfd-texture-pin-target:hover {
  color: #B86300;
  border-color: #B86300;
}
.pfd-texture-pin-target--locked {
  border-color: #1B254B;
  color: #1B254B;
  cursor: grab;
}
.pfd-texture-pin-cross {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.pfd-reference-layer {
  position: absolute;
  inset: 0;
  z-index: 1;
  cursor: grab;
  touch-action: none;
}

.pfd-reference-layer:active {
  cursor: grabbing;
}

/* 校准弹窗：缩放对象三档开关 */
.pfd-reference-switches {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
}

.pfd-calibration-target {
  margin: 2px 0 0;
  align-self: flex-start;
}

/* 校准时让点击穿到画布取点；参考图拖动暂时关闭 */
.pfd-reference-layer--passive {
  pointer-events: none;
}

.pfd-reference-layer--passive .pfd-reference-hint {
  display: none;
}

.pfd-reference-hint {
  position: absolute;
  top: 84px;
  left: 50%;
  padding: 4px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
  pointer-events: none;
  transform: translateX(-50%);
}

.pfd-reference-missing {
  position: absolute;
  top: 12px;
  left: 50%;
  z-index: 2;
  max-width: calc(100% - 24px);
  padding: 5px 10px;
  border: 1px solid var(--dsw-alias-state-warn-primary);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-state-warn-primary);
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
  pointer-events: none;
  transform: translateX(-50%);
}

.pfd-overlay {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}

.pfd-overlay--error {
  z-index: 3;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-state-error-primary);
}

.pfd-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 280px;
}

.pfd-empty-icon {
  display: inline-flex;
  color: var(--dsw-alias-label-secondary);
  opacity: 0.55;
}

.pfd-empty-text {
  color: inherit;
  font-size: 12px;
  line-height: 1.6;
}

.pfd-hint {
  position: absolute;
  bottom: 14px;
  left: 50%;
  z-index: 2;
  max-width: calc(100% - 24px);
  padding: 5px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.5;
  text-align: center;
  white-space: normal;
  pointer-events: none;
  transform: translateX(-50%);
}

.pfd-legend {
  position: absolute;
  bottom: 10px;
  left: 10px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 7px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  line-height: 1;
  pointer-events: none;
}

.pfd-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}

.pfd-swatch {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
}

.pfd-swatch--a {
  background: #FFDD00;
}

.pfd-swatch--b {
  background: #7D9AC9;
}

.pfd-swatch--side {
  background: #00AA55;
}

.pfd-swatch--hinge {
  background: #FF2222;
}

.pfd-swatch--normal {
  background: #00e5ff;
}

.pfd-swatch--outline {
  background: #D8516B;
}


/* ---------- right properties panel ---------- */

.pfd-props {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px;
}

.pfd-align-selected {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 7px;
  padding: 7px 8px;
  border: 1.5px solid #1B254B;
  border-radius: 8px;
  background: #FFF8D9;
  font-size: 11px;
  font-weight: 800;
}

.pfd-align-selected-face {
  padding: 2px 5px;
  border-radius: 4px;
  background: #FFD84F;
}

.pfd-align-selected-name {
  color: #1B254B;
}

/* 对齐选项活在「操作」区块内：和操作按钮之间用一条虚线分开，不再单独成块 */
.pfd-align-inline {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
  padding-top: 8px;
  border-top: 1px dashed #C9C2B2;
}

.pfd-align-inline .pfd-subsection-label {
  margin: 0;
  color: #1B254B;
  font-size: 11px;
}

.pfd-align-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 2px 0 4px;
  padding: 8px;
  border: 1px solid #DCD5C8;
  border-radius: 7px;
  background: #FFFDF8;
}

.pfd-align-normal {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.pfd-align-normal .pfd-subsection-label {
  margin: 0;
}

.pfd-align-normal .pfd-actions {
  flex: 1 1 auto;
}

.pfd-align-ground {
  width: 100%;
  height: 30px;
  margin: 7px 0 9px;
  border: 1.5px solid #1B254B;
  border-radius: 7px;
  background: #FFD84F;
  color: #1B254B;
  font: inherit;
  font-size: 11px;
  font-weight: 800;
  cursor: pointer;
}

.pfd-align-ground:hover:not(:disabled) {
  background: #FFE477;
}

.pfd-align-ground:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.pfd-align-axis-wrap {
  display: flex;
  justify-content: center;
  margin: 4px 0 2px;
  padding: 2px 0;
  border: 1.5px solid #1B254B;
  border-radius: 8px;
  background: #FDFBF7;
}

.pfd-align-axis {
  display: block;
  width: 100%;
  max-width: 196px;
  height: auto;
  overflow: visible;
}

.pfd-align-axis-dir {
  cursor: pointer;
  outline: none;
}

.pfd-align-axis-dir:hover .pfd-align-axis-label,
.pfd-align-axis-dir:focus-visible .pfd-align-axis-label {
  fill: #1B254B;
  font-weight: 900;
}

.pfd-align-axis-dir:hover .pfd-align-axis-endpoint,
.pfd-align-axis-dir:focus-visible .pfd-align-axis-endpoint {
  r: 6;
}

.pfd-align-axis-dir--disabled {
  cursor: not-allowed;
  opacity: 0.35;
  pointer-events: none;
}

.pfd-align-axis-center {
  fill: #1B254B;
}

.pfd-align-axis-endpoint {
  stroke: #FDFBF7;
  stroke-width: 1.5;
}

.pfd-align-axis-label {
  fill: #1B254B;
  font-size: 10px;
  font-weight: 800;
  paint-order: stroke;
  stroke: #FDFBF7;
  stroke-width: 2.5px;
}

.pfd-props-title {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 600;
}

.pfd-props-title .pfd-badge {
  font-weight: 400;
}

.pfd-kv {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}

.pfd-kv-value {
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
  text-align: right;
  overflow-wrap: anywhere;
  text-overflow: ellipsis;
}

.pfd-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}

.pfd-section-title {
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.pfd-fold-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pfd-fold-row .pfd-range {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
}

.pfd-btn--step {
  width: 26px;
  padding: 0;
  font-weight: 600;
}

.pfd-scalemark {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.pfd-angle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}

.pfd-angle-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pfd-angle-input {
  width: 74px;
  height: 28px;
  font-size: 12px;
  text-align: right;
}

.pfd-note {
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.pfd-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.pfd-shortcuts {
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.pfd-kbd {
  display: inline-block;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 3px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  line-height: 14px;
}

/* ---------- bottom status bar (26px) ---------- */

.pfd-toast {
  position: absolute;
  left: 50%;
  top: 18px;
  transform: translateX(-50%);
  z-index: 1200;
  max-width: min(560px, calc(100% - 32px));
  padding: 9px 16px;
  border: 1px solid var(--dsw-alias-state-success-primary, #35c27a);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
  pointer-events: none;
}

.pfd-statusbar {
  display: flex;
  flex: 0 0 26px;
  align-items: center;
  gap: 12px;
  height: 26px;
  min-height: 26px;
  padding: 0 10px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
}

.pfd-status-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  text-overflow: ellipsis;
}

.pfd-status-copy {
  flex: 0 0 auto;
  height: 18px;
  padding: 0 7px;
  margin-right: 2px;
  border: 1px solid #1B254B;
  border-radius: 999px;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  line-height: 16px;
  cursor: pointer;
}

.pfd-status-copy:hover {
  background: #FFD84F;
}

.pfd-status-meta {

  display: flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 12px;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}

.pfd-status-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* ---------- sidebar icon ---------- */

.pfd-icon {
  display: block;
  flex: 0 0 auto;
  color: currentColor;
}

.pfd-icon--active {
  color: var(--dsw-alias-brand-primary);
}

/* ---------- thickness-avoidance indicators ---------- */

.pfd-avoided-on {
  color: var(--dsw-alias-state-success-primary);
  font-weight: 600;
}

.pfd-avoided-off {
  color: var(--dsw-alias-label-secondary);
}

.pfd-status-item--avoid {
  color: var(--dsw-alias-state-success-primary);
}

/* ---------- global settings (step count + face colors) ---------- */

.pfd-global-settings {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  margin-bottom: 8px;
}

.pfd-step-row {
  align-items: center;
  gap: 8px;
}

.pfd-step-input-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pfd-number {
  width: 58px;
  height: 24px;
  padding: 0 6px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  font: inherit;
  font-size: 12px;
  text-align: right;
}

.pfd-number:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}

.pfd-step-unit {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}

.pfd-subtitle {
  margin: 8px 0 4px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-weight: 600;
}

.pfd-color-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pfd-color-editor {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding-top: 6px;
  border-top: 1px dashed var(--dsw-alias-border-l1);
}

.pfd-color-editor:first-child {
  padding-top: 0;
  border-top: 0;
}

.pfd-color-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pfd-channel-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pfd-channel-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pfd-channel-label {
  flex: 0 0 12px;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  font-weight: 600;
  text-align: center;
}

.pfd-channel-range {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  height: 14px;
}

.pfd-channel-value {
  flex: 0 0 26px;
  color: var(--dsw-alias-label-primary);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.pfd-hex-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pfd-hex-label {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  letter-spacing: 0.04em;
}

.pfd-hex-input {
  flex: 0 0 82px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}

.pfd-hex-input:focus {
  outline: none;
  border-color: var(--dsw-alias-brand-primary);
}

.pfd-fold-increment {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--dsw-alias-border-l1);
}

.pfd-step-slider {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pfd-step-track {
  position: relative;
  padding-bottom: 14px;
}

.pfd-step-range {
  display: block;
  width: 100%;
  margin: 0;
}

.pfd-step-ticks {
  position: absolute;
  left: 0;
  right: 0;
  top: 10px;
  height: 16px;
  pointer-events: none;
}

.pfd-step-tick {
  position: absolute;
  top: 0;
  width: 12px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  pointer-events: auto;
  cursor: pointer;
  transform: translateX(-50%);
}

.pfd-step-tick:hover {
  background: rgb(255 216 79 / 18%);
}

.pfd-step-tick::before {
  content: "";
  position: absolute;
  top: 0;
  left: 50%;
  width: 1px;
  height: 8px;
  border-radius: 1px;
  background: #B8B1A5;
  transform: translateX(-50%);
}

.pfd-step-tick:hover::before {
  width: 2px;
  background: #1B254B;
}

.pfd-step-tick--active::before {
  width: 2px;
  background: #1B254B;
}

.pfd-step-tick--end {
  transform: translateX(-100%);
}

.pfd-step-tick--end::before {
  left: 100%;
}

.pfd-step-tick:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 1px;
}

.pfd-rotation-step-labels {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1px;
  margin-top: 1px;
}
.pfd-rotation-step-label {
  flex: 0 0 auto;
  padding: 1px 2px;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #676D89;
  font: inherit;
  font-size: 9px;
  font-weight: 600;
  line-height: 14px;
  cursor: pointer;
  white-space: nowrap;
}
.pfd-rotation-step-label:hover {
  background: #FFF8D9;
  color: #1B254B;
}
.pfd-rotation-step-label--active {
  background: #FFD84F;
  color: #1B254B;
  font-weight: 800;
}
.pfd-rotation-step-label:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 1px;
}
.pfd-step-track--rotation {
  padding-bottom: 12px;
}
.pfd-panel-subtabs {
  display: flex;
  gap: 4px;
  margin: 0 0 8px;
  padding: 3px;
  border: 1px solid rgb(27 37 75 / 18%);
  border-radius: 8px;
  background: rgb(255 255 255 / 38%);
}
.pfd-panel-subtab {
  flex: 1 1 0;
  height: 25px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #676D89;
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.pfd-panel-subtab--active {
  background: #FFD84F;
  color: #1B254B;
}
.pfd-texture-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 8px;
}
.pfd-texture-field {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.pfd-texture-field .pfd-field-label {
  flex: 0 0 auto;
  min-width: 12px;
  font-size: 10px;
  color: #676D89;
}
.pfd-texture-field .pfd-number {
  min-width: 0;
  width: 100%;
}
.pfd-texture-pins {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pfd-texture-pin {
  padding: 6px 7px;
  border: 1px solid rgb(27 37 75 / 14%);
  border-radius: 7px;
  background: rgb(255 255 255 / 30%);
}
.pfd-color-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  cursor: pointer;
}

.pfd-color-label {
  flex: 1 1 auto;
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pfd-color-input {
  flex: 0 0 26px;
  width: 26px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  background: transparent;
  cursor: pointer;
}

.pfd-color-input::-webkit-color-swatch-wrapper {
  padding: 1px;
}

.pfd-color-input::-webkit-color-swatch {
  border: none;
  border-radius: 3px;
}

.pfd-color-hex {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
}

/* ---------- global settings: edge appearance ---------- */

.pfd-edge-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pfd-slider-block {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.pfd-slider-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.pfd-slider-label {
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
}

.pfd-slider-value {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.pfd-range--wide {
  width: 100%;
  flex: 0 0 auto;
}

/* ---------- canvas overlays: bind confirm / hovered part name ---------- */

.pfd-bind-confirm {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(460px, calc(100% - 32px));
  padding: 8px 10px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-overlay);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.34);
}

.pfd-bind-confirm-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pfd-btn--primary,
.pfd-btn--primary:hover:not(:disabled) {
  color: #ffffff;
  background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary);
}

.pfd-btn--primary:hover:not(:disabled) {
  filter: brightness(1.08);
}

.pfd-btn--bind-confirm {
  flex: 0 0 auto;
  min-width: 64px;
  font-weight: 600;
}

.pfd-hover-name {
  position: absolute;
  left: 18px;
  bottom: 42px;
  z-index: 4;
  max-width: calc(100% - 36px);
  padding: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  border: 0;
  border-radius: 0;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: 0.01em;
  white-space: nowrap;
  text-overflow: ellipsis;
  text-shadow: 0 1px 0 rgb(253 251 247 / 80%);
  pointer-events: none;
}
/* 面颜色：紧凑行 + 弹层编辑器（RGB/HEX 只在弹层中出现） */
.pfd-color-row--compact {
  justify-content: space-between;
  gap: 10px;
  min-height: 30px;
  padding: 2px 0;
  cursor: default;
}

.pfd-color-swatch {
  flex: 0 0 auto;
  width: 34px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
  cursor: pointer;
}

.pfd-color-swatch:hover,
.pfd-color-swatch:focus-visible {
  outline: 1px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}

.pfd-color-popover {
  width: 264px;
  padding: 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.pfd-color-popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pfd-color-popover-title {
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 600;
}

.pfd-color-popover-close {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.pfd-color-popover-close:hover {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}

.pfd-color-popover-swatch {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pfd-color-popover-swatch .pfd-color-input {
  width: 42px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  background: transparent;
}

.pfd-color-popover .pfd-channel-list {
  gap: 3px;
}

.pfd-color-picker-block {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.pfd-color-canvas {
  display: block;
  width: 100%;
  height: 108px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 5px;
  cursor: crosshair;
  touch-action: none;
}

.pfd-color-hue-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pfd-hue-label {
  flex: 0 0 auto;
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
}

.pfd-hue-range {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  height: 14px;
  accent-color: transparent;
  background: linear-gradient(90deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000);
  border-radius: 7px;
  appearance: none;
}

.pfd-eyedropper {
  flex: 0 0 auto;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 10px;
  cursor: pointer;
}

.pfd-eyedropper:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
}

.pfd-eyedropper:disabled {
  opacity: 0.45;
  cursor: default;
}


/* ---------- V14: panels / multi-select / reference panel ---------- */

.pfd-parts-panel {
  padding: 2px;
}





.pfd-tree-item--bind-disabled {
  opacity: 0.35;
  cursor: default;
}

.pfd-tree-item--bind-disabled:hover {
  background: transparent;
}

.pfd-selection-hint {
  padding: 6px 8px;
  border: 1px dashed var(--dsw-alias-border-l2);
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font-size: 10px;
  line-height: 1.5;
}

.pfd-note--warn {
  color: var(--dsw-alias-state-warn-primary);
}

.pfd-inline-number {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.pfd-reference-panel .pfd-panel-sub {
  max-width: 140px;
}

.pfd-confirm-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
  padding: 8px;
  border: 1px solid var(--dsw-alias-state-error-primary);
  border-radius: 6px;
  background: var(--dsw-alias-bg-overlay);
}

.pfd-confirm-text {
  color: var(--dsw-alias-state-error-primary);
  font-size: 11px;
  line-height: 1.5;
}

.pfd-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

/* ---- 尺寸校准 ---- */
.pfd-calibration-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.52);
}

.pfd-calibration-dialog {
  width: min(440px, calc(100vw - 48px));
  box-sizing: border-box;
  padding: 22px 22px 18px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(255,255,255,0.16));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, #22262c);
  color: var(--dsw-alias-label-primary, #f2f4f7);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
  font: 13px/1.55 system-ui, -apple-system, sans-serif;
}

.pfd-calibration-title {
  margin-bottom: 6px;
  font-size: 15px;
  font-weight: 600;
}

.pfd-calibration-measure {
  margin: 10px 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.06));
  color: var(--dsw-alias-label-secondary, #b7bec8);
  font-variant-numeric: tabular-nums;
}

.pfd-calibration-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pfd-calibration-row .pfd-number {
  flex: 1 1 auto;
  min-width: 0;
}

.pfd-calibration-row .pfd-select {
  flex: 0 0 72px;
}

.pfd-calibration-error {
  margin-top: 8px;
  color: var(--dsw-alias-state-error-primary, #ff6b6b);
}

.pfd-calibration-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 14px;
}

.pfd-thickness-number {
  width: 64px;
  flex: 0 0 64px;
}


/* ---- 3D 快照面板 ---- */
.pfd-snapshot-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 2px;
}

.pfd-snapshot-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 34px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-1, rgba(255,255,255,0.04));
  color: var(--dsw-alias-label-primary, #f2f4f7);
  cursor: pointer;
  user-select: none;
}

.pfd-snapshot-item:hover {
  background: var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.09));
}

.pfd-snapshot-item--node {
  background: #EAF5EC;
  color: #1B254B;
}

.pfd-snapshot-item--root {
  background: #FFF6D6;
  color: #1B254B;
}

.pfd-snapshot-item--node:hover {
  background: #DDF0E0;
}

.pfd-snapshot-item--root:hover {
  background: #FFEFC2;
}

.pfd-snapshot-item--active {
  border-color: var(--dsw-alias-brand-primary, #5b9dff);
}

.pfd-snapshot-item--busy {
  opacity: 0.55;
  cursor: wait;
}

.pfd-snapshot-index {
  flex: 0 0 18px;
  color: var(--dsw-alias-label-secondary, #aeb7c3);
  font-size: 11px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.pfd-snapshot-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.pfd-snapshot-actions {
  display: flex;
  gap: 2px;
  flex: 0 0 auto;
}

.pfd-snapshot-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #aeb7c3);
  font-size: 13px;
  line-height: 22px;
  cursor: pointer;
}

.pfd-snapshot-btn:hover:not(:disabled) {
  background: var(--dsw-alias-bg-overlay, rgba(255,255,255,0.12));
  color: var(--dsw-alias-label-primary, #f2f4f7);
}

.pfd-snapshot-btn:disabled {
  opacity: 0.3;
  cursor: default;
}

.pfd-snapshot-btn--danger:hover:not(:disabled) {
  color: var(--dsw-alias-state-error-primary, #ff6b6b);
}

.pfd-snapshot-empty {
  padding: 10px 4px;
}

.pfd-snapshot-busy {
  padding: 8px 4px;
}


.pfd-snapshot-controls {
  flex-wrap: wrap;
}

.pfd-snapshot-duration {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 4px;
}

.pfd-snapshot-duration .pfd-number {
  width: 70px;
}

.pfd-snapshot-grip {
  flex: 0 0 14px;
  color: var(--dsw-alias-label-secondary, #8d97a4);
  font-size: 11px;
  letter-spacing: -2px;
  cursor: grab;
  user-select: none;
}

.pfd-snapshot-item--drag-over {
  border-color: var(--dsw-alias-brand-primary, #5b9dff);
  border-style: dashed;
}

.pfd-snapshot-item--dragging {
  opacity: 0.45;
}


.pfd-snapshot-update-hint {
  margin-top: 4px;
  color: var(--dsw-alias-label-secondary, #9aa4b1);
}

.pfd-snapshot-update-hint--ready {
  color: var(--dsw-alias-brand-primary, #5b9dff);
}



/* ========================================================================== */
/* whyme 纸感主题：暖纸底 + 墨蓝描边 + 荧光黄选中                             */
/* ========================================================================== */

.pfd-app {
  font-size: 12.5px;
  color: #1B254B;
  background: #E7E5E1;
}

/* 顶栏 */
.pfd-toolbar {
  flex-basis: 48px;
  height: 48px;
  min-height: 48px;
  gap: 7px;
  padding: 0 12px;
  border-bottom: 2px solid #1B254B;
  background: #F4F0E7;
}

.pfd-brand {
  gap: 8px;
}

.pfd-brand-icon {
  color: #1B254B;
}

.pfd-tabs {
  gap: 0;
  padding: 2px;
  border: 1.5px solid #1B254B;
  border-radius: 999px;
  background: #FDFBF7;
}

.pfd-tab {
  height: 26px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #1B254B;
  font-weight: 700;
}

.pfd-tab--active {
  background: #1B254B;
  color: #FFFDF8;
}

.pfd-divider {
  background: #CFC8BC;
}

/* 所有顶栏/面板按钮统一成纸感胶囊；危险色用粉色 */
.pfd-btn {
  height: 28px;
  padding: 0 10px;
  border: 1.5px solid #1B254B;
  border-radius: 999px;
  background: #FDFBF7;
  color: #1B254B;
  font-weight: 600;
}

.pfd-btn:hover:not(:disabled) {
  background: #FFF8D9;
  border-color: #1B254B;
  color: #1B254B;
}

.pfd-btn--active,
.pfd-btn--active:hover:not(:disabled) {
  background: #FFD84F;
  border-color: #1B254B;
  color: #1B254B;
}

.pfd-btn--danger {
  border-color: #D8516B;
  color: #B63B58;
  background: #FFF9F9;
}

.pfd-btn--danger:hover:not(:disabled) {
  background: #FFE4EA;
  color: #A92F4D;
}

.pfd-btn:disabled {
  opacity: 0.38;
  background: #EFEAE0;
  color: #8C8F9C;
}

.pfd-btn:focus-visible,
.pfd-tab:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 1px;
}

/* 左右栏 */
.pfd-sidebar {
  background: #F4F0E7;
  border-color: #1B254B;
}

.pfd-sidebar--left {
  border-right: 1.5px solid #CFC8BC;
}

.pfd-sidebar--right {
  border-left: 1.5px solid #CFC8BC;
}


.pfd-panel-sub {
  color: #676D89;
  font-weight: 500;
}

.pfd-panel-body {
  padding: 8px;
  background: #F4F0E7;
}

/* 右侧每一组变成纸感卡片 */
.pfd-section {
  margin: 8px 0;
  padding: 10px;
  border: 1.5px solid #1B254B;
  border-radius: 12px;
  background: #FDFBF7;
}

.pfd-section-title {
  display: inline-block;
  margin-bottom: 8px;
  padding: 0 2px;
  color: #1B254B;
  font-weight: 800;
  background: linear-gradient(transparent 58%, #FFD84F 58%);
}

.pfd-note {
  color: #676D89;
}

.pfd-actions {
  gap: 6px;
}

/* 零件树：纸感胶囊行 */
.pfd-tree-item {
  height: 30px;
  margin: 2px 0;
  padding: 0 8px;
  border: 1.5px solid transparent;
  border-radius: 999px;
  color: #1B254B;
}

.pfd-tree-item:hover {
  background: #FFF8D9;
  border-color: #1B254B;
}

.pfd-tree-item--active,
.pfd-tree-item--active:hover {
  background: #FFD84F;
  border-color: #1B254B;
  color: #1B254B;
}

.pfd-tree-item--active .pfd-tree-name {
  color: #1B254B;
  font-weight: 800;
}

.pfd-tree-item--dim {
  opacity: 0.42;
}

.pfd-tree-item--hidden .pfd-tree-name {
  color: #8C8F9C;
}

.pfd-tree-name {
  font-weight: 600;
}

.pfd-tree-toggle,
.pfd-eye-btn {
  color: #1B254B;
}

.pfd-tree-toggle:hover,
.pfd-eye-btn:hover {
  background: #FFF8D9;
}

.pfd-dot {
  border-color: #1B254B;
}

.pfd-dot--on {
  background: #D8516B;
  border-color: #D8516B;
}

.pfd-badge {
  border-radius: 999px;
  border: 1px solid #1B254B;
  background: #FFFDF8;
  color: #1B254B;
}

.pfd-badge--isolate {
  background: #EAF4FF;
}

.pfd-badge--avoid {
  background: #FFE9F0;
}

/* 表单控件 */
.pfd-field,
.pfd-inline-number,
.pfd-fold-row,
.pfd-split-row {
  color: #1B254B;
}

.pfd-field-label {
  color: #1B254B;
  font-weight: 600;
}

.pfd-number,
.pfd-select,
.pfd-text,
.pfd-hex-input {
  height: 28px;
  border: 1.5px solid #1B254B;
  border-radius: 7px;
  background: #FFFFFF;
  color: #1B254B;
}

.pfd-number:focus,
.pfd-select:focus,
.pfd-text:focus,
.pfd-hex-input:focus {
  outline: 2px solid #FFD84F;
  outline-offset: 0;
  border-color: #1B254B;
}

.pfd-range {
  accent-color: #FFD84F;
}

.pfd-value {
  color: #1B254B;
  font-weight: 700;
}

.pfd-note,
.pfd-hint,
.pfd-step-unit {
  color: #676D89;
}

/* 画布：暖纸；网格由 2D HTML Canvas 世界网格负责 */
.pfd-canvas {
  background-color: #E7E5E1;
}

.pfd-canvas-toggle,
.pfd-canvas-tools .pfd-btn {
  border: 1.5px solid #1B254B;
  background: #FDFBF7;
  color: #1B254B;
  box-shadow: 0 2px 0 rgb(27 37 75 / 14%);
}

.pfd-canvas-toggle:hover {
  background: #FFF8D9;
}

/* 画布工具按钮的激活态必须压过 .pfd-canvas-toggle 的默认底色：
   原点 / 网格 / 贴图等模式需要持续显示黄色，直到再次点击。 */
.pfd-canvas-toggle.pfd-btn--active,
.pfd-canvas-toggle.pfd-btn--active:hover:not(:disabled) {
  background: #FFD84F;
  border-color: #1B254B;
  color: #1B254B;
}

/* 顶栏厚度/全局参数 */
.pfd-globals {
  color: #1B254B;
}

/* 状态栏 */
.pfd-statusbar {
  border-top: 2px solid #1B254B;
  background: #F4F0E7;
  color: #676D89;
}

.pfd-status-text {
  color: #1B254B;
  font-weight: 600;
}

.pfd-status-item {
  color: #676D89;
}

/* 提示条 / 弹窗 */
.pfd-toast {
  border: 1.5px solid #1B254B;
  border-radius: 999px;
  background: #FDFBF7;
  color: #1B254B;
  box-shadow: 0 4px 0 rgb(27 37 75 / 12%);
}

.pfd-calibration-backdrop {
  background: rgb(27 37 75 / 28%);
}

.pfd-calibration-dialog {
  border: 2px solid #1B254B;
  border-radius: 14px;
  background: #FDFBF7;
  color: #1B254B;
  box-shadow: 0 6px 0 rgb(27 37 75 / 12%);
}

.pfd-calibration-title {
  font-weight: 800;
}

.pfd-calibration-dialog > .pfd-calibration-title {
  margin-bottom: 10px;
}

.pfd-calibration-dialog .pfd-note {
  line-height: 1.65;
}

.pfd-calibration-dialog .pfd-note + .pfd-note {
  margin-top: 8px;
}

.pfd-calibration-dialog .pfd-confirm-actions {
  margin-top: 16px;
  gap: 8px;
}

.pfd-calibration-measure {
  border: 1px solid #CFC8BC;
  background: #F4F0E7;
  color: #34405F;
}

.pfd-calibration-error {
  color: #B63B58;
}

.pfd-project-name-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 14px 0 18px;
}

.pfd-project-name-input {
  box-sizing: border-box;
  width: 100%;
  height: 34px;
  font-size: 13px;
}

.pfd-draw-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px;
}


.pfd-draw-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.pfd-draw-actions .pfd-btn {
  width: 100%;
  min-height: 30px;
  justify-content: center;
}

.pfd-right-cluster {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  margin-left: auto;
}

.pfd-file-group {
  margin-left: 0;
}

.pfd-project-title {
  display: flex;
  flex: 0 1 300px;
  min-width: 120px;
  max-width: 300px;
  align-items: center;
  justify-content: flex-end;
  margin-left: 0;
  margin-right: 12px;
}

.pfd-project-title-btn,
.pfd-project-title-input {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: #1B254B;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  text-align: right;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.pfd-project-title-btn:hover {
  border-color: #1B254B;
  background: #FDFBF7;
}

.pfd-project-title-input {
  border-color: #1B254B;
  background: #FDFBF7;
  cursor: text;
}

.pfd-point-marquee {
  position: absolute;
  z-index: 6;
  display: none;
  border: 1.5px dashed #B86300;
  background: rgb(255 136 0 / 0.08);
  pointer-events: none;
}

/* 快照卡与关键帧 */
.pfd-snapshot-item {
  border: 1.5px solid #1B254B;
  border-radius: 10px;
  background: #FFFFFF;
  color: #1B254B;
}

.pfd-snapshot-item:hover {
  background: #FFF8D9;
}

.pfd-snapshot-item--active {
  background: #FFFFFF;
  border-color: #1B254B;
  box-shadow: inset 0 0 0 1px #1B254B;
}

.pfd-snapshot-index,
.pfd-snapshot-grip {
  color: #676D89;
}

.pfd-snapshot-btn {
  color: #1B254B;
}

.pfd-snapshot-btn:hover:not(:disabled) {
  background: #EDE8DD;
}

.pfd-snapshot-btn--danger {
  color: #B63B58;
}

.pfd-snapshot-update-hint--ready {
  color: #1B254B;
  font-weight: 600;
}

/* 滚动条 */
.pfd-app ::-webkit-scrollbar {
  width: 9px;
  height: 9px;
}

.pfd-app ::-webkit-scrollbar-track {
  background: #E7E5E1;
}

.pfd-app ::-webkit-scrollbar-thumb {
  border: 2px solid #E7E5E1;
  border-radius: 999px;
  background: #B8B1A5;
}

/* whyme refinements */
.pfd-section {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

.pfd-section-title {
  align-self: flex-start;
  width: fit-content;
}

.pfd-kv {
  color: #34405F;
  font-size: 12px;
  font-weight: 600;
}

.pfd-kv-value {
  color: #1B254B;
  font-size: 12px;
  font-weight: 500;
}

.pfd-props-title {
  color: #1B254B;
  font-weight: 800;
  font-size: 13px;
}

.pfd-axis-gizmo {
  background: rgba(253, 251, 247, 0.92) !important;
  border: 1.5px solid #1B254B !important;
  border-radius: 12px !important;
}

.pfd-panel-body::-webkit-scrollbar,
.pfd-sidebar ::-webkit-scrollbar {
  width: 8px;
}

.pfd-panel-body::-webkit-scrollbar-thumb,
.pfd-sidebar ::-webkit-scrollbar-thumb {
  border: 2px solid #F4F0E7;
  border-radius: 999px;
  background: #B8B1A5;
}


.pfd-panel-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
}

.pfd-panel-tab {
  flex: 0 0 auto;
  height: 25px;
  padding: 0 9px;
  border: 1.5px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: #676D89;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.pfd-panel-tab:hover {
  border-color: #1B254B;
  background: #FFF8D9;
  color: #1B254B;
}

.pfd-panel-tab--active {
  border-color: #1B254B;
  background: #FFD84F;
  color: #1B254B;
  font-weight: 800;
}


/* 底部快照 keyframe 时间轴 */
.pfd-timeline {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 0 9px;
  border-top: 2px solid #1B254B;
  background: #F4F0E7;
  color: #1B254B;
}

.pfd-timeline-controls {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
}

.pfd-timeline-title {
  margin-right: 2px;
  padding: 0 2px;
  color: #1B254B;
  font-size: 12px;
  font-weight: 800;
  background: linear-gradient(transparent 58%, #FFD84F 58%);
}

.pfd-timeline-controls .pfd-btn {
  height: 26px;
  font-size: 11px;
}

.pfd-tl-copy-free {
  white-space: nowrap;
}

.pfd-tl-prev,
.pfd-tl-next {
  padding: 0 7px;
}

.pfd-tl-prev .pfd-icon,
.pfd-tl-next .pfd-icon {
  display: block;
}

.pfd-timeline-duration {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #676D89;
  font-size: 11px;
  white-space: nowrap;
}

.pfd-timeline-duration .pfd-number {
  width: 58px;
  height: 26px;
  padding: 0 5px;
  font-size: 11px;
}

.pfd-timeline-hint {
  flex: 1 1 220px;
  min-width: 0;
  overflow: hidden;
  color: #676D89;
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-timeline-hint--ready {
  color: #1B254B;
  font-weight: 600;
}

.pfd-timeline-track {
  position: relative;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 42px;
  padding: 2px 6px;
  overflow-x: auto;
  overflow-y: hidden;
}

.pfd-timeline-track::before {
  content: "";
  position: absolute;
  top: 50%;
  left: 8px;
  right: 8px;
  height: 1.5px;
  background: #CFC8BC;
  pointer-events: none;
}

.pfd-keyframe {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  height: 36px;
  max-width: 180px;
  padding: 0 8px 0 21px;
  border: 1.5px solid #1B254B;
  border-radius: 10px;
  background: #FFFEFB;
  color: #1B254B;
  box-shadow: 0 2px 0 rgb(27 37 75 / 10%);
  cursor: pointer;
  user-select: none;
}

.pfd-keyframe:hover {
  background: #FFF8D9;
}

.pfd-keyframe--active {
  background: #FFD84F;
  box-shadow: 0 2px 0 rgb(27 37 75 / 22%);
}

.pfd-keyframe--drag-over {
  outline: 2px dashed #1B254B;
  outline-offset: 2px;
}

.pfd-keyframe--dragging {
  opacity: 0.45;
}

.pfd-keyframe--busy {
  cursor: default;
  opacity: 0.8;
}

.pfd-keyframe-dot {
  position: absolute;
  left: 9px;
  top: 50%;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #1B254B;
  transform: translateY(-50%);
}

.pfd-keyframe--active .pfd-keyframe-dot {
  background: #1B254B;
  box-shadow: 0 0 0 3px rgb(27 37 75 / 14%);
}

.pfd-keyframe-index {
  color: #676D89;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.pfd-keyframe-name {
  min-width: 0;
  overflow: hidden;
  font-size: 11px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-keyframe-delete {
  flex: 0 0 18px;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #676D89;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}

.pfd-keyframe-delete:hover:not(:disabled) {
  background: #FFE4EA;
  color: #B63B58;
}

.pfd-keyframe-delete:disabled {
  opacity: 0.3;
  cursor: default;
}

.pfd-timeline-empty {
  padding: 14px 8px;
  color: #676D89;
  font-size: 11px;
}

.pfd-timeline-status {
  color: #1B254B;
  font-size: 10.5px;
  font-weight: 600;
}

/* 顶栏文件菜单 */
.pfd-global-menu-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.pfd-global-menu {
  box-sizing: border-box;
  position: fixed;
  z-index: 80;
  width: 330px;
  max-height: 76vh;
  overflow-y: auto;
  padding: 10px;
  border: 1.5px solid #1B254B;
  border-radius: 11px;
  background: #FDFBF7;
  box-shadow: 0 5px 0 rgb(27 37 75 / 12%);
}

.pfd-global-menu .pfd-global-settings {
  width: 100%;
  padding: 0;
}

.pfd-global-menu .pfd-section:first-child {
  margin-top: 0;
}

.pfd-texture-angle-block {
  margin: 8px 0 10px;
}

.pfd-texture-angle-range {
  width: 100%;
  margin-top: 6px;
}

.pfd-file-menu-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.pfd-file-menu-trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.pfd-file-menu-caret {
  display: inline-flex;
  align-items: center;
  color: inherit;
  font-size: 10px;
  line-height: 1;
}

.pfd-file-menu {
  position: fixed;
  max-height: 70vh;
  overflow-y: auto;
  z-index: 80;
  width: 184px;
  padding: 5px;
  border: 1.5px solid #1B254B;
  border-radius: 11px;
  background: #FDFBF7;
  box-shadow: 0 5px 0 rgb(27 37 75 / 12%);
}

.pfd-file-menu button {
  display: block;
  width: 100%;
  height: 31px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #1B254B;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.pfd-file-menu button:hover {
  background: #FFF8D9;
}

/* 零件右键菜单（画布 / 左栏共用） */
.pfd-context-menu {
  position: fixed;
  z-index: 95;
  width: 192px;
  padding: 5px;
  border: 1.5px solid #1B254B;
  border-radius: 11px;
  background: #FDFBF7;
  box-shadow: 0 5px 0 rgb(27 37 75 / 12%);
}

.pfd-context-menu-title {
  padding: 3px 9px 4px;
  overflow: hidden;
  color: #676D89;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-context-menu-item {
  display: block;
  width: 100%;
  height: 31px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #1B254B;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.pfd-context-menu-item:hover {
  background: #FFF8D9;
}

.pfd-context-menu-item--danger {
  color: #C63B2F;
}

.pfd-context-menu-item--danger:hover {
  background: #FDE7E4;
}

.pfd-file-menu-label {
  padding: 3px 9px 2px;
  color: #676D89;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: .08em;
}
.pfd-file-menu-project {
  display: flex !important;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pfd-file-menu-project-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pfd-file-menu-project-meta {
  flex: 0 0 auto;
  color: #8A8FA3;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.pfd-file-menu-project--active {
  background: #FFF8D9;
  font-weight: 800;
}
.pfd-file-menu-danger {
  color: #B63B58 !important;
}

.pfd-file-menu-danger:hover {
  background: #FFE4EA !important;
}

.pfd-file-menu-sep {
  height: 1px;
  margin: 4px 3px;
  background: #CFC8BC;
}



.pfd-panel-collapse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 21px;
  width: 21px;
  height: 21px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: #676D89;
  font: inherit;
  font-size: 15px;
  line-height: 19px;
  cursor: pointer;
}

.pfd-panel-collapse:hover {
  border-color: #1B254B;
  background: #FFF8D9;
  color: #1B254B;
}

.pfd-canvas-edge {
  position: absolute;
  top: 50%;
  z-index: 4;
  padding: 10px 4px;
  border: 1.5px solid #1B254B;
  border-radius: 8px;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1px;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  cursor: pointer;
  transform: translateY(-50%);
  box-shadow: 0 2px 0 rgb(27 37 75 / 12%);
}

.pfd-canvas-edge:hover {
  background: #FFD84F;
}

.pfd-canvas-edge--left {
  left: 6px;
}

.pfd-canvas-edge--right {
  right: 6px;
}

.pfd-timeline--collapsed {
  padding: 5px 12px;
}

.pfd-timeline-controls--collapsed {
  flex-wrap: nowrap;
}

.pfd-timeline-controls--collapsed .pfd-timeline-hint {
  flex: 1 1 auto;
}

.pfd-panel-collapse--timeline {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  line-height: 20px;
}

/* 右上角轴向视图导航（点击 X/Y/Z 圆圈切视角） */
.pfd-axis-gizmo {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 6;
  width: 112px;
  height: 112px;
  pointer-events: auto;
  background: transparent !important;
  border: 0 !important;
  border-radius: 50% !important;
}

.pfd-view-nav::before {
  content: "";
  position: absolute;
  left: 16px;
  top: 16px;
  width: 120px;
  height: 120px;
  border: 1.5px solid #CFC8BC;
  border-radius: 50%;
  pointer-events: none;
}

.pfd-view-nav-btn {
  position: absolute;
  z-index: 1;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 50%;
  color: #1B254B;
  font: inherit;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 31px;
  text-align: center;
  cursor: pointer;
  transform: translate(-50%, -50%);
  box-shadow: 0 2px 0 rgb(27 37 75 / 14%);
}

.pfd-view-nav-btn:hover {
  filter: brightness(1.06);
  box-shadow: 0 2px 0 rgb(27 37 75 / 22%);
}

.pfd-view-nav-home {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 50%;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-size: 18px;
  line-height: 29px;
  text-align: center;
  cursor: pointer;
  transform: translate(-50%, -50%);
  box-shadow: 0 2px 0 rgb(27 37 75 / 14%);
}

.pfd-view-nav-home:hover {
  background: #FFD84F;
}

.pfd-subsection-label {
  margin-top: 3px;
  color: #676D89;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.04em;
}

.pfd-axis-gizmo circle:focus,
.pfd-axis-gizmo circle:focus-visible {
  outline: none;
}

/* ---------- viewfinder overlay (UI guide only) ---------- */
.pfd-viewfinder {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
}
.pfd-viewfinder-frame {
  position: absolute;
  box-sizing: border-box;
  pointer-events: none;
  cursor: default;
  border: 1px solid rgb(27 37 75 / 82%);
  box-shadow:
    inset 0 0 0 1px rgb(253 251 247 / 38%),
    0 0 0 1px rgb(255 216 79 / 18%);
}
.pfd-viewfinder-frame::before,
.pfd-viewfinder-frame::after {
  position: absolute;
  width: 12px;
  height: 12px;
  content: "";
  pointer-events: none;
}
.pfd-viewfinder-frame::before {
  top: -1px;
  left: -1px;
  border-top: 2px solid #1B254B;
  border-left: 2px solid #1B254B;
}
.pfd-viewfinder-frame::after {
  right: -1px;
  bottom: -1px;
  border-right: 2px solid #1B254B;
  border-bottom: 2px solid #1B254B;
}
.pfd-viewfinder--editing .pfd-viewfinder-frame {
  pointer-events: auto;
  cursor: grab;
}

.pfd-viewfinder--editing .pfd-viewfinder-frame:active {
  cursor: grabbing;
}

.pfd-viewfinder-handle {
  position: absolute;
  z-index: 2;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border: 1.5px solid #1B254B;
  border-radius: 2px;
  background: #FFD84F;
  pointer-events: auto;
}

.pfd-viewfinder-handle--nw { top: -6px; left: -6px; cursor: nwse-resize; }
.pfd-viewfinder-handle--ne { top: -6px; right: -6px; cursor: nesw-resize; }
.pfd-viewfinder-handle--sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
.pfd-viewfinder-handle--se { bottom: -6px; right: -6px; cursor: nwse-resize; }

.pfd-viewfinder-settings {
  position: absolute;
  top: 50px;
  left: 10px;
  z-index: 4;
  width: 260px;
  padding: 8px 10px 9px;
  border: 1.5px solid #1B254B;
  border-radius: 6px;
  background: #FDFBF7;
  box-shadow: 0 2px 0 rgb(27 37 75 / 16%);
  color: #1B254B;
  font-size: 11px;
  pointer-events: auto;
}
.pfd-viewfinder-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.pfd-viewfinder-settings-title {
  font-size: 11px;
  font-weight: 800;
}
.pfd-viewfinder-visible-switch {
  flex: 0 0 auto;
}
.pfd-viewfinder-settings--disabled .pfd-viewfinder-settings-row,
.pfd-viewfinder-settings--disabled .pfd-viewfinder-hint {
  opacity: 0.45;
  pointer-events: none;
}
.pfd-viewfinder-settings--disabled .pfd-viewfinder-ratio {
  cursor: not-allowed;
}
.pfd-viewfinder-settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
}
.pfd-viewfinder-ratios {
  display: inline-flex;
  gap: 4px;
}
.pfd-viewfinder-ratio {
  padding: 2px 5px;
  border: 1px solid rgb(27 37 75 / 35%);
  border-radius: 4px;
  background: transparent;
  color: #676D89;
  font: inherit;
  font-size: 10px;
  line-height: 1.2;
  cursor: pointer;
}
.pfd-viewfinder-ratio:hover {
  background: #FFF8D9;
}
.pfd-viewfinder-ratio--active {
  border-color: #1B254B;
  background: #FFD84F;
  color: #1B254B;
  font-weight: 800;
}
.pfd-viewfinder-scale {
  margin-top: 3px;
}
.pfd-viewfinder-settings-row > span:first-child {
  white-space: nowrap;
}
.pfd-viewfinder-scale input {
  flex: 1 1 96px;
  width: 96px;
  min-width: 0;
}
.pfd-viewfinder-scale-value {
  min-width: 32px;
  color: #676D89;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.pfd-viewfinder-hint {
  margin-top: 6px;
  color: #676D89;
  font-size: 9px;
  line-height: 1.45;
}

.pfd-timeline-camera {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #676D89;
  font-size: 10px;
  white-space: nowrap;
  cursor: pointer;
}
.pfd-timeline-camera input {
  width: 13px;
  height: 13px;
  margin: 0;
  accent-color: #1B254B;
  cursor: pointer;
}
.pfd-timeline-camera input:disabled {
  cursor: default;
}

/* ---------- whyme timeline (Godot-inspired, paper palette) ---------- */
.pfd-timeline--expanded {
  flex: 0 0 258px;
  height: 258px;
  gap: 4px;
  padding: 5px 0 6px;
}
.pfd-timeline--expanded .pfd-timeline-controls {
  flex-wrap: nowrap;
  gap: 6px;
  min-height: 30px;
}
.pfd-timeline--expanded .pfd-timeline-controls .pfd-btn {
  height: 24px;
  padding: 0 7px;
  font-size: 10.5px;
}
.pfd-timeline--expanded .pfd-tl-record {
  background: #FFD84F;
  border-color: #1B254B;
  font-weight: 800;
}
.pfd-timeline--expanded .pfd-tl-record:hover {
  background: #FFE47A;
}
.pfd-tl-clock {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  min-width: 102px;
  padding: 2px 6px;
  border: 1px solid rgb(27 37 75 / 25%);
  border-radius: 4px;
  background: #FDFBF7;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pfd-tl-clock strong { font-size: 11px; }
.pfd-tl-clock span { color: #676D89; font-size: 9.5px; }
.pfd-tl-zoom {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #676D89;
  font-size: 9.5px;
  white-space: nowrap;
}
.pfd-tl-zoom .pfd-tl-zoom-range {
  width: 70px;
  height: 16px;
}
.pfd-tl-zoom-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  min-width: 20px;
  padding: 0;
  border: 1px solid rgb(27 37 75 / 34%);
  border-radius: 50%;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
}
.pfd-tl-zoom-btn:hover { background: #FFF8D9; }
.pfd-tl-fit {
  min-width: 34px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid rgb(27 37 75 / 34%);
  border-radius: 999px;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-size: 10px;
  line-height: 1;
  cursor: pointer;
}
.pfd-tl-fit:hover { background: #FFF8D9; }
.pfd-tl-zoom-value {
  min-width: 31px;
  color: #1B254B;
  font-size: 9.5px;
  font-weight: 700;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.pfd-timeline-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  align-items: flex-start;
  border: 1px solid #1B254B;
  border-right: 0;
  border-left: 0;
  border-radius: 0;
  overflow-x: hidden;
  overflow-y: auto;
  background: #FAF7EF;
}
.pfd-tl-tracks {
  width: 238px;
  flex: 0 0 238px;
  height: auto;
  min-height: 100%;
  border-right: 1px solid rgb(27 37 75 / 38%);
  background: #F7F2E8;
}
.pfd-tl-tracks-head {
  position: sticky;
  top: 0;
  z-index: 12;
  height: 20px;
  display: flex;
  align-items: center;
  padding: 0 8px;
  border-bottom: 1px solid rgb(27 37 75 / 22%);
  background: #F7F2E8;
  color: #676D89;
  font-size: 8.5px;
  letter-spacing: .06em;
}
.pfd-tl-group-row {
  height: 23px;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 7px 0 8px;
  border-bottom: 1px solid rgb(27 37 75 / 16%);
  background: rgb(27 37 75 / 6%);
  font-size: 10.5px;
  font-weight: 800;
}
.pfd-tl-group-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 14px;
  width: 14px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #676D89;
  cursor: pointer;
}
.pfd-tl-group-toggle:hover {
  background: #FFF8D9;
  color: #1B254B;
}
.pfd-tl-group-toggle:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 0;
}
.pfd-tl-group-name {
  padding: 0;
  border: 0;
  background: transparent;
  color: #1B254B;
  font: inherit;
  font-weight: inherit;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pfd-tl-group-name:hover { text-decoration: underline; }
.pfd-tl-group-eye {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 16px;
  width: 16px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #676D89;
  cursor: pointer;
}
.pfd-tl-group-eye:hover {
  background: #FFF8D9;
  color: #1B254B;
}
.pfd-tl-group-eye--off {
  color: #B63B58;
  opacity: 0.72;
}
.pfd-tl-group-eye:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 0;
}
.pfd-tl-group-badge {
  margin-left: auto;
  color: #676D89;
  font-size: 8.5px;
  font-weight: 600;
  white-space: nowrap;
}
.pfd-tl-channel-row {
  height: 23px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 7px 0 25px;
  border-bottom: 1px solid rgb(27 37 75 / 14%);
  font-size: 10px;
  color: #1B254B;
  white-space: nowrap;
}
.pfd-tl-channel-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 13px;
  color: #34405F;
  text-align: center;
  font-size: 10px;
}
.pfd-tl-channel-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.pfd-tl-keybtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: #1B254B;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.pfd-tl-keybtn:hover { color: #B45309; }
.pfd-tl-keybtn--filled {
  background: transparent;
  color: #1B254B;
  font-size: 13px;
}
.pfd-tl-camera-group { background: rgb(255 216 79 / 17%); }
.pfd-tl-camera-channel { background: rgb(255 216 79 / 7%); }
.pfd-tl-camera-channel .pfd-tl-keybtn { color: #1B254B; }
.pfd-tl-empty { padding: 10px 8px; color: #676D89; font-size: 10px; }
.pfd-tl-empty-lane { padding: 10px 8px; color: #676D89; font-size: 10px; }
.pfd-tl-lanes {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 100%;
  position: relative;
  overflow: visible;
}
.pfd-tl-scroll {
  width: 100%;
  min-height: 100%;
  overflow-x: auto;
  overflow-y: clip;
  scrollbar-width: thin;
  scrollbar-color: rgb(27 37 75 / 24%) transparent;
}
.pfd-tl-scroll::-webkit-scrollbar { height: 7px; }
.pfd-tl-scroll::-webkit-scrollbar-thumb { background: rgb(27 37 75 / 24%); border-radius: 5px; }
.pfd-tl-content {
  position: relative;
  min-height: 100%;
  user-select: none;
  cursor: crosshair;
}
.pfd-tl-ruler {
  position: sticky;
  top: 0;
  z-index: 11;
  height: 20px;
  border-bottom: 1px solid rgb(27 37 75 / 34%);
  background: #FBF8F0;
  overflow: hidden;
}
.pfd-tl-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  color: #676D89;
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
}
.pfd-tl-tick i {
  position: absolute;
  top: 0;
  width: 1px;
  height: 5px;
  background: rgb(27 37 75 / 40%);
}
.pfd-tl-tick b {
  position: absolute;
  top: 7px;
  left: 2px;
  font-weight: 500;
  white-space: nowrap;
}
.pfd-tl-rows { position: relative; }
.pfd-tl-lane-row {
  position: relative;
  height: 23px;
  border-bottom: 1px solid rgb(27 37 75 / 14%);
}
.pfd-tl-lane-row.pfd-tl-group-lane { background: rgb(27 37 75 / 4%); }
.pfd-tl-lane-row.pfd-tl-camera-lane { background: rgb(255 216 79 / 7%); }
.pfd-tl-key {
  position: absolute;
  top: 50%;
  z-index: 3;
  width: 9px;
  height: 9px;
  margin: 0;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 1px;
  background: #FDFBF7;
  transform: translate(-50%, -50%) rotate(45deg);
  cursor: grab;
  box-shadow: 0 0 0 1px rgb(253 251 247 / 55%);
}
.pfd-tl-key:hover { background: #FFF8D9; }
.pfd-tl-key--readonly {
  pointer-events: none;
  cursor: default;
  opacity: .55;
  box-shadow: none;
}
.pfd-tl-key--selected {
  background: #FCE9E7;
  border-color: #D9534F;
  box-shadow: 0 0 0 2px rgb(217 83 79 / 24%);
}
.pfd-tl-key--dragging {
  cursor: grabbing;
  background: #FFD84F;
  z-index: 8;
}
.pfd-tl-playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 6;
  width: 2px;
  margin-left: -1px;
  background: #FFD84F;
  box-shadow: 0 0 0 1px rgb(27 37 75 / 18%);
  pointer-events: none;
}
.pfd-tl-playhead::before {
  content: "";
  position: absolute;
  top: 0;
  left: -5px;
  width: 10px;
  height: 8px;
  background: #1B254B;
  clip-path: polygon(0 0, 100% 0, 50% 100%);
}
.pfd-tl-readout {
  position: absolute;
  top: 1px;
  z-index: 7;
  transform: translateX(4px);
  padding: 1px 4px;
  border: 1px solid rgb(27 37 75 / 35%);
  border-radius: 3px;
  background: #FDFBF7;
  color: #1B254B;
  font-size: 8.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.pfd-timeline-footer {
  display: flex;
  padding: 0 12px;
  align-items: center;
  gap: 6px;
  min-height: 15px;
  color: #676D89;
  font-size: 8.5px;
  white-space: nowrap;
  overflow: hidden;
}
.pfd-timeline-footer-sep { color: #B5AE9F; }

/* 动画模式：仅保留动画相关操作，隐藏结构/显示编辑入口 */
.pfd-app--animation .pfd-eye-btn,
.pfd-app--animation .pfd-badge--isolate,
.pfd-app--animation .pfd-tree-parent:not(.pfd-tree-follow) {
  display: none !important;
}

.pfd-tree-follow {
  color: #00897B;
}
.pfd-app--animation .pfd-parts-panel .pfd-section-title {
  /* 保留概要/折叠/3D 变换标题样式 */
}

.pfd-timeline-resize {
  flex: 0 0 6px;
  height: 6px;
  margin: -3px 0 2px;
  border-top: 1px solid transparent;
  border-bottom: 1px solid rgba(27,37,75,.12);
  cursor: ns-resize;
  background: linear-gradient(transparent, rgba(27,37,75,.04));
}
.pfd-timeline-resize:hover {
  border-top-color: #FFD84F;
  background: rgba(255,216,79,.18);
}

.pfd-timeline--expanded .pfd-timeline-controls {
  display: flex;
  align-items: center;
  padding: 0 12px;
}
.pfd-timeline--expanded .pfd-timeline-title { order: 0; }
.pfd-timeline--expanded .pfd-tl-record { order: 1; }
.pfd-timeline--expanded .pfd-tl-copy-free { order: 2; }
.pfd-timeline--expanded .pfd-tl-prev { order: 3; }
.pfd-timeline--expanded .pfd-tl-next { order: 4; }
.pfd-timeline--expanded .pfd-tl-zoom { order: 5; }
.pfd-timeline--expanded .pfd-timeline-duration { order: 11; }
.pfd-timeline--expanded .pfd-tl-spacer { order: 10; flex: 1 1 auto; min-width: 12px; }
.pfd-timeline--expanded .pfd-tl-loop { order: 13; }
.pfd-timeline--expanded .pfd-tl-play { order: 14; }
.pfd-timeline--expanded .pfd-tl-clock { order: 12; }
.pfd-timeline--expanded .pfd-panel-collapse--timeline { order: 20; }

/* 关键帧选中的装配块提示（播放时由 React 移除 class） */
.pfd-tl-group-row--keyframe-selected {
  background: #FFF3B8 !important;
  box-shadow: inset 3px 0 0 #FFD84F;
}
.pfd-tl-group-row--keyframe-selected .pfd-tl-group-badge {
  color: #1B254B;
}
.pfd-tl-channel-row--keyframe-selected {
  background: #FFFBEB;
}
.pfd-tree-item--keyframe-root {
  box-shadow: inset 3px 0 0 #FFD84F;
}
.pfd-tree-item--keyframe-root .pfd-tree-name {
  font-weight: 700;
}



.pfd-tl-tracks {
  display: flex;
  flex-direction: column;
}
.pfd-tl-tracks-head { order: -2; }
.pfd-tl-camera-group,
.pfd-tl-camera-channel { order: -1; }
.pfd-tl-rows { display: flex; flex-direction: column; }
.pfd-tl-camera-lane { order: -1; }
.pfd-tl-group-row--active,
.pfd-tl-channel-row--active {
  box-shadow: inset 3px 0 0 #FF7A1A;
}
.pfd-tl-group-row--active {
  color: #FDFBF7;
  background: #1B254B;
}
.pfd-tl-group-row--active .pfd-tl-group-name,
.pfd-tl-group-row--active .pfd-tl-group-badge {
  color: #FDFBF7;
  font-weight: 800;
}
.pfd-tl-group-row--active .pfd-tl-group-toggle {
  color: #FDFBF7;
}
.pfd-tl-group-row--active .pfd-tl-group-toggle:hover {
  background: rgb(253 251 247 / 14%);
  color: #FDFBF7;
}
.pfd-tl-group-row,
.pfd-tl-channel-row {
  cursor: pointer;
}

.pfd-tl-snap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #676D89;
  font-size: 9px;
  white-space: nowrap;
  cursor: pointer;
  order: 6;
}
.pfd-tl-snap input {
  width: 12px;
  height: 12px;
  margin: 0;
  accent-color: #1B254B;
  cursor: pointer;
}

.pfd-tl-tick--minor {
  top: 11px;
  bottom: auto;
  height: 4px;
  background: rgb(27 37 75 / 22%);
}
.pfd-tl-tick--minor::after {
  content: "";
  position: absolute;
  top: 0;
  width: 1px;
  height: 4px;
  background: rgb(27 37 75 / 24%);
}
.pfd-tl-zoom-value {
  min-width: 58px;
  font-size: 8.5px;
}

/* 时间轴覆盖在中间 3D 工作区上，不参与画布尺寸计算 */
.pfd-workspace {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}
.pfd-stage-scroll {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.pfd-stage-scroll > .pfd-canvas {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}
.pfd-stage-scroll--fixed {
  overflow: auto;
  align-items: flex-start;
  justify-content: flex-start;
}
.pfd-stage-scroll--fixed > .pfd-canvas {
  flex: 0 0 auto;
  margin: auto;
}
.pfd-timeline-overlay {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  pointer-events: none;
}
.pfd-timeline-overlay > .pfd-timeline {
  max-height: 100%;
  pointer-events: auto;
}

.pfd-history-group .pfd-tool-btn:disabled {
  cursor: not-allowed;
  opacity: 0.42;
}
.pfd-reset-pose {
  flex: 0 0 auto;
  white-space: nowrap;
}

.pfd-tl-loop {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #676D89;
  font-size: 9px;
  white-space: nowrap;
  cursor: pointer;
}
.pfd-tl-loop input {
  width: 12px;
  height: 12px;
  margin: 0;
  accent-color: #1B254B;
  cursor: pointer;
}

.pfd-file-group {
  margin-left: auto;
}
.pfd-operation-thickness {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 0 7px;
  margin-bottom: 2px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-primary);
  font-size: 11px;
}

.pfd-operation-thickness-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.pfd-operation-thickness-head .pfd-field-label {
  color: var(--dsw-alias-label-secondary);
}

.pfd-operation-thickness-head .pfd-value {
  white-space: nowrap;
}

.pfd-operation-thickness-controls {
  display: flex;
  align-items: center;
  gap: 6px;
}

.pfd-operation-thickness-controls .pfd-range {
  flex: 1 1 auto;
  min-width: 48px;
}

.pfd-actions--separate {
  margin-top: 5px;
  padding-top: 6px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}

/* 删除这类危险动作单独靠右，和常用动作拉开距离 */
.pfd-actions--end {
  justify-content: flex-end;
}

/* 零件区块内「属性 → 操作」的分隔线 */
.pfd-stack-divider {
  height: 1px;
  margin: 4px 0 2px;
  background: var(--dsw-alias-border-l1);
}

/* 「零件数据」调试行默认折叠 */
.pfd-detail {
  margin-top: 2px;
}

.pfd-detail-summary {
  cursor: pointer;
  color: #676D89;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.04em;
  list-style-position: inside;
}

.pfd-detail-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 4px;
}
.pfd-mode-tools {
  flex: 1 1 auto;
  min-width: 0;
}
.pfd-free-angle-hud--snapped {
  border-color: #FF8800;
  color: #B86300;
}
.pfd-migration-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(27 37 75 / 28%);
}

.pfd-migration-dialog {
  box-sizing: border-box;
  width: min(680px, calc(100vw - 48px));
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 18px;
  border: 2px solid #1B254B;
  border-radius: 14px;
  background: #FDFBF7;
  color: #1B254B;
  box-shadow: 0 5px 0 rgb(27 37 75 / 16%);
  font: 13px/1.55 system-ui, -apple-system, sans-serif;
}

.pfd-migration-title {
  margin-bottom: 6px;
  font-size: 16px;
  font-weight: 700;
}









.pfd-migration-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.pfd-tree-item--root {
  background: #EEF3FA;
  border-color: #1B254B;
  font-weight: 700;
}

.pfd-tree-item--root:hover {
  background: #FFF8D9;
}

.pfd-tree-item--root.pfd-tree-item--active,
.pfd-tree-item--root.pfd-tree-item--active:hover {
  background: #FFD84F;
}

.pfd-badge--group {
  background: #1B254B;
  color: #FFFDF8;
}

.pfd-snapshot-main {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.pfd-invert-confirm {
  width: min(440px, calc(100vw - 48px));
}

.pfd-tl-range {
  position: absolute;
  top: 20px;
  bottom: 0;
  z-index: 2;
  border: 1.5px solid #1B254B;
  background: rgb(255 216 79 / 14%);
  pointer-events: none;
}

.pfd-tl-key--range-selected {
  background: #FCE9E7;
  border-color: #D9534F;
  box-shadow: 0 0 0 2px rgb(217 83 79 / 24%);
}

.pfd-tl-key--group-dragging {
  cursor: grabbing;
  z-index: 8;
  opacity: .78;
}

.pfd-face-badge {
  position: absolute;
  top: 10px;
  right: 12px;
  z-index: 9;
  width: 58px;
  height: 58px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2px solid #1B254B;
  border-radius: 50%;
  background: #FFFDF8;
  color: #1B254B;
  font-family: inherit;
  font-size: 32px;
  font-weight: 800;
  line-height: 1;
  box-shadow: 0 2px 0 rgb(27 37 75 / 12%);
  cursor: pointer;
  overflow: hidden;
}

.pfd-face-badge::before {
  content: '';
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  background: #FFDD00;
  z-index: 0;
}

.pfd-face-badge--b::before {
  background: #7D9AC9;
}

.pfd-face-badge:hover::before {
  filter: brightness(0.96);
}

.pfd-face-badge-label {
  position: relative;
  z-index: 1;
}

.pfd-face-badge:focus-visible {
  outline: 2px solid #1B254B;
  outline-offset: 2px;
}


.pfd-hinge-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  padding: 0;
}



.pfd-hinge-list--panel {
  width: 100%;
}

.pfd-hinge-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 24px;
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 11px;
  text-align: left;
  cursor: pointer;
}

.pfd-hinge-row:hover {
  background: var(--dsw-alias-bg-overlay);
}

.pfd-hinge-row--active {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-overlay);
}

.pfd-hinge-row--hidden {
  opacity: .5;
}

.pfd-hinge-id {
  flex: 0 0 auto;
  max-width: 46px;
  overflow: hidden;
  color: var(--dsw-alias-label-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-hinge-pair {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-empty-panel--small {
  padding: 10px 6px;
  font-size: 11px;
}

/* 快照范围底色必须压过纸感主题的通用背景；激活时仍保留范围色。 */
.pfd-snapshot-item--node {
  background: #EAF5EC;
}

.pfd-snapshot-item--root {
  background: #FFF6D6;
}

.pfd-snapshot-item--node:hover {
  background: #DDF0E0;
}

.pfd-snapshot-item--root:hover {
  background: #FFEFC2;
}

.pfd-snapshot-item--node.pfd-snapshot-item--active {
  background: #EAF5EC;
  border-color: #1B254B;
}

.pfd-snapshot-item--root.pfd-snapshot-item--active {
  background: #FFF6D6;
  border-color: #1B254B;
}

.pfd-about-dialog {
  width: min(460px, calc(100vw - 48px));
}

.pfd-about-version {
  margin: -2px 0 10px;
  color: #676D89;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
}

.pfd-about-description {
  margin: 0 0 14px;
  color: #1B254B;
  font-size: 13px;
  line-height: 1.75;
}

.pfd-about-meta {
  display: flex;
  justify-content: space-between;
  padding-top: 10px;
  border-top: 1px solid #1B254B26;
  color: #676D89;
  font-size: 12px;
  font-weight: 700;
}








.pfd-panel-body--stack {
  padding: 0 8px 10px;
}

.pfd-stack-section {
  border-bottom: 1px solid #DCD5C8;
}

.pfd-stack-section:last-child {
  border-bottom: 0;
}

.pfd-stack-head-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.pfd-stack-head {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  height: 32px;
  padding: 0 4px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #1B254B;
  font: inherit;
  font-size: 11.5px;
  font-weight: 800;
  text-align: left;
  cursor: pointer;
}

.pfd-stack-head:hover {
  background: #FFF8D9;
}

.pfd-stack-head:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: -1px;
}

.pfd-stack-title {
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-stack-hint {
  flex: 0 1 auto;
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: #676D89;
  font-size: 10px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-stack-accessory {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-right: 4px;
}

.pfd-stack-accessory .pfd-btn {
  height: 22px;
  padding: 0 8px;
  font-size: 10px;
}


.pfd-stack-body {
  padding: 0 0 8px;
}

.pfd-stack-body > .pfd-props > .pfd-section:first-child,
.pfd-stack-body > .pfd-section:first-child {
  margin-top: 4px;
}









/* ---------- draw tool group / primary action ---------- */

.pfd-btn--primary,
.pfd-btn--primary:hover:not(:disabled) {
  background: #FFD84F;
  border-color: #1B254B;
  color: #1B254B;
  font-weight: 800;
}

.pfd-btn--primary:disabled {
  background: #EFEAE0;
  color: #8C8F9C;
  font-weight: 600;
}






.pfd-stack-body .pfd-draw-panel {
  padding: 2px 0 0;
}


.pfd-draw-actions--primary {
  grid-template-columns: 1fr;
}

.pfd-draw-snap {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #1B254B;
  font-size: 11px;
  font-weight: 600;
}

.pfd-draw-snap input {
  margin: 0;
  accent-color: #1B254B;
}


.pfd-draw-status {
  padding: 7px 9px;
  border-radius: 8px;
  background: #F4F0E7;
  color: #676D89;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.45;
}

.pfd-draw-status--ok {
  background: #FFF3B8;
  color: #1B254B;
  font-weight: 700;
}

/* ---------- resizable right inspector ---------- */

.pfd-sidebar--right {
  position: relative;
  flex: 0 0 var(--pfd-right-width, 264px);
  width: var(--pfd-right-width, 264px);
  min-width: 220px;
  max-width: 460px;
}





body.pfd-resizing {
  cursor: col-resize;
  user-select: none;
}

/* 零件卡片提升为区块后的正文容器：保留原卡片的内边距，不再套一层描边卡片 */
.pfd-stack-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 4px 8px;
}

.pfd-stack-block > .pfd-kv,
.pfd-stack-block > .pfd-actions,
.pfd-stack-block > .pfd-note {
  margin: 0;
}

/* 长滚动时区块标题吸顶，保留上下文 */
.pfd-stack-head-row {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 2px 0;
  background: #F4F0E7;
}

.pfd-sidebar--left .pfd-stack-section {
  border-bottom-color: #DCD5C8;
}

/* ---------- 2D vertical tool rail ---------- */

.pfd-tool-rail {
  position: absolute;
  top: 52px;
  left: 10px;
  z-index: 10; /* 高于草图 SVG/框选层，工具图标不被线条盖住 */
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pfd-tool-rail .pfd-rail-btn {
  width: 38px;
  height: 38px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  box-shadow: 0 2px 6px rgb(0 0 0 / 16%);
}

.pfd-rail-tooltip {
  position: fixed;
  z-index: 220;
  transform: translateY(-50%);
  max-width: min(280px, 70vw);
  padding: 5px 8px;
  border: 1px solid rgb(253 251 247 / 18%);
  border-radius: 7px;
  background: #1B254B;
  color: #FDFBF7;
  box-shadow: 0 4px 12px rgb(27 37 75 / 24%);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  white-space: normal;
  pointer-events: none;
}

.pfd-tool-rail-divider {
  height: 1.5px;
  margin: 1px 7px;
  background: #CFC8BC;
}

.pfd-rail-icon-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}


.pfd-point-marquee--remove {
  border-color: #D94A3D;
  background: rgb(217 74 61 / 0.08);
}








.pfd-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
}
.pfd-switch--disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.pfd-switch-hint {
  color: var(--pfd-muted);
  font-size: var(--pfd-hint-size);
  font-weight: 500;
  white-space: nowrap;
}
.pfd-timeline .pfd-switch {
  gap: 4px;
}
.pfd-timeline .pfd-switch-label {
  font-size: 9.5px;
  font-weight: 600;
}
.pfd-switch input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  margin: 0;
}
.pfd-switch-track {
  position: relative;
  flex: 0 0 auto;
  width: 34px;
  height: 18px;
  border: 1.5px solid #1B254B;
  border-radius: 999px;
  background: #CFC8BC;
  transition: background 0.15s ease;
}
.pfd-switch-thumb {
  position: absolute;
  top: 50%;
  left: 1.5px;
  width: 12px;
  height: 12px;
  border: 1px solid #1B254B;
  border-radius: 50%;
  background: #FFFDF8;
  transform: translateY(-50%);
  transition: transform 0.15s ease;
}
.pfd-switch input:checked + .pfd-switch-track {
  background: #FFD84F;
}
.pfd-switch input:checked + .pfd-switch-track .pfd-switch-thumb {
  transform: translate(16px, -50%);
}
.pfd-switch input:focus-visible + .pfd-switch-track {
  outline: 2px solid #FFD84F;
  outline-offset: 2px;
}
.pfd-switch-label {
  color: #1B254B;
  font-size: 11px;
  font-weight: 600;
}

/* ============================================================
   UI design system — right-panel content pattern
   Tokens are scoped to the app so they cannot leak into the host.
   ============================================================ */
.pfd-app {
  --pfd-ink: #1B254B;
  --pfd-muted: #676D89;
  --pfd-border: #CFC8BC;
  --pfd-divider: #E4DED2;
  --pfd-surface: #FFFDF8;
  --pfd-accent: #FFD84F;
  --pfd-danger: #C43D5A;
  --pfd-radius: 12px;
  --pfd-radius-pill: 999px;
  --pfd-row-h: 30px;
  --pfd-gap: 8px;
  --pfd-label-size: 11px;
  --pfd-hint-size: 10.5px;
}

/* Sections are flat groups; only object cards (parts/snapshots/assets) keep a surface. */
.pfd-stack-body {
  padding: 0 4px 8px;
}
.pfd-panel-body--stack {
  padding-top: 8px;
}
.pfd-section {
  margin: 8px 0 0;
  padding: 10px 0 0;
  border: 0;
  border-top: 1px solid var(--pfd-divider);
  border-radius: 0;
  background: transparent;
}
.pfd-stack-body .pfd-section:first-child,
.pfd-texture-panel > .pfd-section:first-child,
.pfd-props > .pfd-section:first-child {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}
.pfd-section-title {
  display: block;
  width: auto;
  margin: 0 0 8px;
  padding: 0;
  color: var(--pfd-ink);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0;
  text-transform: none;
  background: none;
}

/* Shared pill segmented control (draw modes, A/B face). */
.pfd-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1.5px solid var(--pfd-border);
  border-radius: var(--pfd-radius-pill);
  background: var(--pfd-surface);
}
.pfd-segment {
  height: 28px;
  min-width: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: var(--pfd-radius-pill);
  background: transparent;
  color: var(--pfd-muted);
  font: inherit;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.pfd-segment:hover {
  color: var(--pfd-ink);
}
.pfd-segment--active,
.pfd-segment--active:hover {
  background: var(--pfd-accent);
  color: var(--pfd-ink);
  font-weight: 800;
}
.pfd-segment:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.pfd-segment--face-a.pfd-segment--active {
  background: #FFDD00;
}
.pfd-segment--face-b.pfd-segment--active {
  background: #7D9AC9;
}
.pfd-segment:focus-visible {
  outline: 2px solid var(--pfd-accent);
  outline-offset: 1px;
}

/* One row grammar: label left, control right. */
.pfd-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--pfd-gap);
  min-height: var(--pfd-row-h);
  margin: 4px 0 8px;
}
.pfd-control-label {
  color: var(--pfd-muted);
  font-size: var(--pfd-label-size);
  font-weight: 500;
}
.pfd-control-hint {
  color: var(--pfd-muted);
  font-size: var(--pfd-hint-size);
  line-height: 1.45;
}

/* Section-to-section rule: dark solid line; group rules inside a section stay light. */
.pfd-stack-section,
.pfd-sidebar--left .pfd-stack-section {
  border-bottom: 1.5px solid var(--pfd-ink);
}
.pfd-stack-section:last-child {
  border-bottom: 0;
}

/* ---------- more projects modal ---------- */
.pfd-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 110;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgb(27 37 75 / 0.28);
}
.pfd-projects-modal {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(760px, 94vw);
  max-height: min(560px, 88vh);
  padding: 14px;
  border: 1.5px solid #1B254B;
  border-radius: 14px;
  background: #FDFBF7;
  box-shadow: 0 10px 0 rgb(27 37 75 / 0.14);
}
.pfd-projects-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.pfd-projects-title {
  color: #1B254B;
  font-size: 15px;
  font-weight: 800;
}
.pfd-projects-close {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 50%;
  background: #FFFDF8;
  color: #1B254B;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
}
.pfd-projects-close:hover { background: #FFD84F; }
.pfd-projects-search {
  height: 32px;
  padding: 0 10px;
  border: 1.5px solid #CFC8BC;
  border-radius: 8px;
  background: #FFFDF8;
  color: #1B254B;
  font: inherit;
  font-size: 12px;
}
.pfd-projects-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 160px;
  overflow-y: auto;
}
.pfd-project-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 44px;
  padding: 7px 10px;
  border: 1.5px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: #1B254B;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.pfd-project-row:hover { background: #FFF8D9; border-color: #FFD84F; }
.pfd-project-row--active { background: #FFF3B8; border-color: #1B254B; }
.pfd-project-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pfd-project-row-name { overflow: hidden; font-size: 12px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.pfd-project-row-meta { color: #676D89; font-size: 10px; }
.pfd-project-row-current { flex: 0 0 auto; color: #1B254B; font-size: 10px; font-weight: 800; }
.pfd-project-row-open { flex: 0 0 auto; color: #676D89; font-size: 10px; }
.pfd-file-menu { width: 224px; }
.pfd-file-menu-more { color: #1B254B !important; font-weight: 700 !important; }
.pfd-file-menu-project-meta { flex: 0 0 auto; padding-left: 8px; color: #676D89; font-size: 9px; }

/* ---------- panel edge handles ---------- */
.pfd-sidebar {
  position: relative;
}
.pfd-sidebar--left {
  flex: 0 0 var(--pfd-left-width, 264px);
  width: var(--pfd-left-width, 264px);
  min-width: var(--pfd-left-width, 264px);
}
.pfd-sidebar--right {
  flex: 0 0 var(--pfd-right-width, 264px);
  width: var(--pfd-right-width, 264px);
  min-width: var(--pfd-right-width, 264px);
}
.pfd-side-handle {
  position: absolute;
  top: 50%;
  z-index: 18;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 72px;
  margin-top: -36px;
  touch-action: none;
  cursor: col-resize;
}
.pfd-side-handle--left { right: -6px; }
.pfd-side-handle--right { left: -6px; }
.pfd-side-handle-grip {
  width: 4px;
  height: 38px;
  border-radius: 999px;
  background: #CFC8BC;
  box-shadow: 0 0 0 1px #FDFBF7;
  transition: background 0.12s ease, height 0.12s ease;
}
.pfd-side-handle:hover .pfd-side-handle-grip,
.pfd-side-handle:focus-visible .pfd-side-handle-grip {
  background: #FFD84F;
  height: 46px;
}
.pfd-side-handle:focus-visible {
  outline: 2px solid #FFD84F;
  outline-offset: 3px;
}
.pfd-canvas-edge--grip {
  width: 12px;
  height: 56px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
  writing-mode: horizontal-tb;
}
.pfd-canvas-edge--grip:hover { background: transparent; }
.pfd-canvas-edge-grip {
  display: block;
  width: 4px;
  height: 38px;
  border-radius: 999px;
  background: #CFC8BC;
  box-shadow: 0 0 0 1px #FDFBF7;
}
.pfd-canvas-edge--grip:hover .pfd-canvas-edge-grip { background: #FFD84F; height: 46px; }

/* ---------- settings modal ---------- */
.pfd-settings-modal {
  display: flex;
  flex-direction: column;
  width: min(720px, 94vw);
  max-height: min(620px, 88vh);
  border: 1.5px solid #1B254B;
  border-radius: 14px;
  background: #FDFBF7;
  box-shadow: 0 10px 0 rgb(27 37 75 / 0.14);
}
.pfd-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1.5px solid #DCD5C8;
}
.pfd-settings-title {
  color: #1B254B;
  font-size: 15px;
  font-weight: 800;
}
.pfd-settings-body {
  min-height: 0;
  padding: 4px 14px 14px;
  overflow-x: hidden;
  overflow-y: auto;
}

.pfd-settings-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 14px 14px;
  border-top: 1.5px solid #DCD5C8;
}

.pfd-reference-import-modal {
  width: min(620px, 94vw);
}

.pfd-reference-import-file {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  padding-bottom: 12px;
  border-bottom: 1px solid #DCD5C8;
}

.pfd-reference-import-file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.pfd-reference-import-file-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #1B254B;
  font-size: 12px;
  font-weight: 600;
}

.pfd-reference-import-file-name--empty {
  color: #676D89;
  font-weight: 500;
}

.pfd-reference-import-options {
  display: flex;
  flex-direction: column;
  margin-top: 2px;
}

.pfd-ref-option-row {
  display: grid;
  grid-template-columns: minmax(210px, 0.9fr) minmax(0, 1.1fr);
  align-items: center;
  gap: 4px 14px;
  padding: 10px 0;
  border-bottom: 1px solid #EEE8DD;
}

.pfd-ref-option-row:last-child {
  border-bottom: none;
}

.pfd-ref-option-control {
  display: flex;
  align-items: center;
  min-width: 0;
}

.pfd-ref-precision-control {
  flex-wrap: wrap;
  gap: 8px;
  font-size: 11px;
  color: #676D89;
}

.pfd-ref-precision-control input {
  flex: 0 0 70px;
  width: 70px;
}

.pfd-ref-precision-control input:disabled {
  opacity: 0.45;
}

.pfd-ref-option-hint {
  min-width: 0;
  color: #676D89;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.pfd-reference-import-note {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #DCD5C8;
  color: #676D89;
  font-size: 10px;
  line-height: 1.5;
}

@media (max-width: 520px) {
  .pfd-ref-option-row {
    grid-template-columns: 1fr;
    gap: 4px;
    padding: 9px 0;
  }

  .pfd-ref-option-hint {
    padding-left: 40px;
  }
}

/* ---------- storage mode badge / static single project ---------- */
.pfd-version-mode {
  display: inline-flex;
  align-items: center;
  margin-left: 6px;
  padding: 0 6px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-family: inherit;
  font-size: 9px;
  font-weight: 800;
  line-height: 15px;
  letter-spacing: 0;
  vertical-align: middle;
  white-space: nowrap;
}
.pfd-version-mode--backend {
  border-color: #4F8BD6;
  background: #E8F0FF;
  color: #174A86;
}
.pfd-version-mode--static {
  border-color: #C58A2A;
  background: #FFF3B8;
  color: #7A5200;
}
.pfd-file-menu-current {
  margin: 2px 6px 4px;
  padding: 6px 8px;
  border-left: 3px solid #C58A2A;
  border-radius: 4px;
  background: #FFF8D9;
  color: #1B254B;
  font-size: 12px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pfd-storage-notice {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 8px 10px;
  padding: 8px 10px;
  border: 1px solid #C58A2A;
  border-left: 4px solid #C58A2A;
  border-radius: 6px;
  background: #FFF8D9;
  color: #3B2A00;
  font-size: 12px;
  line-height: 1.45;
}

.pfd-storage-notice-copy {
  display: flex;
  flex: 1 1 420px;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 6px;
  min-width: 220px;
}

.pfd-storage-notice-title {
  flex: 0 0 auto;
  font-weight: 800;
}

.pfd-storage-notice-actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}

.pfd-storage-notice-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid #C58A2A;
  border-radius: 4px;
  background: #FFFFFF;
  color: #5A3A00;
  font-size: 11px;
  font-weight: 700;
  line-height: 24px;
  cursor: pointer;
}

.pfd-storage-notice-btn--primary {
  border-color: #A66A10;
  background: #C58A2A;
  color: #FFFFFF;
}

.pfd-storage-notice-btn--primary:hover:not(:disabled) {
  background: #A66A10;
}

.pfd-storage-notice-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.pfd-status-storage-button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}

@media (max-width: 640px) {
  .pfd-storage-notice {
    margin: 6px;
    padding: 8px;
    align-items: flex-start;
    gap: 6px;
  }

  .pfd-storage-notice-copy {
    flex: 1 1 100%;
    min-width: 0;
  }

  .pfd-storage-notice-actions {
    flex: 1 1 100%;
    margin-left: 0;
  }

  .pfd-storage-notice-btn {
    flex: 1 1 0;
  }
}


/* ---------- 步骤动画编辑面板 ---------- */
.pfd-anim-submodes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: 4px;
}

.pfd-anim-submodes .pfd-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 11px;
}

.pfd-step-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  padding: 0 12px;
}

.pfd-step-controls .pfd-btn {
  height: 26px;
  font-size: 11px;
}

.pfd-step-controls .pfd-tl-spacer {
  flex: 1 1 auto;
  min-width: 12px;
}

.pfd-step-controls .pfd-tl-zoom {
  flex: 0 0 auto;
}

.pfd-step-number {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #4E566D;
  font-size: 11px;
  white-space: nowrap;
}

.pfd-step-number .pfd-number {
  width: 52px;
  height: 24px;
  padding: 0 4px;
  font-size: 11px;
}

.pfd-step-scrub-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
}

.pfd-step-scrub {
  flex: 1 1 auto;
  min-width: 80px;
  width: auto;
}

.pfd-step-camera-count {
  flex: 0 0 auto;
  color: #7A8199;
  font-size: 11px;
}

.pfd-step-body {
  display: grid;
  grid-template-columns: minmax(190px, 0.8fr) minmax(300px, 1.5fr);
  gap: 10px;
  flex: 1 1 auto;
  min-height: 0;
  padding: 0 12px 4px;
  overflow: hidden;
}

.pfd-step-basket,
.pfd-step-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow: auto;
  padding-right: 4px;
}

.pfd-step-col-title {
  flex: 0 0 auto;
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 2px 4px;
  background: #F4F0E7;
  color: #7A8199;
  font-size: 11px;
  font-weight: 700;
}

.pfd-step-basket-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 2px 4px;
  border-radius: 6px;
}

.pfd-step-basket-row:hover {
  background: #ECE7DC;
}

.pfd-step-basket-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
}

.pfd-step-badge {
  flex: 0 0 auto;
  padding: 2px 5px;
  border: 1px solid #D7D1C4;
  border-radius: 999px;
  color: #7A8199;
  font-size: 10px;
}

.pfd-step-badge--in {
  border-color: #1B254B;
  color: #1B254B;
  background: #FFD84F;
}

.pfd-step-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 38px;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: 7px;
  cursor: pointer;
}

.pfd-step-row:hover {
  background: #ECE7DC;
}

.pfd-step-row--active {
  border-color: #1B254B;
  background: #FFF8D9;
}

.pfd-step-row-index {
  flex: 0 0 auto;
  width: 20px;
  color: #7A8199;
  font-size: 11px;
  text-align: right;
}

.pfd-step-row-main {
  flex: 1 1 auto;
  min-width: 0;
}

.pfd-step-row-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
}

.pfd-step-row-meta {
  color: #7A8199;
  font-size: 10px;
}

.pfd-step-row-actions {
  flex: 0 0 auto;
  gap: 3px;
}

.pfd-step-row-actions .pfd-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  font-size: 11px;
}

.pfd-step-empty {
  padding: 10px 4px;
  color: #7A8199;
  font-size: 11px;
  line-height: 1.5;
}


/* ---------- 步骤动画：左侧篮子 + 横向步骤轨道 ---------- */
.pfd-step-current {
  position: absolute;
  left: 48px;
  bottom: calc(var(--pfd-sidebar-cover, 0px) + 48px);
  z-index: 21;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 24px 18px;
  border: 0;
  border-radius: 16px;
  background: rgb(253 251 247 / 0.93);
  box-shadow: 0 2px 0 rgb(27 37 75 / 0.14);
  color: #1B254B;
  pointer-events: none;
  user-select: none;
}

.pfd-step-current--draggable {
  pointer-events: auto;
  cursor: grab;
  touch-action: none;
}
.pfd-step-current--draggable:active {
  cursor: grabbing;
}

.pfd-step-current-label {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.pfd-step-current-index {
  display: flex;
  align-items: baseline;
  gap: 1px;
  color: #1B254B;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  white-space: nowrap;
}

.pfd-step-current-major {
  font-size: 34px;
  font-weight: 500;
  line-height: 1;
}

.pfd-step-current-minor {
  font-size: 20px;
  font-weight: 500;
  line-height: 1;
}

.pfd-step-minimap {
  position: absolute;
  z-index: 9;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border: 1.5px solid #1B254B;
  border-radius: 12px;
  background: #FDFBF7;
  box-shadow: 0 3px 0 rgb(27 37 75 / 0.14);
  color: #1B254B;
}

.pfd-step-minimap-head {
  flex: 0 0 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 32px;
  padding: 0 6px 0 10px;
  border-bottom: 1px solid #CFC8BC;
  background: #F7F2E8;
  cursor: grab;
  user-select: none;
  touch-action: none;
}

.pfd-step-minimap-head:active {
  cursor: grabbing;
}

.pfd-step-minimap-title {
  min-width: 0;
  overflow: hidden;
  color: #1B254B;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.pfd-step-minimap-head-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 3px;
}

.pfd-step-minimap-btn {
  height: 22px;
  min-width: 22px;
  padding: 0 6px;
  border: 1px solid #1B254B;
  border-radius: 6px;
  background: #FFFDF8;
  color: #1B254B;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}

.pfd-step-minimap-btn:hover {
  background: #FFD84F;
}

.pfd-step-minimap-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  padding: 0;
}

.pfd-step-minimap-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  background: #FBF8F0;
  cursor: grab;
  touch-action: none;
}

.pfd-step-minimap-svg {
  display: block;
  width: 100%;
  height: 100%;
  user-select: none;
}

.pfd-step-minimap-bg {
  fill: #FBF8F0;
}

.pfd-step-minimap-group {
  cursor: pointer;
  outline: none;
}

.pfd-step-minimap-group--in-stage {
  opacity: 0.35;
}

.pfd-step-minimap-group:focus-visible .pfd-step-minimap-shape {
  stroke: #D8516B;
  stroke-width: 2.5;
}

.pfd-step-minimap-shape {
  pointer-events: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

.pfd-step-minimap-hit {
  cursor: pointer;
}

.pfd-step-minimap-labels {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.pfd-step-minimap-label {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 5px;
  border: 1px solid rgb(27 37 75 / 0.28);
  border-radius: 5px;
  background: rgb(253 251 247 / 0.9);
  box-shadow: 0 1px 0 rgb(27 37 75 / 0.08);
  color: #1B254B;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.4;
  white-space: nowrap;
}

.pfd-step-minimap-label em {
  color: #7A8199;
  font-size: 9px;
  font-style: normal;
  font-weight: 600;
}

.pfd-step-minimap-label--in-stage {
  opacity: 0.65;
}

.pfd-step-minimap-step-labels {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.pfd-step-minimap-step-number {
  position: absolute;
  transform: translate(-50%, -50%);
  color: #0F1733;
  font-size: 19px;
  font-weight: 900;
  line-height: 1;
  letter-spacing: -0.02em;
  white-space: nowrap;
  pointer-events: none;
  paint-order: stroke fill;
  -webkit-text-stroke: 3px #FFFDF8;
  text-shadow:
    -1px -1px 0 #FFFDF8,
    1px -1px 0 #FFFDF8,
    -1px 1px 0 #FFFDF8,
    1px 1px 0 #FFFDF8,
    0 0 3px #FFFDF8;
}

.pfd-step-minimap-resize {
  position: absolute;
  right: 0;
  bottom: 0;
  z-index: 2;
  width: 18px;
  height: 18px;
  cursor: nwse-resize;
  touch-action: none;
}

.pfd-step-minimap-resize::before {
  content: '';
  position: absolute;
  right: 4px;
  bottom: 4px;
  width: 8px;
  height: 8px;
  border-right: 1.5px solid #1B254B;
  border-bottom: 1.5px solid #1B254B;
  opacity: 0.5;
}

.pfd-step-minimap-body .pfd-step-empty {
  padding: 16px;
  color: #7A8199;
  font-size: 11px;
}

.pfd-step-basket-panel {
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
  min-height: 0;
  padding: 10px 10px 16px;
  overflow: auto;
}

.pfd-step-basket-title {
  flex: 0 0 auto;
  padding: 2px 2px 6px;
  color: #1B254B;
  font-size: 12px;
  font-weight: 800;
  background: linear-gradient(transparent 58%, #FFD84F 58%);
}

.pfd-step-tracks-wrap {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  padding: 0;
  gap: 0;
  border-top: 1px solid #1B254B;
  background: #FAF7EF;
}

.pfd-step-track-names {
  flex: 0 0 238px;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-right: 1px solid rgb(27 37 75 / 38%);
  background: #F7F2E8;
}

.pfd-step-track-names .pfd-tl-tracks-head {
  flex: 0 0 20px;
}

.pfd-step-camera-row {
  flex: 0 0 36px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid #D7D1C4;
  box-sizing: border-box;
}

.pfd-step-step-name-row {
  flex: 0 0 88px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 88px;
  padding: 0 8px;
  box-sizing: border-box;
}

.pfd-step-track-count {
  color: #7A8199;
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.pfd-step-camera-label {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #1B254B;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  white-space: nowrap;
}

.pfd-step-camera-keybtn {
  flex: 0 0 18px;
  margin-left: 0;
  width: 18px;
  height: 18px;
  pointer-events: auto;
}

.pfd-step-camera-keybtn:disabled {
  cursor: default;
  opacity: 0.4;
}

.pfd-step-track-fixed-label {
  display: inline-flex;
  align-items: center;
  color: #1B254B;
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1;
  white-space: nowrap;
}

.pfd-step-camera-key--selected {
  background: #FFF1C2;
  outline: 2px solid #B7791F;
  outline-offset: 2px;
}

.pfd-step-camera-key--dragging {
  cursor: grabbing;
  opacity: 0.8;
}

.pfd-step-track-tag {
  position: absolute;
  left: 8px;
  top: 2px;
  z-index: 1;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(244, 240, 231, 0.92);
  color: #7A8199;
  font-size: 10px;
  pointer-events: none;
}

.pfd-step-track-labels {
  flex: 0 0 74px;
  display: flex;
  flex-direction: column;
  min-height: 0;
  color: #7A8199;
  font-size: 11px;
}

.pfd-step-ruler-spacer {
  height: 22px;
}

.pfd-step-track-label {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  border-top: 1px solid #D7D1C4;
  padding-left: 2px;
}

.pfd-step-track-label:nth-child(2) { height: 36px; }
.pfd-step-track-label:nth-child(3) { height: 88px; }

.pfd-step-scroll {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding-bottom: 8px;
}

.pfd-step-content {
  position: relative;
  display: flex;
  flex-direction: column;
  min-height: 144px;
  height: 100%;
}

.pfd-step-ruler {
  position: relative;
  flex: 0 0 20px;
  height: 20px;
  border-bottom: 1px solid rgb(27 37 75 / 34%);
  background: #FBF8F0;
  cursor: ew-resize;
  user-select: none;
}

.pfd-step-tick {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  color: #676D89;
  font-size: 8.5px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.pfd-step-tick i {
  position: absolute;
  left: 0;
  top: 0;
  width: 1px;
  height: 5px;
  background: rgb(27 37 75 / 40%);
}

.pfd-step-tick b {
  position: absolute;
  left: 2px;
  top: 7px;
  font-weight: 500;
  white-space: nowrap;
}

.pfd-step-grid {
  position: absolute;
  top: 20px;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 0;
  pointer-events: none;
}

.pfd-step-grid-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: rgba(27, 37, 75, 0.10);
}

.pfd-step-camera-track {
  position: relative;
  z-index: 1;
  flex: 0 0 36px;
  height: 36px;
  border-bottom: 1px solid #D7D1C4;
  background: rgba(255, 255, 255, 0.35);
}

.pfd-step-camera-key {
  position: absolute;
  top: 12px;
  transform: translateX(-50%);
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #B7791F;
  font-size: 13px;
  line-height: 22px;
  cursor: pointer;
}

.pfd-step-camera-key:hover {
  background: #FFF1C2;
}

.pfd-step-track {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  height: auto;
  min-height: 88px;
  background: rgba(255, 255, 255, 0.35);
  touch-action: none;
}

.pfd-step-track-empty {
  position: absolute;
  left: 8px;
  top: 10px;
  color: #8A8F9C;
  font-size: 11px;
}

.pfd-step-track-empty--steps {
  left: 12px;
  top: 28px;
}

.pfd-step-camera-track .pfd-step-track-empty {
  left: 10px;
  top: 21px;
}

.pfd-step-card {
  position: absolute;
  top: 20px;
  height: 60px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  gap: 2px;
  box-sizing: border-box;
  padding: 6px 10px;
  border: 1.5px solid #1B254B;
  border-radius: 13px;
  background: #FDFBF7;
  color: #1B254B;
  cursor: grab;
  overflow: hidden;
  user-select: none;
  touch-action: none;
  box-shadow: 0 1px 0 rgba(27, 37, 75, 0.12);
}

.pfd-step-card:hover {
  background: #FFF8D9;
}

.pfd-step-card--active {
  background: #FFD84F;
  box-shadow: 0 2px 0 #1B254B;
}

.pfd-step-insert-zone {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 4;
  cursor: pointer;
  background: transparent;
}

.pfd-step-insert-zone::before {
  content: '';
  position: absolute;
  left: var(--pfd-insert-line-left, 50%);
  top: 18px;
  bottom: 0;
  width: 2px;
  transform: translateX(-50%);
  background: #B45309;
  opacity: 0;
  pointer-events: none;
}

.pfd-step-insert-zone:hover::before {
  opacity: 1;
}

.pfd-step-insert-zone--active::before {
  top: 0;
  opacity: 1;
}

.pfd-step-insert-plus {
  position: absolute;
  left: var(--pfd-insert-line-left, 50%);
  top: 0;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  background: transparent;
  line-height: 0;
  opacity: 0;
  pointer-events: none;
}

.pfd-step-insert-plus svg {
  display: block;
}

.pfd-step-insert-zone:hover .pfd-step-insert-plus {
  opacity: 1;
}

.pfd-step-insert-zone--active .pfd-step-insert-plus {
  opacity: 0;
}

.pfd-step-card-sub {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #7A8199;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.1;
}

.pfd-step-card--active .pfd-step-card-sub {
  color: #4E566D;
}

.pfd-step-card--delete {
  background: #FFE3E1;
  border-color: #D8516B;
  color: #7A1F2B;
  box-shadow: 0 0 0 3px rgba(216, 81, 107, 0.18);
  opacity: 0.9;
}

.pfd-step-card--delete .pfd-step-card-label,
.pfd-step-card--delete .pfd-step-card-meta,
.pfd-step-card--delete .pfd-step-card-index {
  color: #7A1F2B;
}

.pfd-step-card--stage {
  background: #5E9D70;
  color: #F2FFF5;
}

.pfd-step-card--stage .pfd-step-card-sub {
  color: #E3F5E7;
}

.pfd-step-card--stage:hover {
  background: #578F67;
}

.pfd-step-card--stage.pfd-step-card--active {
  background: #FFD84F;
  color: #1B254B;
}

.pfd-step-card--stage.pfd-step-card--active .pfd-step-card-sub {
  color: #4E566D;
}

.pfd-step-card--active:hover,
.pfd-step-card--stage.pfd-step-card--active:hover {
  background: #FFD84F;
}

.pfd-step-card--range-selected {
  outline: 2px solid #D8516B;
  outline-offset: 2px;
}

.pfd-step-marquee {
  position: absolute;
  top: 56px;
  bottom: 0;
  z-index: 5;
  border: 1.5px solid #1B254B;
  background: rgb(255 216 79 / 14%);
  pointer-events: none;
}

.pfd-step-card--dragging {
  opacity: 0;
  cursor: grabbing;
}

.pfd-step-card-placeholder {
  position: absolute;
  top: 20px;
  height: 60px;
  box-sizing: border-box;
  border: 1.5px dashed #1B254B;
  border-radius: 13px;
  background: transparent;
  opacity: 0.65;
  pointer-events: none;
  z-index: 1;
}

.pfd-step-drag-ghost {
  position: fixed;
  z-index: 120;
  margin: 0;
  pointer-events: none;
  cursor: grabbing;
  opacity: 0.68;
  box-shadow: 0 4px 12px rgba(27, 37, 75, 0.22);
}

.pfd-step-drag-ghost.pfd-step-card--delete {
  opacity: 1;
}

.pfd-step-card--drop {
  outline: 2px dashed #B7791F;
  outline-offset: 2px;
}

.pfd-step-card-index {
  flex: 0 0 auto;
  color: #7A8199;
  font-size: 10px;
  line-height: 1;
}

.pfd-step-card--active .pfd-step-card-index {
  color: #1B254B;
}

.pfd-step-card-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.2;
}

.pfd-step-card-meta {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #7A8199;
  font-size: 10px;
  line-height: 1;
}

.pfd-step-card--active .pfd-step-card-meta {
  color: #4E566D;
}

.pfd-step-playhead {
  position: absolute;
  top: 20px;
  bottom: 0;
  z-index: 6;
  width: 2px;
  margin-left: -1px;
  background: #FFD84F;
  box-shadow: 0 0 0 1px rgb(27 37 75 / 18%);
  cursor: ew-resize;
  pointer-events: auto;
  touch-action: none;
}



/* Step-mode installation guide export dialog */
.pfd-install-guide-dialog {
  width: min(500px, calc(100vw - 48px));
}

.pfd-install-guide-modes {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 8px;
}

.pfd-install-guide-mode {
  padding: 6px 10px;
  border: 1.5px solid #1B254B;
  border-radius: 8px;
  background: #FDFBF7;
  color: #1B254B;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.pfd-install-guide-mode:hover {
  background: #FFF8D9;
}

.pfd-install-guide-mode--active {
  background: #FFD84F;
  font-weight: 800;
}

.pfd-install-guide-mode:disabled {
  opacity: 0.55;
  cursor: wait;
}

.pfd-install-guide-mode-hint {
  min-height: 1.65em;
}

.pfd-install-guide-warning {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1.5px solid #C92A20;
  border-radius: 8px;
  background: #FFF3F3;
  color: #C92A20;
  font-weight: 600;
}

.pfd-install-guide-progress {
  margin-top: 10px;
}

.pfd-install-guide-progress-text {
  margin-bottom: 5px;
  color: #676D89;
  font-variant-numeric: tabular-nums;
}

.pfd-install-guide-progress-track {
  height: 8px;
  overflow: hidden;
  border: 1px solid #1B254B;
  border-radius: 999px;
  background: #FDFBF7;
}

.pfd-install-guide-progress-bar {
  height: 100%;
  background: #FFD84F;
  transition: width 120ms linear;
}


/* ---------- steps sidebar: parts list + photo set ---------- */
.pfd-stack-head--static {
  cursor: default;
}
.pfd-stack-head--static:hover {
  background: transparent;
}
.pfd-steps-sidebar .pfd-panel-body--stack {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.pfd-steps-sidebar .pfd-step-minimap {
  position: relative;
  left: auto;
  top: auto;
  flex: 0 0 auto;
  width: 100% !important;
  box-sizing: border-box;
  border-top: 0;
  border-right: 0;
  border-left: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.pfd-steps-sidebar .pfd-step-minimap-head {
  padding-left: 2px;
  cursor: default;
}
.pfd-steps-sidebar .pfd-step-minimap-head:active {
  cursor: default;
}
.pfd-steps-sidebar .pfd-step-minimap--collapsed {
  height: auto !important;
  min-height: 0;
}
.pfd-steps-sidebar .pfd-step-minimap--collapsed .pfd-step-minimap-body,
.pfd-steps-sidebar .pfd-step-minimap--collapsed .pfd-step-minimap-resize {
  display: none;
}
.pfd-steps-sidebar .pfd-step-minimap-resize {
  right: 0;
  bottom: 0;
  left: 0;
  width: 100%;
  height: 10px;
  cursor: ns-resize;
}
.pfd-steps-sidebar .pfd-step-minimap-resize::after {
  position: absolute;
  top: 3px;
  left: 50%;
  width: 28px;
  height: 3px;
  border-radius: 999px;
  background: #CFC8BC;
  content: "";
  transform: translateX(-50%);
}
.pfd-steps-photo-section {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  border-bottom: 0;
}
.pfd-steps-photo-section .pfd-stack-body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  padding: 0 0 6px;
}
.pfd-step-photo-list {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  padding: 4px 2px 2px;
  overflow-y: auto;
}
.pfd-step-photo-empty {
  padding: 16px 8px;
  color: #676D89;
  font-size: 11px;
}
.pfd-step-photo-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 4px;
  border: 1px solid #DCD5C8;
  border-radius: 8px;
  background: #FBF8F0;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.pfd-step-photo-item:active {
  cursor: grabbing;
}
.pfd-step-photo-index {
  flex: 0 0 auto;
  width: 18px;
  color: #676D89;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.pfd-step-photo-thumb {
  flex: 0 0 auto;
  width: 64px;
  height: 36px;
  padding: 0;
  overflow: hidden;
  border: 1.5px solid #1B254B;
  border-radius: 4px;
  background: #FDFBF7;
  cursor: zoom-in;
}
.pfd-step-photo-thumb:disabled {
  cursor: default;
  opacity: 0.65;
}
.pfd-step-photo-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
.pfd-step-photo-thumb-empty {
  color: #676D89;
  font-size: 11px;
}
.pfd-step-photo-meta {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  line-height: 1.25;
}
.pfd-step-photo-step {
  overflow: hidden;
  color: #1B254B;
  font-size: 10px;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pfd-step-photo-time {
  color: #676D89;
  font-size: 9px;
  font-variant-numeric: tabular-nums;
}
.pfd-step-photo-remove {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #676D89;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.pfd-step-photo-remove:hover {
  background: #FFE8E6;
  color: #C92A20;
}
.pfd-step-photo-clear {
  height: 22px;
  padding: 0 7px;
  font-size: 10px;
}
.pfd-step-photo-preview-dialog {
  width: min(900px, calc(100vw - 48px));
}
.pfd-step-photo-preview-image {
  margin: 10px 0;
  max-height: 65vh;
  overflow: auto;
  border: 1px solid #CFC8BC;
  border-radius: 8px;
  background: #FDFBF7;
  text-align: center;
}
.pfd-step-photo-preview-image img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 65vh;
  object-fit: contain;
}
.pfd-install-guide-sources {
  margin: 10px 0 6px;
}
.pfd-install-guide-source-title {
  margin-bottom: 5px;
  color: #676D89;
  font-size: 10px;
  font-weight: 600;
}
.pfd-install-guide-mode-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}


.pfd-steps-photo-section.pfd-stack-section--collapsed {
  flex: 0 0 auto;
}
.pfd-step-photo-item--dragging {
  border-style: dashed;
  border-color: #1B254B;
  background: transparent;
  opacity: 0.65;
  cursor: grabbing;
}
.pfd-step-photo-item--dragging > * {
  visibility: hidden;
}
.pfd-step-photo-drop-line {
  flex: 0 0 auto;
  height: 2px;
  margin: 1px 2px;
  border-radius: 999px;
  background: #CFC8BC;
  pointer-events: none;
}
.pfd-install-guide-mode--active:hover {
  background: #FFD84F;
}
.pfd-viewfinder-ratio--active:hover {
  background: #FFD84F;
}

.pfd-dialog-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.pfd-dialog-head .pfd-calibration-title,
.pfd-dialog-head .pfd-migration-title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
}
.pfd-dialog-head .pfd-projects-close {
  flex: 0 0 auto;
}
.pfd-projects-close:disabled {
  opacity: 0.45;
  cursor: default;
}

.pfd-install-guide-background {
  margin: 10px 0 6px;
}
.pfd-install-guide-background .pfd-color-row {
  margin-top: 6px;
}
.pfd-install-guide-background-hint {
  margin-top: 4px;
}

.pfd-guide-bg-options {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-top: 6px;
}
.pfd-guide-bg-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}
.pfd-guide-bg-caption {
  color: #676D89;
  font-size: 10px;
  line-height: 1.2;
  white-space: nowrap;
}
.pfd-guide-bg-option--selected .pfd-guide-bg-caption {
  color: #1B254B;
  font-weight: 700;
}
.pfd-guide-bg-swatch {
  width: 44px !important;
  height: 28px !important;
  padding: 0;
  border: 1.5px solid #1B254B;
  border-radius: 7px;
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
  cursor: pointer;
}
.pfd-guide-bg-swatch:not(:disabled):hover {
  border-color: #1B254B;
}
.pfd-guide-bg-swatch:disabled {
  opacity: 0.45;
  cursor: default;
}
.pfd-guide-bg-swatch--selected,
.pfd-guide-bg-swatch--selected:hover {
  outline: 2px solid #FFD84F;
  outline-offset: 2px;
}
.pfd-guide-bg-swatch--transparent {
  background-color: #FFF;
  background-image:
    linear-gradient(45deg, #D8D1C6 25%, transparent 25%, transparent 75%, #D8D1C6 75%),
    linear-gradient(45deg, #D8D1C6 25%, transparent 25%, transparent 75%, #D8D1C6 75%);
  background-position: 0 0, 6px 6px;
  background-size: 12px 12px;
}

.pfd-camera-fov-hint {
  margin: 4px 0 8px;
}

.pfd-camera-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 6px 0 8px;
}
.pfd-camera-setting-label {
  color: #1B254B;
  font-size: 11px;
}
.pfd-camera-setting-value {
  color: #1B254B;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pfd-camera-tune-btn {
  height: 28px;
  font-size: 11px;
}
.pfd-camera-hud {
  position: absolute;
  right: 12px;
  bottom: calc(var(--pfd-sidebar-cover, 0px) + 12px);
  z-index: 45;
  box-sizing: border-box;
  width: min(292px, calc(100% - 24px));
  padding: 10px 12px 12px;
  border: 2px solid #1B254B;
  border-radius: 14px;
  background: #FDFBF7;
  color: #1B254B;
  box-shadow: 0 8px 24px rgba(27, 37, 75, 0.22);
  pointer-events: auto;
}
.pfd-camera-hud-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 4px;
}
.pfd-camera-hud-title {
  font-size: 13px;
  font-weight: 800;
}
.pfd-camera-hud-close {
  width: 26px;
  height: 26px;
  font-size: 15px;
}
.pfd-camera-hud .pfd-slider-block {
  margin: 4px 0 6px;
}
.pfd-camera-hud-hint {
  margin: 0 0 9px;
  color: #676D89;
  font-size: 10px;
  line-height: 1.4;
}
.pfd-camera-hud-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pfd-camera-hud-actions .pfd-btn {
  height: 26px;
  padding: 0 9px;
  font-size: 10px;
}

.pfd-reference-import-scale {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid #CFC8BC;
  border-radius: 8px;
  background: #FFF8D9;
  color: #1B254B;
  font-size: 10px;
  line-height: 1.5;
}
.pfd-reference-import-scale--warn {
  border-color: #D6A35A;
  background: #FFF3E2;
  color: #7A4300;
}
.pfd-reference-import-scale-hint {
  margin-top: 6px;
  color: #676D89;
  font-size: 10px;
  line-height: 1.4;
}

.pfd-install-guide-video-options {
  margin: 10px 0 6px;
}
.pfd-install-guide-video-speed {
  margin-top: 10px;
}
.pfd-install-guide-video-hint {
  margin-top: 4px;
  color: #B45309;
}
.pfd-install-guide-speed-hint {
  margin: 4px 0 0;
  color: #676D89;
  font-size: 10px;
  line-height: 1.4;
}
.pfd-install-guide-video-cover {
  margin-top: 11px;
  padding-top: 10px;
  border-top: 1px dashed rgb(27 37 75 / 14%);
}
.pfd-install-guide-cover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.pfd-install-guide-cover-current {
  flex: 0 0 auto;
  padding: 3px 9px;
  font-size: 10px;
}
.pfd-install-guide-cover-editor {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin-top: 8px;
}
.pfd-install-guide-cover-preview {
  flex: 0 0 172px;
  width: 172px;
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgb(27 37 75 / 16%);
  border-radius: 6px;
  background: #E7E5E1;
  color: #676D89;
  font-size: 10px;
  line-height: 1.4;
  text-align: center;
}
.pfd-install-guide-cover-preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.pfd-install-guide-cover-preview-empty {
  padding: 6px;
}
.pfd-install-guide-cover-fields {
  flex: 1 1 auto;
  min-width: 0;
}
.pfd-install-guide-cover-hint {
  margin: 3px 0 0;
  color: #676D89;
  font-size: 10px;
  line-height: 1.4;
}
`;
