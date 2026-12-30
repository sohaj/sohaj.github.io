/* =====================================================================
 *  dots-story.js  — chapter illustration renderer (WebGL, Three.js)
 *  ---------------------------------------------------------------------
 *  Hover: circular cursor push — dots scatter away from the cursor,
 *  spring back when it moves away. Physics constants are identical to
 *  dots-portrait.js so the feel matches exactly.
 *
 *  Chapter transitions: dots flow to new positions over ~1.6 s via a
 *  CPU-side lerp on home[]; the soft spring chases it naturally.
 *
 *  Public API (window.DotsStory):
 *    DotsStory.setChapter(idx)
 *    DotsStory.show() / hide()
 * ===================================================================== */

(function () {
  'use strict';

  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  /* ------------------------------------------------------------------ *
   *  Config — mirrors dots-portrait.js exactly                        *
   * ------------------------------------------------------------------ */
  const DOT_COUNT   = 14000;
  const PLANE_W     = 8.0;
  const FOV         = 38;
  const POINT_SIZE  = 3.6;
  const DEPTH_PUSH  = 1.0;
  const LUMA_THRESH = 0.08;

  /* Physics — identical values to dots-portrait.js */
  const PUSH_RADIUS = 1.8;   // circular push zone radius (world units)
  const PUSH_FADE   = 0.55;  // same falloff width as portrait HOVER_FADE
  const PUSH_FORCE  = 0.050; // portrait value
  const PUSH_LIFT   = 0.55;  // portrait value
  const SPRING_K    = 0.018; // portrait value
  const DAMPING     = 0.90;  // portrait value
  const MAX_SPD     = 0.32;  // portrait value

  const ALPHA_SPEED    = 3.5;
  const TRANSITION_DUR = 1.6;

  const GOLD = [0.910, 0.769, 0.290];

  /* ------------------------------------------------------------------ *
   *  DOM                                                               *
   * ------------------------------------------------------------------ */
  const artWrap = document.getElementById('storyArt');
  if (!artWrap) return;

  const seedCanvas = document.getElementById('storyArtCanvas');
  if (!seedCanvas) return;

  const SOURCES = [
    seedCanvas.dataset.ch0 || '',
    seedCanvas.dataset.ch1 || '',
    seedCanvas.dataset.ch2 || '',
    seedCanvas.dataset.ch3 || '',
    seedCanvas.dataset.ch4 || '',
  ];
  seedCanvas.remove();

  /* ------------------------------------------------------------------ *
   *  Bootstrap Three.js                                                *
   * ------------------------------------------------------------------ */
  function loadThree() {
    if (window.THREE) return init(window.THREE);
    const s = document.createElement('script');
    s.src = 'https://unpkg.com/three@0.158.0/build/three.min.js';
    s.onload  = () => init(window.THREE);
    s.onerror = () => console.warn('[dots-story] three.js load failed');
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadThree);
  } else {
    loadThree();
  }

  /* ================================================================== */
  function init(THREE) {
    const canvas = document.createElement('canvas');
    Object.assign(canvas.style, {
      position: 'absolute', inset: '0',
      width: '100%', height: '100%',
      display: 'block', pointerEvents: 'auto', cursor: 'crosshair',
    });
    artWrap.appendChild(canvas);

    const renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: true, powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);

    const scene  = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
    camera.position.z = 12;

    /* ---- particle buffers ------------------------------------------ */
    const live  = new Float32Array(DOT_COUNT * 3);
    const vel   = new Float32Array(DOT_COUNT * 3);
    const home  = new Float32Array(DOT_COUNT * 3);
    const homeA = new Float32Array(DOT_COUNT * 3);
    const homeB = new Float32Array(DOT_COUNT * 3);
    const lum   = new Float32Array(DOT_COUNT);
    const lumA  = new Float32Array(DOT_COUNT);
    const lumB  = new Float32Array(DOT_COUNT);

    for (let i = 0; i < DOT_COUNT; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r     = 5.5 * Math.sqrt(Math.random());
      const x = Math.cos(angle) * r, y = Math.sin(angle) * r, z = (Math.random() - 0.5) * 2;
      homeA[i*3] = homeB[i*3] = home[i*3] = live[i*3] = x;
      homeA[i*3+1] = homeB[i*3+1] = home[i*3+1] = live[i*3+1] = y;
      homeA[i*3+2] = homeB[i*3+2] = home[i*3+2] = live[i*3+2] = z;
      lumA[i] = lumB[i] = lum[i] = 0.15;
    }

    const geom    = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(live, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', posAttr);

    const lumAttr = new THREE.BufferAttribute(lum, 1);
    lumAttr.setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('aLum', lumAttr);

    const uniforms = {
      uAlpha:       { value: 0.0 },
      uTargetAlpha: { value: 0.0 },
      uPointSize:   { value: POINT_SIZE * renderer.getPixelRatio() },
      uViewport:    { value: 300 },
      uGold:        { value: new THREE.Vector3(GOLD[0], GOLD[1], GOLD[2]) },
    };

    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */`
        attribute float aLum;
        uniform float uAlpha;
        uniform float uPointSize;
        uniform float uViewport;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = uPointSize * (uViewport * 0.0009) * (12.0 / -mv.z);
          gl_PointSize = max(gl_PointSize, 1.0);
          gl_Position  = projectionMatrix * mv;
          vAlpha = uAlpha * smoothstep(0.07, 0.40, aLum);
        }
      `,
      fragmentShader: /* glsl */`
        varying float vAlpha;
        uniform vec3 uGold;
        void main() {
          vec2  c = gl_PointCoord - 0.5;
          float a = 1.0 - smoothstep(0.30, 0.50, length(c));
          if (a < 0.01) discard;
          gl_FragColor = vec4(uGold, a * vAlpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    scene.add(new THREE.Points(geom, mat));

    /* ---- chapter cache --------------------------------------------- */
    const chapterData = new Array(SOURCES.length).fill(null);
    const loadFlags   = new Array(SOURCES.length).fill(false);

    function loadChapter(idx) {
      if (!SOURCES[idx] || loadFlags[idx]) return;
      loadFlags[idx] = true;
      const img = new Image();
      img.onload = () => {
        chapterData[idx] = buildChapterData(img);
        if (idx === activeIdx) startTransition(idx);
      };
      img.onerror = () => console.error('[dots-story] failed:', SOURCES[idx]);
      img.src = SOURCES[idx];
    }
    loadChapter(0);

    /* ---- transition state ------------------------------------------ */
    let activeIdx    = -1;
    let transT       = 1.0;
    let isTransiting = false;
    let transDur     = TRANSITION_DUR; // mutable — overridden for globe fly-to

    function ease(t) { return t < 0.5 ? 2*t*t : -1 + (4 - 2*t)*t; }

    function startTransition(toIdx) {
      if (!chapterData[toIdx]) return;
      homeA.set(home);
      lumA.set(lum);
      homeB.set(chapterData[toIdx].positions);
      lumB.set(chapterData[toIdx].lums);
      transDur = TRANSITION_DUR;
      transT = 0; isTransiting = true;
      wake();
    }

    /* ---- sizing ---------------------------------------------------- */
    function resize() {
      const rect = artWrap.getBoundingClientRect();
      const W = Math.max(10, Math.round(rect.width  || artWrap.offsetWidth  || 400));
      const H = Math.max(10, Math.round(rect.height || artWrap.offsetHeight || 267));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      const planeH = PLANE_W / camera.aspect;
      camera.position.z = (planeH * 0.5) / Math.tan((FOV * Math.PI) / 360) * 1.05;
      uniforms.uViewport.value = H * renderer.getPixelRatio();
      wake();
    }
    requestAnimationFrame(resize);
    window.addEventListener('resize', resize, { passive: true });

    /* ---- cursor → world-space XY (same method as portrait) --------- */
    const _v          = new THREE.Vector3();
    const cursorWorld = new THREE.Vector2(9999, 9999);
    let   cursorActive = false;

    function ndcToWorld(ndcX, ndcY) {
      _v.set(ndcX, ndcY, 0.5).unproject(camera);
      const dir = _v.sub(camera.position).normalize();
      const t   = -camera.position.z / dir.z;
      cursorWorld.set(
        camera.position.x + dir.x * t,
        camera.position.y + dir.y * t
      );
    }

    window.addEventListener('pointermove', (e) => {
      const r = artWrap.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right &&
                     e.clientY >= r.top  && e.clientY <= r.bottom;
      const xN =  ((e.clientX - r.left) / r.width)  * 2 - 1;
      const yN = -((e.clientY - r.top)  / r.height) * 2 + 1;
      if (inside) { ndcToWorld(xN, yN); cursorActive = true; }
      else        { cursorActive = false; }
    }, { passive: true });

    artWrap.addEventListener('pointerleave', () => { cursorActive = false; wake(); });

    /* ---- render / physics loop ------------------------------------- */
    const clock  = new THREE.Clock();

    // The loop sleeps whenever the canvas is invisible (faded out or
    // scrolled off-screen) or fully at rest; wake() restarts it.
    let rafId = null;
    let onScreen = false;
    let settledFrames = 0;
    let cursorWasActive = false;

    function wake() {
      if (rafId === null && onScreen) {
        clock.getDelta();
        settledFrames = 0;
        rafId = requestAnimationFrame(tick);
      }
    }

    new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) wake();
    }).observe(artWrap);

    function tick() {
      rafId = null;
      const dt = Math.min(clock.getDelta(), 0.05);

      /* Smooth alpha fade */
      const ta = uniforms.uTargetAlpha.value;
      const ca = uniforms.uAlpha.value;
      uniforms.uAlpha.value = ca + (ta - ca) * Math.min(1, dt * ALPHA_SPEED);

      /* Chapter transition */
      if (isTransiting) {
        transT = Math.min(1, transT + dt / transDur);
        const et = ease(transT);
        for (let i = 0; i < DOT_COUNT; i++) {
          const ix = i*3, iy = ix+1, iz = ix+2;
          home[ix] = homeA[ix] + (homeB[ix] - homeA[ix]) * et;
          home[iy] = homeA[iy] + (homeB[iy] - homeA[iy]) * et;
          home[iz] = homeA[iz] + (homeB[iz] - homeA[iz]) * et;
          lum[i]   = lumA[i]   + (lumB[i]   - lumA[i])   * et;
        }
        lumAttr.needsUpdate = true;
        if (transT >= 1) isTransiting = false;
      }

      /* Physics — spring restore + circular cursor push */
      const cx = cursorWorld.x, cy = cursorWorld.y;
      let maxSpd = 0;

      for (let i = 0; i < DOT_COUNT; i++) {
        const ix = i*3, iy = ix+1, iz = ix+2;

        /* Spring toward home */
        let vx = vel[ix] + (home[ix] - live[ix]) * SPRING_K;
        let vy = vel[iy] + (home[iy] - live[iy]) * SPRING_K;
        let vz = vel[iz] + (home[iz] - live[iz]) * SPRING_K;

        /* Circular push — smoothstep falloff, same math as portrait */
        if (cursorActive) {
          const dx = live[ix] - cx;
          const dy = live[iy] - cy;
          const d  = Math.sqrt(dx*dx + dy*dy) + 1e-5;
          // sdf: negative inside push zone, +PUSH_FADE at outer edge
          const sdf = d - PUSH_RADIUS;
          if (sdf < PUSH_FADE) {
            const t  = sdf <= 0 ? 0 : sdf / PUSH_FADE;
            const f  = (1 - t*t*(3 - 2*t)) * PUSH_FORCE; // smoothstep, portrait-identical
            vx += (dx/d)*f; vy += (dy/d)*f; vz += f * PUSH_LIFT;
          }
        }

        vx *= DAMPING; vy *= DAMPING; vz *= DAMPING;
        if (vx >  MAX_SPD) vx =  MAX_SPD; else if (vx < -MAX_SPD) vx = -MAX_SPD;
        if (vy >  MAX_SPD) vy =  MAX_SPD; else if (vy < -MAX_SPD) vy = -MAX_SPD;
        if (vz >  MAX_SPD) vz =  MAX_SPD; else if (vz < -MAX_SPD) vz = -MAX_SPD;

        vel[ix] = vx; vel[iy] = vy; vel[iz] = vz;
        live[ix] += vx; live[iy] += vy; live[iz] += vz;
        const s = Math.abs(vx) + Math.abs(vy) + Math.abs(vz);
        if (s > maxSpd) maxSpd = s;
      }

      posAttr.needsUpdate = true;
      renderer.render(scene, camera);

      const alphaSettled = Math.abs(uniforms.uTargetAlpha.value - uniforms.uAlpha.value) < 0.002;
      const atRest = !isTransiting && !cursorActive && maxSpd < 1e-4 && alphaSettled;
      settledFrames = atRest ? settledFrames + 1 : 0;
      const hidden = alphaSettled && uniforms.uTargetAlpha.value === 0;
      if (onScreen && !hidden && settledFrames < 30) {
        rafId = requestAnimationFrame(tick);
      }
    }

    window.addEventListener('pointermove', () => {
      if (cursorActive || cursorWasActive) wake();
      cursorWasActive = cursorActive;
    }, { passive: true });

    /* ---- public API ------------------------------------------------ */
    window.DotsStory = {
      setChapter(idx) {
        if (idx === activeIdx) return;
        activeIdx = idx;

        if (idx + 1 < SOURCES.length) loadChapter(idx + 1);

        if (!SOURCES[idx]) {
          uniforms.uTargetAlpha.value = 0;
          artWrap.classList.remove('visible');
          wake();
          return;
        }

        uniforms.uTargetAlpha.value = 1.0;
        artWrap.classList.add('visible');
        resize();
        loadChapter(idx);
        startTransition(idx);
      },

      show() { uniforms.uTargetAlpha.value = 1.0; artWrap.classList.add('visible'); wake(); },
      hide() { uniforms.uTargetAlpha.value = 0;   artWrap.classList.remove('visible'); wake(); },

      /* Fly all particles to projected globe-dot screen positions, then fade out.
         screenPositions: [{x, y}] in viewport px.  artRect: artWrap.getBoundingClientRect(). */
      transitionToGlobe(screenPositions, artRect) {
        // Snapshot current live homes as start of transition
        homeA.set(home);
        lumA.set(lum);
        // Mark as no longer on a chapter so scrolling back triggers setChapter fresh
        activeIdx = -1;

        // Map screen → story-canvas world space using the existing camera
        const worldPos = [];
        const tmp = new THREE.Vector3();
        if (screenPositions && screenPositions.length && artRect && artRect.width) {
          screenPositions.forEach(p => {
            const ndcX =  ((p.x - artRect.left) / artRect.width)  * 2 - 1;
            const ndcY = -((p.y - artRect.top)  / artRect.height) * 2 + 1;
            tmp.set(ndcX, ndcY, 0.5).unproject(camera);
            const dir = new THREE.Vector3().subVectors(tmp, camera.position).normalize();
            const t   = -camera.position.z / dir.z;
            worldPos.push({
              x: camera.position.x + dir.x * t,
              y: camera.position.y + dir.y * t,
            });
          });
        }

        if (!worldPos.length) {
          // Fallback: scatter dots radially outward (they fly "into the world")
          for (let i = 0; i < DOT_COUNT; i++) {
            const dx = homeA[i*3] || (Math.random() - 0.5);
            const dy = homeA[i*3+1] || (Math.random() - 0.5);
            const d  = Math.sqrt(dx*dx + dy*dy) || 1;
            const r  = 7 + Math.random() * 5;
            homeB[i*3]   = (dx/d) * r;
            homeB[i*3+1] = (dy/d) * r;
            homeB[i*3+2] = (Math.random() - 0.5) * 3;
            lumB[i] = 0;
          }
        } else {
          // Assign each particle a random globe-dot target with gentle jitter
          const n = worldPos.length;
          const jitter = 0.22;
          for (let i = 0; i < DOT_COUNT; i++) {
            const p = worldPos[Math.floor(Math.random() * n)];
            homeB[i*3]   = p.x + (Math.random() - 0.5) * jitter;
            homeB[i*3+1] = p.y + (Math.random() - 0.5) * jitter;
            homeB[i*3+2] = (Math.random() - 0.5) * 0.4;
            lumB[i] = 0; // dim as they fly to globe
          }
        }

        // Slower, cinematic transition for the finale
        transDur = 2.2;
        transT = 0;
        isTransiting = true;

        // Fade canvas out simultaneously — transparent canvas lets globe show through
        uniforms.uTargetAlpha.value = 0;
        wake();
      },
    };
  }

  /* ================================================================== *
   *  Image → particle data                                            *
   * ================================================================== */
  function buildChapterData(image) {
    const iw     = image.naturalWidth  || image.width  || 1;
    const ih     = image.naturalHeight || image.height || 1;
    const planeH = PLANE_W / (iw / ih);

    const samples   = sampleBrightPixels(image);
    const positions = new Float32Array(DOT_COUNT * 3);
    const lums      = new Float32Array(DOT_COUNT);

    for (let i = 0; i < samples.length; i++) {
      const { nx, ny, lum } = samples[i];
      positions[i*3]   = (nx - 0.5) * PLANE_W;
      positions[i*3+1] = (0.5 - ny) * planeH;
      positions[i*3+2] = (lum - 0.5) * DEPTH_PUSH;
      lums[i] = lum;
    }
    return { positions, lums };
  }

  function sampleBrightPixels(image) {
    const w  = image.naturalWidth  || image.width  || 1;
    const h  = image.naturalHeight || image.height || 1;
    const sc = Math.min(1, 640 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * sc));
    const ch = Math.max(1, Math.round(h * sc));

    const c   = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, cw, ch);

    let data;
    try   { data = ctx.getImageData(0, 0, cw, ch).data; }
    catch (e) { console.error('[dots-story] getImageData failed:', e); return []; }

    const candidates = [];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i   = (y * cw + x) * 4;
        const val = (0.299*data[i] + 0.587*data[i+1] + 0.114*data[i+2]) / 255;
        if (val >= LUMA_THRESH) candidates.push({ nx: x/(cw-1), ny: y/(ch-1), lum: val });
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = candidates[i]; candidates[i] = candidates[j]; candidates[j] = t;
    }
    return candidates.slice(0, DOT_COUNT);
  }

})();
