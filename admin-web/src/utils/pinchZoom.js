/**
 * pinchZoom.js — Makes trackpad/touchscreen pinch-to-zoom behave like browser page zoom (Ctrl + / Ctrl -)
 *
 * Instead of the browser's default visual-viewport magnification (which zooms in without reflowing
 * the layout), this intercepts pinch gestures and applies CSS `zoom` on the document root so text,
 * spacing, and layout reflow cleanly like `Ctrl + +` / `Ctrl + -`.
 *
 * Gestures inside `.leaflet-container` are ignored so the GIS map keeps its own pinch-to-zoom.
 */

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const WHEEL_SENSITIVITY = 0.006;
const WHEEL_DELTA_CLAMP = 25;

const clamp = (value) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

const isInsideMap = (target) =>
  Boolean(target && typeof target.closest === 'function' && target.closest('.leaflet-container'));

const getTouchDistance = (touches) => {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
};

export function initPinchZoom() {
  const root = document.documentElement;
  let currentZoom = parseFloat(root.style.zoom) || 1;
  let touchStartDist = 0;
  let touchStartZoom = 1;
  let gestureStartZoom = 1;

  const applyZoom = (nextZoom) => {
    const clamped = Math.round(clamp(nextZoom) * 1000) / 1000;
    currentZoom = clamped;
    if (clamped === 1) {
      root.style.zoom = '';
      root.style.removeProperty('--page-zoom');
    } else {
      root.style.zoom = String(clamped);
      root.style.setProperty('--page-zoom', String(clamped));
    }
  };

  // Trackpad pinch (Chrome, Edge, Firefox, Safari) & Ctrl + Mouse Wheel
  const onWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    if (isInsideMap(e.target)) return;

    e.preventDefault();
    const delta = Math.max(-WHEEL_DELTA_CLAMP, Math.min(WHEEL_DELTA_CLAMP, e.deltaY));
    const factor = Math.exp(-delta * WHEEL_SENSITIVITY);
    applyZoom(currentZoom * factor);
  };

  // Touchscreen two-finger pinch
  const onTouchStart = (e) => {
    if (e.touches.length !== 2 || isInsideMap(e.target)) return;
    touchStartDist = getTouchDistance(e.touches);
    touchStartZoom = currentZoom;
  };

  const onTouchMove = (e) => {
    if (e.touches.length !== 2 || !touchStartDist || isInsideMap(e.target)) return;
    e.preventDefault();
    const dist = getTouchDistance(e.touches);
    applyZoom(touchStartZoom * (dist / touchStartDist));
  };

  const onTouchEnd = () => {
    touchStartDist = 0;
  };

  // Safari gesture events
  const onGestureStart = (e) => {
    if (isInsideMap(e.target)) return;
    e.preventDefault();
    gestureStartZoom = currentZoom;
  };

  const onGestureChange = (e) => {
    if (isInsideMap(e.target)) return;
    e.preventDefault();
    applyZoom(gestureStartZoom * e.scale);
  };

  // Allow Ctrl+0 / Cmd+0 to reset pinch zoom back to 100%
  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')) {
      applyZoom(1);
    }
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false });
  window.addEventListener('touchend', onTouchEnd, { passive: true });
  window.addEventListener('touchcancel', onTouchEnd, { passive: true });
  window.addEventListener('gesturestart', onGestureStart, { passive: false });
  window.addEventListener('gesturechange', onGestureChange, { passive: false });
  window.addEventListener('keydown', onKeyDown);

  return () => {
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('touchstart', onTouchStart);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('touchend', onTouchEnd);
    window.removeEventListener('touchcancel', onTouchEnd);
    window.removeEventListener('gesturestart', onGestureStart);
    window.removeEventListener('gesturechange', onGestureChange);
    window.removeEventListener('keydown', onKeyDown);
  };
}
