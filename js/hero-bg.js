/* ================================================================= *
 *  Hero atmospheric background — mouse-follow + ambient drift       *
 * ================================================================= *
 *
 *  Inspiration: hashgraphvc.com's hero, which has soft drifting
 *  wisps of light that react subtly to cursor position.
 *
 *  Implementation: pure CSS does almost all of the visual work — see
 *  the `header#headerImg::before` / `::after` rules in
 *  css/modern.css. Two radial-gradient layers, both heavily blurred,
 *  in the theme's accent palette (green-tinted teals on dark, deeper
 *  greens on light).
 *
 *  This script's only job is to smooth-track the pointer position
 *  over the hero and publish it as two CSS custom properties
 *  (`--hero-mx` and `--hero-my`) that the ::before layer reads as
 *  the center of its primary wisp. Smoothing (a simple lerp toward
 *  the target each frame) is what makes the wisp feel like fog being
 *  pushed by the cursor rather than glued to it.
 *
 *  Notes:
 *  • We listen on the WINDOW, not on the header, because the dot
 *    portrait stage inside the hero captures pointer events for its
 *    own hover/reveal effect. A bubbling listener on window catches
 *    movement even when the cursor is over the dot stage.
 *  • The rAF loop is self-terminating: when the smoothed position
 *    has settled to the target, we stop animating and only re-arm
 *    when a new pointer-move event arrives. Idle CPU cost: zero.
 *  • Honors `prefers-reduced-motion: reduce` — we still publish a
 *    static cursor position (so the wisp follows the cursor) but
 *    skip the smoothing animation so reduced-motion users don't get
 *    a 60Hz rAF heartbeat.
 *
 * ================================================================= */
(function () {
  'use strict';

  function init() {
    var header = document.querySelector('header#headerImg');
    if (!header) return;

    var reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Smoothed (rendered) and target (latest input) positions, in
    // hero-local percent space [0..100]. Defaults sit slightly off-
    // center toward the dot stage so the wisp anchors on the
    // portrait at page load before the user has moved.
    var renderedX = 62, renderedY = 38;
    var targetX   = 62, targetY   = 38;
    var rafId = 0;

    function setVars() {
      header.style.setProperty('--hero-mx', renderedX.toFixed(2) + '%');
      header.style.setProperty('--hero-my', renderedY.toFixed(2) + '%');
    }
    setVars();

    function tick() {
      // Lerp factor: 0.06 ≈ ~16 frame settling time at 60Hz, which
      // gives a "fog being nudged" feel rather than a hard track.
      renderedX += (targetX - renderedX) * 0.06;
      renderedY += (targetY - renderedY) * 0.06;
      setVars();
      var dx = Math.abs(targetX - renderedX);
      var dy = Math.abs(targetY - renderedY);
      if (dx > 0.1 || dy > 0.1) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    }

    function updateTargetFromEvent(clientX, clientY) {
      var r = header.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      var x = ((clientX - r.left) / r.width) * 100;
      var y = ((clientY - r.top) / r.height) * 100;
      // Allow slight overshoot when the cursor is just outside the
      // hero — the wisp can ride to the edge but never anchors past
      // ±15% out. This avoids a snap-back when the cursor exits.
      targetX = Math.max(-15, Math.min(115, x));
      targetY = Math.max(-15, Math.min(115, y));
      if (reduced) {
        renderedX = targetX;
        renderedY = targetY;
        setVars();
      } else if (!rafId) {
        rafId = requestAnimationFrame(tick);
      }
    }

    window.addEventListener(
      'pointermove',
      function (e) { updateTargetFromEvent(e.clientX, e.clientY); },
      { passive: true }
    );
    window.addEventListener(
      'touchmove',
      function (e) {
        if (e.touches && e.touches.length) {
          updateTargetFromEvent(e.touches[0].clientX, e.touches[0].clientY);
        }
      },
      { passive: true }
    );
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
