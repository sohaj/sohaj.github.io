/* =====================================================================
 *  dots-portrait.js
 *  ---------------------------------------------------------------------
 *  Renders the hero portrait (state1 = cover_sohaj_simple.png) as an
 *  interactive dot field that overlays the underlying image. The cursor
 *  carves out a phone-shaped opening — dots in the field get pushed away
 *  by a spring-damped impulse, revealing the clean image inside the box.
 *  Outside the box the dots compose a halftone-style stippling of the
 *  same portrait.
 *
 *  Inspired by hashgraphvc.com / aboutluca.com. Auto-pauses when the
 *  hero is off-screen or when state1 is not the active variant.
 * =================================================================== */

(function () {
  'use strict';

  /* ----------------------------------------------------------------- *
   *  Config                                                          *
   * ----------------------------------------------------------------- */
  const COLOR_SRC   = 'img/cover_sohaj_simple.png';
  // Depth map is optional. If null, depth is derived from the color
  // image's own luminance — bright pixels read as "near", dark pixels
  // (typically the background) as "far" and fade to transparent.
  const DEPTH_SRC   = null;

  /* ---- particle field --------------------------------------------- */
  const GRID_W      = 170;     // CPU sim — keep particle count manageable
  const PLANE_W     = 10;      // world units (width of the dot plane)
  const FOV         = 38;
  const POINT_SIZE  = 4.6;     // base point sprite size
  const DEPTH_PUSH  = 1.6;     // z displacement strength (world units)
  const PARALLAX    = 0.35;
  const NOISE_AMT   = 0.025;   // per-particle ambient drift
  const FADE_MS     = 600;
  // Color grade — applied per-particle in the vertex shader.
  //   gain:     overall brightness multiplier on the sampled photo
  //   contrast: scales around mid-grey (1.0 = neutral, >1 = punchier)
  //   gamma:    <1 lifts midtones (more visible dots in shadow areas),
  //             >1 crushes midtones (more dramatic, fewer mid-grey dots)
  //   rimBoost: extra highlight push — squares the bright end so the
  //             lit side of the subject reads almost white while
  //             shadows stay deep. Sells "lighting" rather than a
  //             flat photo paint job.
  // Tuned so dark pixels (input ~0.2) stay near 0.17, mid-grey (0.5)
  // lifts to ~0.73, and anything brighter than ~0.7 saturates to white.
  // That curve gives the dots a "rim-lit subject" feel — the lit side
  // of the face reads as a strong highlight while the shadow side
  // stays deep — without overall clipping.
  const COLOR_GAIN  = 1.15;
  const COLOR_CONTR = 1.35;
  const COLOR_GAMMA = 0.90;
  const COLOR_RIM   = 0.30;

  /* ---- physics ----------------------------------------------------- */
  // Hover field is a rounded vertical rectangle ("phone"), centered on
  // the cursor. Particles inside get the full impulse; the fade band
  // around the edge softens the transition so it doesn't look stamped.
  const HOVER_W     = 1.7;     // phone width  (world units)
  const HOVER_H     = 3.4;     // phone height (world units, ~ 2:1 portrait)
  const HOVER_RAD   = 0.35;    // corner radius of the rounded rect
  const HOVER_FADE  = 0.55;    // soft falloff distance outside the rect

  const PUSH_FORCE  = 0.05;    // per-frame impulse strength at cursor center
  const PUSH_LIFT   = 0.55;    // ratio of push that goes into +Z (toward camera)
  const SPRING_K    = 0.018;   // restoring spring stiffness toward home
  const DAMPING     = 0.90;    // velocity damping per frame (0..1)
  const MAX_SPEED   = 0.32;    // hard cap on per-axis velocity (no shooting off)

  /* ----------------------------------------------------------------- *
   *  Bail-outs                                                       *
   * ----------------------------------------------------------------- */
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    console.info('[dots-portrait] reduced motion — skipping');
    return;
  }
  if (!hasWebGL()) {
    console.warn('[dots-portrait] WebGL not available — falling back to <img>');
    return;
  }

  /* ----------------------------------------------------------------- *
   *  Bootstrap                                                       *
   * ----------------------------------------------------------------- */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadThree);
  } else {
    loadThree();
  }

  function loadThree() {
    if (window.THREE) return init(window.THREE);
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/three@0.158.0/build/three.min.js';
    s.onload  = () => init(window.THREE);
    s.onerror = () => console.warn('[dots-portrait] failed to load three.js');
    document.head.appendChild(s);
  }

  /* ----------------------------------------------------------------- *
   *  Init                                                            *
   * ----------------------------------------------------------------- */
  function init(THREE) {
    const container = document.querySelector('.portrait-container');
    if (!container) return;

    const stateImg  = container.querySelector('.portrait-state1');
    if (!stateImg) return;

    /* canvas overlay --------------------------------------------------- */
    const canvas = document.createElement('canvas');
    canvas.className = 'dots-portrait-canvas';
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'auto',
      cursor: 'crosshair',
      opacity: '0',
      transition: `opacity ${FADE_MS}ms ease`,
      borderRadius: 'inherit',
      zIndex: '2',
    });
    if (getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    container.appendChild(canvas);

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);

    const scene  = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    camera.position.set(0, 0, 14);

    /* load color + depth ---------------------------------------------- */
    const loader = new THREE.TextureLoader();
    loader.crossOrigin = 'anonymous';

    const loaders = [loadTex(loader, COLOR_SRC)];
    if (DEPTH_SRC) loaders.push(loadTex(loader, DEPTH_SRC));

    Promise.all(loaders).then((textures) => {
      const colorTex = textures[0];
      const depthTex = textures[1] || null;

      colorTex.colorSpace = THREE.SRGBColorSpace || colorTex.colorSpace;
      colorTex.minFilter  = THREE.LinearFilter;
      if (depthTex) depthTex.minFilter = THREE.LinearFilter;

      const aspect = colorTex.image.width / colorTex.image.height;
      const planeW = PLANE_W;
      const planeH = planeW / aspect;
      const gridW  = GRID_W;
      const gridH  = Math.round(GRID_W / aspect);

      // Read depth pixels CPU-side so we can bake depth into home positions.
      // No depth map? Sample luminance from the color image instead — bright
      // pixels (subject) read as "near", dark pixels (background) as "far".
      const depthSampler = depthTex
        ? makeImageSampler(depthTex.image, 'r')
        : makeImageSampler(colorTex.image, 'lum');

      buildAndRun({ THREE, scene, camera, renderer, container, canvas, stateImg, colorTex, depthTex, depthSampler, planeW, planeH, gridW, gridH, aspect });
    }).catch(err => {
      console.warn('[dots-portrait] texture load failed', err);
      canvas.remove();
    });
  }

  /* ================================================================= */
  function buildAndRun(ctx) {
    const { THREE, scene, camera, renderer, container, canvas, stateImg, colorTex, depthSampler, planeW, planeH, gridW, gridH } = ctx;

    /* ----------------------------------------------------------------- *
     *  Build particle buffers — home position, live position, velocity  *
     * ----------------------------------------------------------------- */
    const total = gridW * gridH;
    const home  = new Float32Array(total * 3);
    const live  = new Float32Array(total * 3);
    const vel   = new Float32Array(total * 3);
    const uvs   = new Float32Array(total * 2);
    const dAttr = new Float32Array(total);   // depth (0..1) per particle, used by shader for alpha + parallax

    {
      let p3 = 0, p2 = 0, p1 = 0;
      for (let j = 0; j < gridH; j++) {
        const v = j / (gridH - 1);
        const y = (0.5 - v) * planeH;
        for (let i = 0; i < gridW; i++) {
          const u = i / (gridW - 1);
          const x = (u - 0.5) * planeW;
          const d = depthSampler(u, 1 - v);          // 0..1 (closer ⇒ higher)
          const z = (d - 0.5) * DEPTH_PUSH;
          home[p3]     = live[p3]     = x;
          home[p3 + 1] = live[p3 + 1] = y;
          home[p3 + 2] = live[p3 + 2] = z;
          uvs[p2]      = u;
          uvs[p2 + 1]  = v;
          dAttr[p1]    = d;
          p3 += 3;  p2 += 2;  p1 += 1;
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(live, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', posAttr);
    geom.setAttribute('uv',       new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('aDepth',   new THREE.BufferAttribute(dAttr, 1));

    /* ----------------------------------------------------------------- *
     *  Shader — color from photo, alpha from depth (silhouette read)    *
     * ----------------------------------------------------------------- */
    const uniforms = {
      uColor:     { value: colorTex },
      uTime:      { value: 0 },
      uMouse:     { value: new THREE.Vector2(0, 0) },
      uActive:    { value: 0 },
      uPointSize: { value: POINT_SIZE * (renderer.getPixelRatio()) },
      uParallax:  { value: PARALLAX },
      uViewport:  { value: window.innerHeight },
      uGain:      { value: COLOR_GAIN },
      uContrast:  { value: COLOR_CONTR },
      uGamma:     { value: COLOR_GAMMA },
      uRim:       { value: COLOR_RIM },
    };

    const vertex = /* glsl */`
      attribute float aDepth;
      uniform sampler2D uColor;
      uniform float uTime;
      uniform vec2  uMouse;
      uniform float uActive;
      uniform float uPointSize;
      uniform float uParallax;
      uniform float uViewport;
      uniform float uGain;
      uniform float uContrast;
      uniform float uGamma;
      uniform float uRim;
      varying vec3  vColor;
      varying float vAlpha;

      void main() {
        vec3 pos = position;

        // depth-weighted parallax (closer dots shift more)
        pos.xy += uMouse * uParallax * (aDepth - 0.4);

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);

        gl_PointSize = uPointSize * (uViewport * 0.0009) * (12.0 / -mv.z);
        gl_PointSize = max(gl_PointSize, 1.0);
        gl_Position  = projectionMatrix * mv;

        vec2 sUv = vec2(uv.x, 1.0 - uv.y);
        vec3 c   = texture2D(uColor, sUv).rgb;

        // Color grade — applied in this order so the curve feels like
        // a real photo edit rather than additive math:
        //   1. Gamma  — lifts/crushes midtones first while the values
        //               are still in linear-ish space.
        //   2. Contrast — pushes around mid-grey to separate light from
        //               shadow; combined with gamma this is what makes
        //               the lit side of the face read as a strong
        //               highlight while the cheek-shadow stays deep.
        //   3. Rim boost — squares the result and re-mixes with itself,
        //               which only meaningfully brightens already-bright
        //               pixels (highlights → almost white) without
        //               touching the shadows.
        //   4. Gain — final overall brightness multiplier.
        c = pow(c, vec3(uGamma));
        c = (c - 0.5) * uContrast + 0.5;
        c = mix(c, c * c + c, uRim);
        vColor = clamp(c * uGain, 0.0, 1.0);

        // Hide the deep background so the silhouette reads cleanly. With a
        // luminance-derived "depth", aDepth ~ 0 corresponds to dark
        // background pixels — fade those dots out entirely.
        float bgFade = smoothstep(0.06, 0.18, aDepth);
        vAlpha = uActive * bgFade;
      }
    `;

    const fragment = /* glsl */`
      varying vec3  vColor;
      varying float vAlpha;
      void main() {
        vec2  c = gl_PointCoord - 0.5;
        float r = length(c);
        float a = 1.0 - smoothstep(0.30, 0.50, r);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor, a * vAlpha);
      }
    `;

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const points = new THREE.Points(geom, mat);
    scene.add(points);

    /* ----------------------------------------------------------------- *
     *  Sizing                                                          *
     * ----------------------------------------------------------------- */
    function resize() {
      const r = container.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width));
      const h = Math.max(1, Math.round(r.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const planeAspect  = planeW / planeH;
      const screenAspect = w / h;
      const fitH = (screenAspect > planeAspect) ? planeH : planeW / screenAspect;
      camera.position.z  = (fitH * 0.5) / Math.tan((FOV * Math.PI) / 360) * 1.05;
      uniforms.uViewport.value = h;
    }
    resize();
    window.addEventListener('resize', resize);

    /* ----------------------------------------------------------------- *
     *  Cursor tracking — world XY at z=0                               *
     * ----------------------------------------------------------------- */
    const target       = new THREE.Vector2(0, 0);                // parallax
    const cursorWorld  = new THREE.Vector2(9999, 9999);          // physics impulse origin
    let   cursorActive = false;

    const _v = new THREE.Vector3();
    function ndcToWorld(ndcX, ndcY, out) {
      _v.set(ndcX, ndcY, 0.5);
      _v.unproject(camera);
      const dir = _v.sub(camera.position).normalize();
      const t   = -camera.position.z / dir.z;
      out.set(camera.position.x + dir.x * t, camera.position.y + dir.y * t);
    }

    function onPointer(e) {
      const r = container.getBoundingClientRect();
      const inside =
        e.clientX >= r.left && e.clientX <= r.right &&
        e.clientY >= r.top  && e.clientY <= r.bottom;
      const xN = ((e.clientX - r.left) / r.width)  * 2 - 1;
      const yN = ((e.clientY - r.top)  / r.height) * 2 - 1;
      target.set(xN, -yN);
      if (inside) {
        ndcToWorld(xN, -yN, cursorWorld);
        cursorActive = true;
      } else {
        cursorActive = false;
      }
    }
    window.addEventListener('pointermove', onPointer, { passive: true });
    container.addEventListener('pointerleave', () => { cursorActive = false; });

    /* ----------------------------------------------------------------- *
     *  Active-state mirror                                             *
     * ----------------------------------------------------------------- */
    function syncActive() {
      const isActive = stateImg.classList.contains('active');
      ctx._wantActive = isActive;
      // The underlying <img> stays visible at full opacity. The dots canvas
      // sits on top and forms the stippled halftone overlay. Where the
      // cursor is, dots are pushed away by the physics field, revealing the
      // clean photo underneath.
      canvas.style.opacity = isActive ? '1' : '0';
    }
    syncActive();
    new MutationObserver(syncActive).observe(stateImg, { attributes: true, attributeFilter: ['class'] });

    /* ----------------------------------------------------------------- *
     *  Visibility / sleep                                              *
     * ----------------------------------------------------------------- */
    let inView = true;
    new IntersectionObserver(es => { inView = es[0].isIntersecting; }, { threshold: 0.01 }).observe(container);

    /* ----------------------------------------------------------------- *
     *  Physics simulation — per particle, every frame                   *
     * ----------------------------------------------------------------- *
     *  vel += impulseAwayFromCursor    (when inside the rounded-rect
     *                                   hover field)
     *  vel += (home - live) * SPRING_K (always — restoring force)
     *  vel *= DAMPING                  (always — energy loss)
     *  live += vel
     *
     *  Hover falloff uses the SDF of a rounded rectangle so the field
     *  has the silhouette of a phone (vertical, soft corners).
     * ----------------------------------------------------------------- */
    const RR_HALF_W = HOVER_W * 0.5;        // rect half-extents
    const RR_HALF_H = HOVER_H * 0.5;
    const RR_INNER_W = RR_HALF_W - HOVER_RAD; // the corner-shifted half-extents
    const RR_INNER_H = RR_HALF_H - HOVER_RAD;

    function step() {
      const cx = cursorWorld.x;
      const cy = cursorWorld.y;
      const cActive = cursorActive && ctx._wantActive;

      for (let i = 0; i < total; i++) {
        const ix = i * 3;
        const iy = ix + 1;
        const iz = ix + 2;

        // restoring spring toward home position
        let vx = vel[ix] + (home[ix] - live[ix]) * SPRING_K;
        let vy = vel[iy] + (home[iy] - live[iy]) * SPRING_K;
        let vz = vel[iz] + (home[iz] - live[iz]) * SPRING_K;

        if (cActive) {
          const dx = live[ix] - cx;
          const dy = live[iy] - cy;

          // Signed distance to a rounded box centered at the cursor.
          // (negative inside the rect, positive outside)
          const qx = Math.abs(dx) - RR_INNER_W;
          const qy = Math.abs(dy) - RR_INNER_H;
          const ox = qx > 0 ? qx : 0;
          const oy = qy > 0 ? qy : 0;
          const sdf = (qx > qy ? (qx > 0 ? 0 : qx) : (qy > 0 ? 0 : qy))   // inside_part = min(max(qx,qy),0)
                    + Math.sqrt(ox * ox + oy * oy)
                    - HOVER_RAD;

          if (sdf < HOVER_FADE) {
            // 1 fully inside, smoothly 0 by the time we're HOVER_FADE outside
            const t = sdf <= 0 ? 0 : (sdf / HOVER_FADE);
            const f = 1 - t * t * (3 - 2 * t);             // smoothstep falloff
            const ff = f * PUSH_FORCE;
            const d = Math.sqrt(dx * dx + dy * dy) + 1e-5;
            vx += (dx / d) * ff;
            vy += (dy / d) * ff;
            vz += ff * PUSH_LIFT;
          }
        }

        // damping
        vx *= DAMPING;
        vy *= DAMPING;
        vz *= DAMPING;

        // velocity clamp so a fast cursor sweep can't yeet particles
        if (vx >  MAX_SPEED) vx =  MAX_SPEED; else if (vx < -MAX_SPEED) vx = -MAX_SPEED;
        if (vy >  MAX_SPEED) vy =  MAX_SPEED; else if (vy < -MAX_SPEED) vy = -MAX_SPEED;
        if (vz >  MAX_SPEED) vz =  MAX_SPEED; else if (vz < -MAX_SPEED) vz = -MAX_SPEED;

        vel[ix] = vx;  vel[iy] = vy;  vel[iz] = vz;

        live[ix] += vx;
        live[iy] += vy;
        live[iz] += vz;
      }

      posAttr.needsUpdate = true;
    }

    /* ----------------------------------------------------------------- *
     *  Loop                                                            *
     * ----------------------------------------------------------------- */
    const clock = new THREE.Clock();
    function tick() {
      requestAnimationFrame(tick);
      if (!inView) return;

      const dt = clock.getDelta();
      uniforms.uTime.value += dt;

      // lerp parallax for buttery feel
      uniforms.uMouse.value.x += (target.x - uniforms.uMouse.value.x) * 0.06;
      uniforms.uMouse.value.y += (target.y - uniforms.uMouse.value.y) * 0.06;

      // ease canvas active 0..1
      const want = ctx._wantActive ? 1 : 0;
      uniforms.uActive.value += (want - uniforms.uActive.value) * 0.08;

      // physics step (CPU)
      step();

      renderer.render(scene, camera);
    }
    tick();

    console.info('[dots-portrait] running — particles:', total);
  }

  /* ----------------------------------------------------------------- *
   *  Helpers                                                         *
   * ----------------------------------------------------------------- */
  function hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }

  function loadTex(loader, src) {
    return new Promise((resolve, reject) => {
      loader.load(src, resolve, undefined, reject);
    });
  }

  /**
   * Returns a function (u,v) → 0..1 sampled from the given HTMLImageElement.
   * Both u and v are 0..1 with v measured from the top. Mode controls which
   * channel(s) are sampled:
   *   • 'r'   — red channel only (typical for grayscale depth maps)
   *   • 'lum' — Rec.601 luminance from RGB (use as a depth fallback when
   *             the source is the color photo itself)
   * Drawn to an offscreen 2D canvas once and downsampled for fast lookup.
   */
  function makeImageSampler(image, mode) {
    mode = mode || 'r';
    const w = image.naturalWidth  || image.width;
    const h = image.naturalHeight || image.height;
    const maxSide = 512;
    const scale   = Math.min(1, maxSide / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const c  = document.createElement('canvas');
    c.width  = cw;
    c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, cw, ch);
    let data;
    try {
      data = ctx.getImageData(0, 0, cw, ch).data;
    } catch (e) {
      console.warn('[dots-portrait] depth sample failed (CORS?) — using mid-grey', e);
      return () => 0.5;
    }
    return function sample(u, v) {
      const x = Math.min(cw - 1, Math.max(0, Math.floor(u * cw)));
      const y = Math.min(ch - 1, Math.max(0, Math.floor(v * ch)));
      const i = (y * cw + x) * 4;
      if (mode === 'lum') {
        // Rec.601 luminance, normalized 0..1
        return (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      }
      return data[i] / 255;
    };
  }
})();
