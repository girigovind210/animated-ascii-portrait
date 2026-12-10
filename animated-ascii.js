/*
 * Animated ASCII Portrait
 * ---------------------
 * Turns a photo into ASCII characters on a <canvas> and brings it to life in a
 * cinematic full-window scene: a camera pull-back reveal, breathing, swaying hair,
 * blinking eyes that follow your cursor, a drifting ASCII backdrop with a beam
 * of light, film grain, a soft spotlight under the cursor, and click ripples.
 *
 * Plain JavaScript, no libraries, no build step. MIT licensed.
 */
(() => {
  "use strict";

  // ---------- Settings you can tweak ----------
  // Light → dense. Plain keyboard characters, sorted by how much "ink" they use.
  const RAMP = "  .:-~=+*?!7%8@0";   // a space means "leave this spot black"
  const BG_RAMP = " .,:;~-";           // characters for the drifting backdrop
  const SCRAMBLE = "!<>-_\\/[]{}=+*^?#%@$&01";
  const FONT = "'Courier New', ui-monospace, Menlo, monospace";
  const CHAR_ASPECT = 0.6;             // monospace glyph width ÷ height
  const CHAR_SIZE = 9.5;               // character height in px: smaller = more detail
  const REVEAL_SECONDS = 3.4;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const canvas = document.getElementById("portrait");
  const ctx = canvas.getContext("2d");

  let settings = window.PORTRAIT_SETTINGS || {};
  let theme = localStorage.getItem("ascii-theme") || "dark"; // "dark" | "paper"
  let image = null;
  let cells = [];        // every visible character of the portrait
  let grid = [];         // grid[row][col] -> cell or null
  let eyes = [];
  let cols = 0, rows = 0, cellW = 0, cellH = 0, offsetX = 0, offsetY = 0;
  let stage = { x: 0, y: 0, w: 0, h: 0 };   // the scene area (the whole window)
  let bg = { cols: 0, rows: 0, w: 0, h: 0, skip: null };
  let mouseRadius = 180;
  let grain = null;
  let startTime = performance.now();
  let debug = false;
  let sharedMode = false;

  const defaultExtras = Object.assign({
    caption: "🎂 Happy Birthday! 🎉✨",
    captionStyle: "gold",
    captionFont: "editorial",
    captionPos: "bottom",
    emojisEnabled: true,
    songId: "birthday",
    customAudioUrl: "",
  }, window.PORTRAIT_EXTRAS || {});

  let extras = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem("ascii-extras") || "null");
      return saved ? Object.assign({}, defaultExtras, saved) : Object.assign({}, defaultExtras);
    } catch (_) {
      return Object.assign({}, defaultExtras);
    }
  })();

  const saveExtras = () => {
    if (sharedMode) return;
    try { localStorage.setItem("ascii-extras", JSON.stringify(extras)); } catch (_) {}
  };

  // Floating emoji / sparkle particles for celebrations
  const emojiParticles = Array.from({ length: 24 }, (_, i) => ({
    x: (i % 2 === 0 ? 0.04 + Math.random() * 0.22 : 0.74 + Math.random() * 0.22),
    y: Math.random(),
    speed: 0.035 + Math.random() * 0.055,
    sway: 0.8 + Math.random() * 1.4,
    phase: Math.random() * 6.283,
    size: 16 + Math.random() * 14,
    sparkle: i % 3 === 0,
    idx: i,
  }));

  // Mouse: raw position, a smoothed position that glides after it, and a 0..1
  // "presence" that fades in and out so the effect never pops.
  const mouse = { x: 0, y: 0, sx: 0, sy: 0, active: false, presence: 0 };
  const gaze = { x: 0, y: 0 };
  const ripples = [];
  const dust = Array.from({ length: 90 }, () => ({
    x: Math.random(), y: Math.random(), s: 0.2 + Math.random() * 0.8, p: Math.random() * 6.28,
  }));

  // ---------- Helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const hash = (a, b, c = 0) => {
    const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // Is point (x, y) inside the polygon [[x, y], ...]?
  const pointInPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  // ---------- Layout: the portrait framed inside the window ----------
  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stage = { x: 0, y: 0, w: W, h: H };
    if (!image) return;

    // The scene fills the whole window: no bars or frame, the backdrop runs edge to edge.
    stage = { x: 0, y: 0, w: W, h: H };

    // Portrait fills the frame height and runs off the bottom edge, like a film close-up.
    const imgAspect = image.width / image.height;
    const portraitH = W >= H ? stage.h * (imgAspect > 1 ? 1.0 : 1.1) : Math.min(stage.h * 0.9, (stage.w * 0.96) / imgAspect);
    rows = clamp(Math.round(portraitH / CHAR_SIZE), 40, 130);   // chunky but detailed characters
    cols = Math.round((rows * imgAspect) / CHAR_ASPECT);
    cellH = portraitH / rows; cellW = cellH * CHAR_ASPECT;
    offsetX = stage.x + (stage.w - cols * cellW) / 2;
    offsetY = W >= H ? stage.y + stage.h * 0.04 : stage.y + (stage.h - rows * cellH) / 2;
    mouseRadius = Math.max(100, stage.h * 0.16);

    // Shrink the photo to one pixel per character and read the pixels.
    const off = document.createElement("canvas");
    off.width = cols; off.height = rows;
    const octx = off.getContext("2d", { willReadFrequently: true });
    octx.imageSmoothingQuality = "high";
    octx.drawImage(image, 0, 0, cols, rows);
    const px = octx.getImageData(0, 0, cols, rows).data;
    const lumAt = (c, r) => {
      const j = (clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)) * 4;
      return (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
    };
    const localMean = (c, r) => {
      let sum = 0, n = 0;
      for (let y = r - 2; y <= r + 2; y++) for (let x = c - 4; x <= c + 4; x++) { sum += lumAt(x, y); n++; }
      return sum / n;
    };

    // Background = transparent pixels, plus near-white pixels connected to the
    // photo's border (flood fill), so plain white backdrops disappear too.
    const isBackdrop = (c, r) => {
      const j = (r * cols + c) * 4;
      if (px[j + 3] < 200) return true;
      const sat = Math.max(px[j], px[j + 1], px[j + 2]) - Math.min(px[j], px[j + 1], px[j + 2]);
      return lumAt(c, r) > 0.8 && sat < 30;
    };
    const bgMask = new Uint8Array(cols * rows);
    const stack = [];
    for (let c = 0; c < cols; c++) stack.push(c, 0, c, rows - 1);
    for (let r = 0; r < rows; r++) stack.push(0, r, cols - 1, r);
    while (stack.length) {
      const r = stack.pop(), c = stack.pop();
      if (c < 0 || r < 0 || c >= cols || r >= rows || bgMask[r * cols + c] || !isBackdrop(c, r)) continue;
      bgMask[r * cols + c] = 1;
      stack.push(c + 1, r, c - 1, r, c, r + 1, c, r - 1);
    }
    const bgAt = (c, r) => c < 0 || r < 0 || c >= cols || r >= rows ? r < rows : bgMask[r * cols + c];

    const hand = settings.hand && settings.hand.length > 2 ? settings.hand : null;
    const fingers = (settings.fingers || []).map((line) => line.map(([x, y]) => [x * cols, y * rows]));
    // Distance from cell (c, r) to a finger line, plus position along it (0..1).
    const distToLine = (c, r, pts) => {
      let best = 1e9, bestU = 0, total = 0, run = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
        const k = clamp(((c - ax) * dx + (r - ay) * dy) / len2, 0, 1);
        const d = Math.hypot((ax + dx * k - c) * CHAR_ASPECT, ay + dy * k - r);
        if (d < best) { best = d; bestU = (run + k * len) / total; }
        run += len;
      }
      return [best, bestU];
    };

    const face = settings.face || { x: 0.5, y: 0.35, w: 0.22, h: 0.28 };
    const fcx = face.x * cols, fcy = face.y * rows;
    cells = []; grid = Array.from({ length: rows }, () => new Array(cols).fill(null));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 4;
        // Skip the background, and trim one cell off its edge to remove halos.
        if (bgAt(c, r) || bgAt(c - 1, r) || bgAt(c + 1, r) || bgAt(c, r - 1) || bgAt(c, r + 1)) continue;
        const R = px[i], G = px[i + 1], B = px[i + 2];
        // Brightness, with local contrast boosted so hair strands and features pop.
        const base = lumAt(c, r);
        const detail = base - localMean(c, r);
        const inHand = hand && pointInPoly(c / cols, r / rows, hand);
        const lum = clamp(base + detail * 1.6, 0, 1);

        const cell = { c, r, R, G, B, lum };
        // Face oval distance (1 = on the edge). Hair = darker cells outside the face.
        const fd = Math.hypot((c - fcx) / (face.w * cols), (r - fcy) / (face.h * rows));
        const onBody = (settings.body || []).some((poly) => pointInPoly(c / cols, r / rows, poly));
        cell.hair = fd > 1 && lum < 0.33 && !onBody ? clamp((fd - 1) * 1.4, 0, 1) * smooth(fcy - face.h * rows, rows * 0.7, r) : 0;
        cell.body = r / rows;   // 0 at the top → 1 at the bottom (used for breathing)
        // Reveal from the face outwards, with a little randomness.
        cell.delay = 0.4 + clamp(fd / 3.2, 0, 1) * (REVEAL_SECONDS - 1.2) + hash(c, r) * 0.6;
        cell.seed = hash(r, c, 7);
        if (inHand && fingers.length) {
          // Find the nearest finger line (distance in character heights) and how far along it we are.
          let d1 = 1e9, d2 = 1e9, best = -1, along = 0;
          fingers.forEach((line, fi) => {
            const [d, u] = distToLine(c, r, line);
            if (d < d1) { d2 = d1; d1 = d; best = fi; along = u; } else if (d < d2) d2 = d;
          });
          if (d1 < 2.2) {
            cell.finger = best;                 // which finger (0 = index)
            cell.along = along;                 // 0 at the knuckle → 1 at the tip
            cell.crease = d2 - d1 < 0.6;        // halfway between two fingers = the gap
            cell.core = d1 < 0.7;               // the middle of the finger
          }
        }
        if (cell.hair) {
          // Split hair into thin strands that follow the hair's gentle curve.
          // Every strand gets its own speed, swing and timing so they move independently.
          const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
          cell.sPhase = hash(strand, 1) * 6.283;
          cell.sSpeed = 0.6 + hash(strand, 2) * 0.8;
          // Only some strands catch the wind: about 1 in 4, plus loose strands at the outer
          // edge on the windward side. The rest stay almost still, like real hair.
          // (worked out below, once we know which cells are at the edge)
          cell.strand = strand;
          cell.windSide = smooth(face.x - 0.05, face.x + 0.3, c / cols);   // 0 = sheltered side
        }
        cells.push(cell);
        grid[r][c] = cell;
      }
    }

    // Backdrop grid: bigger, faint characters. Skip spots hidden behind the portrait.
    bg.h = cellH * 2; bg.w = bg.h * CHAR_ASPECT;
    bg.cols = Math.ceil(stage.w / bg.w); bg.rows = Math.ceil(stage.h / bg.h);
    bg.skip = new Uint8Array(bg.cols * bg.rows);
    for (let r = 0; r < bg.rows; r++) for (let c = 0; c < bg.cols; c++) {
      const gc = Math.floor((stage.x + (c + 0.5) * bg.w - offsetX) / cellW);
      const gr = Math.floor((stage.y + (r + 0.5) * bg.h - offsetY) / cellH);
      if (grid[gr] && grid[gr][gc]) bg.skip[r * bg.cols + c] = 1;
    }

    // Stretch the tones so the darkest 3% and brightest 3% use the full ramp.
    const sorted = cells.map((k) => k.lum).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.03)] || 0, hi = sorted[Math.floor(sorted.length * 0.97)] || 1;
    for (const k of cells) if (!k.hand) k.lum = clamp((k.lum - lo) / (hi - lo || 1), 0, 1);

    // Feather: how many cells each character is from the background (or the photo's edge).
    // Characters near the edge fade out, so the portrait melts into the backdrop.
    const FEATHER = Math.round(60 / cellH);   // ~60px soft edge, whatever the character size
    const dist = new Float32Array(cols * rows).fill(FEATHER);
    const queue = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (bgMask[i]) { dist[i] = 0; queue.push(i); }
      else {
        const edge = Math.min(c + 1, cols - c, r + 1, rows - r);   // distance to the photo's border
        if (edge < FEATHER) { dist[i] = edge; queue.push(i); }
      }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], c = i % cols, r = (i / cols) | 0, d = dist[i] + 1;
      if (d >= FEATHER) continue;
      for (const j of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, r > 0 ? i - cols : -1, r < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && dist[j] > d) { dist[j] = d; queue.push(j); }
      }
    }
    for (const k of cells) {
      const f = smooth(0, FEATHER, dist[k.r * cols + k.c]);
      k.fade = f;
      if (k.hair) {
        const loose = f < 0.9;
        const active = hash(k.strand, 4) > 0.75 || (loose && hash(k.strand, 5) > 0.4);
        k.sAmp = active ? (0.6 + hash(k.strand, 3) * 0.9) * (0.3 + 0.7 * k.windSide) : 0.08;
      }
    }

    addFlyaways();
    applyTheme();
    buildEyes();
  }

  // Flyaway hairs: thin strands that reach out over the photo's white background.
  // They are only a pixel or two wide, so we look at the photo in finer detail (4×4 samples
  // per character), measure how much of each background spot is covered by dark hair, and
  // work out which way the strand runs so it can be drawn as - / | \ .
  function addFlyaways() {
    const SUB = 4, w = cols * SUB, h = rows * SUB;
    const hi = document.createElement("canvas");
    hi.width = w; hi.height = h;
    const hctx = hi.getContext("2d", { willReadFrequently: true });
    hctx.drawImage(image, 0, 0, w, h);
    const d = hctx.getImageData(0, 0, w, h).data;
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const j = i * 4;
      if (d[j + 3] < 128) continue;
      if ((0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255 < 0.8) dark[i] = 1;
    }
    const face = settings.face || { x: 0.5 };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c]) continue;   // already a normal character
        // Skip spots touching the hair's solid edge, otherwise the edge itself would be traced
        // as an outline. Real flyaways reach further out than that.
        let touching = false;
        for (let y = r - 1; y <= r + 1 && !touching; y++) for (let x = c - 1; x <= c + 1; x++) if (grid[y]?.[x]) { touching = true; break; }
        if (touching) continue;
        // How much of this spot is hair, and the average hair colour.
        let n = 0, R = 0, G = 0, B = 0;
        for (let y = r * SUB; y < (r + 1) * SUB; y++) for (let x = c * SUB; x < (c + 1) * SUB; x++) {
          const i = y * w + x;
          if (dark[i]) { n++; R += d[i * 4]; G += d[i * 4 + 1]; B += d[i * 4 + 2]; }
        }
        const cover = n / (SUB * SUB);
        if (cover < 0.06 || cover > 0.55) continue;   // thin strands only, not solid hair
        // Direction of the strand: spread of dark samples in a 3×3-character window.
        let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        for (let y = (r - 1) * SUB; y < (r + 2) * SUB; y++) for (let x = (c - 1) * SUB; x < (c + 2) * SUB; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h || !dark[y * w + x]) continue;
          const X = x * CHAR_ASPECT, Y = y;   // undo the narrow character shape
          m++; sx += X; sy += Y; sxx += X * X; syy += Y * Y; sxy += X * Y;
        }
        const mx = sx / m, my = sy / m;
        const cxx = sxx / m - mx * mx, cyy = syy / m - my * my, cxy = sxy / m - mx * my;
        const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);           // strand direction
        const spread = Math.sqrt((cxx - cyy) ** 2 + 4 * cxy * cxy) / (cxx + cyy + 1e-6);
        let ch = "~";
        if (spread > 0.35) {
          const a = ((angle % Math.PI) + Math.PI) % Math.PI;          // 0..π, y points down
          ch = a < Math.PI / 8 || a > (7 * Math.PI) / 8 ? "-" : a < (3 * Math.PI) / 8 ? "\\" : a < (5 * Math.PI) / 8 ? "|" : "/";
        }
        const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
        cells.push({
          c, r, R: R / n, G: G / n, B: B / n, lum: 0.3, wisp: ch,
          fade: clamp(cover * 2.2, 0.25, 0.85),          // thin strands are faint
          hair: 1, strand, body: r / rows,
          sPhase: hash(strand, 1) * 6.283, sSpeed: 0.6 + hash(strand, 2) * 0.8,
          // Flyaways always catch the wind, more on the windward side.
          sAmp: (0.7 + hash(strand, 3) * 0.8) * (0.4 + 0.6 * smooth(face.x - 0.05, face.x + 0.3, c / cols)),
          delay: 0.4 + (REVEAL_SECONDS - 1.2) + hash(c, r) * 0.6, seed: hash(r, c, 7),
        });
      }
    }
  }

  // Character + colour for every cell depend on the theme.
  function applyTheme() {
    document.body.dataset.theme = theme;
    for (const cell of cells) {
      const { lum, R, G, B } = cell;
      // High contrast: shadows thin out, skin and highlights become bright solid glyphs.
      const n = clamp(((theme === "dark" ? lum : 1 - lum) - 0.03) / 0.93, 0, 1);
      // Dark hair still gets light strokes; edge characters get lighter so the outline dissolves.
      const ink = (0.24 + 0.76 * Math.pow(n, 0.68)) * (0.55 + 0.45 * cell.fade);
      cell.ink = ink;
      cell.ch = cell.wisp || RAMP[clamp(Math.round(ink * (RAMP.length - 1)), 0, RAMP.length - 1)];

      // Colour: the photo's own colour, a little more saturated, at the brightness of the tone.
      const grey = (R + G + B) / 3, sat = 1.4;
      let r = grey + (R - grey) * sat, g = grey + (G - grey) * sat, b = grey + (B - grey) * sat;
      const m = Math.max(r, g, b, 1);
      const value = theme === "dark" ? 155 + ink * 100 : 110 - ink * 100;
      r = clamp((r / m) * value, 0, 255) | 0; g = clamp((g / m) * value, 0, 255) | 0; b = clamp((b / m) * value, 0, 255) | 0;
      cell.color = `rgb(${r},${g},${b})`;
    }
    // Film grain texture, made once.
    grain = document.createElement("canvas");
    grain.width = grain.height = 160;
    const g = grain.getContext("2d");
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grain = ctx.createPattern(grain, "repeat");
  }

  // Collect the cells inside each eye so we can blink and move the pupils.
  function buildEyes() {
    eyes = (settings.eyes || []).map((e) => {
      const cx = e.x * cols, cy = e.y * rows, rx = (e.w * cols) / 2, ry = Math.max((e.h * rows) / 2, 1.5);
      const list = [];
      for (let r = Math.floor(cy - ry); r <= Math.ceil(cy + ry); r++) {
        for (let c = Math.floor(cx - rx); c <= Math.ceil(cx + rx); c++) {
          const cell = grid[r] && grid[r][c];
          if (!cell) continue;
          const u = (c - cx) / rx, v = (r - cy) / ry;
          if (u * u + v * v <= 1) { cell.eye = { u, v }; list.push(cell); }
        }
      }
      // Eyelid colour = skin just above the eye.
      const lid = grid[Math.round(cy - ry - 1.5)]?.[Math.round(cx)] || list[0];
      for (const cell of list) cell.eye.lid = lid;
      return { cells: list, cx, cy, rx, ry };
    });
  }

  // 0 = open, 1 = closed. Blinks every few seconds, sometimes twice.
  function blinkAmount(t) {
    const period = 4.2;
    const n = Math.floor(t / period);
    const local = t - n * period - hash(n, 3) * 1.5;
    const one = (x) => (x > 0 && x < 0.22 ? Math.sin((x / 0.22) * Math.PI) : 0);
    return Math.max(one(local), hash(n, 9) > 0.7 ? one(local - 0.3) : 0);
  }

  // ---------- Draw one frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    const W = window.innerWidth, H = window.innerHeight;
    const t = (now - startTime) / 1000;
    const motion = calib && !calib.done ? 0 : reduceMotion ? 0.2 : 1;   // hold still during set-up
    const dark = theme === "dark";
    const S = stage;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(S.x, S.y, S.w, S.h); ctx.clip();
    ctx.fillStyle = dark ? "#050505" : "#f2f2f2";
    ctx.fillRect(S.x, S.y, S.w, S.h);
    if (!cells.length) { ctx.restore(); return; }

    // Smooth mouse: glide toward the pointer, fade in/out.
    mouse.sx += (mouse.x - mouse.sx) * 0.14;
    mouse.sy += (mouse.y - mouse.sy) * 0.14;
    mouse.presence += ((mouse.active ? 1 : 0) - mouse.presence) * 0.06;

    drawBackdrop(t, motion, dark);

    // Camera: starts close on the eyes and pulls back during the reveal,
    // then keeps a slow drift and gentle push-in.
    const face = settings.face || { x: 0.5, y: 0.35 };
    const eyeY = eyes.length ? eyes[0].cy / rows : face.y;
    const intro = easeOut(t / (REVEAL_SECONDS + 1.6));
    const fx = offsetX + face.x * cols * cellW;
    const fy = offsetY + (eyeY + (face.y - eyeY) * intro) * rows * cellH;
    const zoom = (1 + (1 - intro) * 0.9 * motion) *
                 (1 + motion * 0.05 * smooth(REVEAL_SECONDS, REVEAL_SECONDS + 5, t) * (0.5 - 0.5 * Math.cos(t * 0.14)));
    const driftX = Math.sin(t * 0.21) * 8 * motion, driftY = Math.cos(t * 0.17) * 5 * motion;
    const breathe = Math.sin(t * 1.25) * motion;  // ~12 breaths a minute
    ctx.save();
    ctx.translate(fx + driftX, fy + driftY);
    ctx.scale(zoom, zoom);
    ctx.translate(-fx, -fy);

    // Screen → portrait space (so the cursor lines up even while zoomed).
    const toWorld = (sx, sy) => [(sx - fx - driftX) / zoom + fx, (sy - fy - driftY) / zoom + fy];
    const [mx, my] = toWorld(mouse.sx, mouse.sy);
    const R = mouseRadius / zoom, pres = mouse.presence;

    // Soft spotlight under the cursor.
    if (pres > 0.01) {
      const spot = ctx.createRadialGradient(mx, my, 0, mx, my, R * 1.3);
      spot.addColorStop(0, dark ? `rgba(255,255,255,${0.12 * pres})` : `rgba(255,255,255,${0.5 * pres})`);
      spot.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = spot;
      ctx.fillRect(mx - R * 1.3, my - R * 1.3, R * 2.6, R * 2.6);
    }

    // Eyes follow the cursor (or wander when idle).
    const eyeMidX = offsetX + (eyes.length ? eyes.reduce((s, e) => s + e.cx, 0) / eyes.length : 0) * cellW;
    const eyeMidY = offsetY + (eyes.length ? eyes[0].cy : 0) * cellH;
    const wanderX = Math.sin(t * 0.4) * 0.4, wanderY = Math.sin(t * 0.3) * 0.2;
    const targetX = wanderX + (clamp((mx - eyeMidX) / 300, -1, 1) - wanderX) * pres;
    const targetY = wanderY + (clamp((my - eyeMidY) / 300, -1, 1) - wanderY) * pres;
    gaze.x += (targetX - gaze.x) * 0.08; gaze.y += (targetY - gaze.y) * 0.08;
    const blink = blinkAmount(t);
    const wind = settings.wind || { x: 1, y: 0 };
    const chestX = offsetX + cols * cellW * 0.5;

    for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t > 2.5) ripples.splice(i, 1);
    const rippleWorld = ripples.map((rp) => { const [x, y] = toWorld(rp.x, rp.y); return { x, y, age: t - rp.t }; });

    ctx.font = `bold ${cellH * 1.1}px ${FONT}`;
    ctx.textBaseline = "top";
    let lastStyle = "";
    const glowing = [];   // characters to re-draw with a light overlay

    for (const cell of cells) {
      // Reveal: characters scramble, then settle into place.
      const p = (t - cell.delay) / 0.7;
      if (p <= 0) continue;
      let ch = cell.ch, color = cell.color, alpha = cell.fade;
      if (p < 1) {
        alpha *= p;
        ch = SCRAMBLE[(Math.floor(t * 30 + cell.seed * 100)) % SCRAMBLE.length];
      }

      let x = offsetX + cell.c * cellW;
      let y = offsetY + cell.r * cellH;
      let glow = 0;

      // Shoulders rise and fall a little with each breath.
      // Breathing moves the whole lower body: the chest rises, widens slightly and settles,
      // and the shoulders sway a touch from side to side.
      const lower = smooth(0.45, 1, cell.body);
      y -= breathe * 3.2 * lower;
      x += (x - chestX) * 0.006 * breathe * lower + Math.sin(t * 0.55) * 1.6 * lower * motion;

      // Hair sways like it is caught in a soft breeze.
      // Hair: gusts push the strands that catch the wind in the wind's direction,
      // then they settle back. The push grows toward the tips.
      if (cell.hair) {
        const w = cell.hair * motion * cell.sAmp;
        const sp = cell.sSpeed, ph = cell.sPhase;
        const gust = Math.pow(0.5 + 0.5 * Math.sin(t * sp + ph - cell.r * 0.09), 2);   // 0..1
        const flutter = Math.sin(t * sp * 3.1 + cell.r * 0.35 + ph * 2) * 0.25;
        x += (wind.x * gust * 2.4 + flutter) * w * cellW;
        y += (wind.y * gust * 2.4) * w * cellH * 0.6;
      }

      // Fingers: a dark gap between them, a brighter core, and a glint that runs
      // from knuckle to fingertip, one finger after another.
      if (cell.finger !== undefined && p >= 1) {
        if (cell.crease) { ch = ":"; alpha *= 0.5; }
        else {
          if (cell.core) ch = "@";
          const wave = (t * 0.7 - cell.finger * 0.18) % 2.5;         // each finger a little later
          const glint = 1 - Math.abs(wave * 1.6 - cell.along) * 4;      // bright spot sliding along
          glow = Math.max(glow, cell.core ? 0.25 : 0.1, glint > 0 ? glint * 0.9 : 0);
        }
      }

      // Eyes: move pupils toward the gaze, close the lids when blinking.
      if (cell.eye && p >= 1) {
        const src = grid[cell.r - Math.round(gaze.y)]?.[cell.c - Math.round(gaze.x * 2)];
        if (src && src.eye && Math.abs(cell.eye.u) < 0.85) { ch = src.ch; color = src.color; }
        const lidLine = -1 + 2.2 * blink;   // lid moves from top (-1) to bottom
        if (cell.eye.v < lidLine - 0.35) { ch = cell.eye.lid.ch; color = cell.eye.lid.color; }
        else if (cell.eye.v < lidLine + 0.35 && blink > 0.05) { ch = "-"; color = dark ? "#2a2a2a" : "#111"; }
      }

      // Cursor: soft water-like ripples that keep rolling outward from the pointer.
      if (pres > 0.01) {
        const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
        if (d2 < R * R) {
          const d = Math.sqrt(d2) || 1;
          const f = Math.pow(1 - d2 / (R * R), 2) * pres;        // fades out toward the edge
          const wave = Math.sin(d * 0.09 - t * 6);               // rings moving outward
          const push = wave * f * 4.5 * motion;                  // small, subtle movement
          x += (dx / d) * push; y += (dy / d) * push;
          glow = Math.max(0, wave) * f * 0.6;                   // crests catch the light
        }
      }

      // Click ripples: an expanding ring that lifts and lights the characters.
      for (const rp of rippleWorld) {
        const radius = rp.age * 420;
        const rdx = x - rp.x, rdy = y - rp.y, rd = Math.hypot(rdx, rdy);
        const band = 1 - Math.abs(rd - radius) / 50;
        if (band > 0) {
          const k = band * band * (1 - rp.age / 2.5);
          x += (rdx / (rd || 1)) * k * 10; y += (rdy / (rd || 1)) * k * 10;
          glow = Math.max(glow, k);
        }
      }

      // Shimmer: a few random characters twinkle each moment.
      if (p >= 1 && hash(cell.c, cell.r, Math.floor(t * 4)) > 0.996) glow = Math.max(glow, 0.6);

      if (ch === " ") continue;
      if (color + alpha !== lastStyle) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha; lastStyle = color + alpha;
      }
      ctx.fillText(ch, x, y);
      if (glow > 0.03) glowing.push(ch, x, y, glow * cell.fade);
    }

    // Light overlay for glowing characters: fades smoothly with the glow amount.
    ctx.fillStyle = dark ? "#ffffff" : "#000000";
    for (let i = 0; i < glowing.length; i += 4) {
      ctx.globalAlpha = Math.min(1, glowing[i + 3] * 0.8);
      ctx.fillText(glowing[i], glowing[i + 1], glowing[i + 2]);
    }
    ctx.globalAlpha = 1;

    if (debug) {   // press D to check eye/face positions against the photo
      ctx.globalAlpha = 0.4;
      ctx.drawImage(image, offsetX, offsetY, cols * cellW, rows * cellH);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "lime"; ctx.lineWidth = 1;
      const f = settings.face || {};
      ctx.beginPath();
      ctx.ellipse(offsetX + f.x * cols * cellW, offsetY + f.y * rows * cellH, f.w * cols * cellW, f.h * rows * cellH, 0, 0, 6.29);
      for (const e of eyes) { ctx.moveTo(offsetX + (e.cx + e.rx) * cellW, offsetY + e.cy * cellH); ctx.ellipse(offsetX + e.cx * cellW, offsetY + e.cy * cellH, e.rx * cellW, e.ry * cellH, 0, 0, 6.29); }
      for (const poly of settings.body || []) {
        poly.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
        ctx.closePath();
      }
      for (const line of settings.fingers || []) {
        line.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
      }
      if (settings.hand) {
        settings.hand.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
        ctx.closePath();
      }
      ctx.stroke();
    }
    ctx.restore();

    const energy = window.AsciiMusic ? window.AsciiMusic.getEnergy() : 0;
    if (dark) drawBloom(W, H, energy);
    drawLens(t, dark);
    drawEmojiCelebration(t, motion, W, H, dark, energy);
    drawCaption(t, W, H, dark, energy);
    ctx.restore();
  }

  // Faint drifting ASCII "fog" behind the portrait, brighter inside a beam of light.
  function drawBackdrop(t, motion, dark) {
    const S = stage;
    ctx.font = `${bg.h * 0.95}px ${FONT}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = dark ? "rgb(200,200,200)" : "rgb(90,90,90)";
    const tm = t * motion;
    const fade = smooth(0, 1.5, t);
    for (let r = 0; r < bg.rows; r++) {
      for (let c = 0; c < bg.cols; c++) {
        if (bg.skip[r * bg.cols + c]) continue;
        // Layered waves = cheap smooth noise.
        const n = Math.sin(c * 0.09 + tm * 0.35) + Math.sin(r * 0.15 - tm * 0.25 + c * 0.03) +
                  Math.sin((c + r) * 0.05 + tm * 0.2);
        const v = (n + 3) / 6;                                   // 0..1
        // Diagonal beam from the top-left corner.
        const u = c / bg.cols, w = r / bg.rows;
        const beam = Math.exp(-Math.pow((u - 0.15 - w * 0.55) * 4.2, 2)) * (1 - w * 0.5);
        const level = v * (0.35 + beam * 0.9);
        if (level < 0.26) continue;
        ctx.globalAlpha = fade * clamp((level - 0.26) * (dark ? 0.9 : 0.6), 0, 0.45);
        ctx.fillText(BG_RAMP[clamp(Math.floor(level * BG_RAMP.length), 1, BG_RAMP.length - 1)], S.x + c * bg.w, S.y + r * bg.h);
      }
    }
    ctx.globalAlpha = 1;

    // Floating dust motes.
    ctx.fillStyle = dark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.2)";
    for (const d of dust) {
      const x = S.x + ((d.x + t * 0.004 * d.s) % 1) * S.w;
      const y = S.y + ((d.y - t * 0.006 * d.s + 1) % 1) * S.h + Math.sin(t * 0.5 + d.p) * 8;
      ctx.fillRect(x, y, d.s * 1.8, d.s * 1.8);
    }
  }

  // Glow: a blurred copy of the frame added on top, so the white characters bloom
  // like a bright screen. Done at low resolution so it stays fast.
  const bloom = document.createElement("canvas");
  const bctx = bloom.getContext("2d");
  function drawBloom(W, H, energy = 0) {
    const bw = Math.ceil(W / 3), bh = Math.ceil(H / 3);
    if (bloom.width !== bw || bloom.height !== bh) { bloom.width = bw; bloom.height = bh; }
    bctx.drawImage(canvas, 0, 0, bloom.width, bloom.height);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = (W < 600 ? 0.78 : 0.65) + energy * 0.22;
    ctx.filter = "blur(5px)";
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.restore();
  }

  // Finishing touches over the whole frame: vignette, film grain, fade from black.
  function drawLens(t, dark) {
    const S = stage, cx = S.x + S.w / 2, cy = S.y + S.h / 2;
    const r0 = Math.min(S.w, S.h) * 0.42;
    const r1 = Math.hypot(S.w, S.h) * 0.58;
    const vig = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, dark ? "rgba(0,0,0,0.52)" : "rgba(0,0,0,0.25)");
    ctx.fillStyle = vig;
    ctx.fillRect(S.x, S.y, S.w, S.h);

    if (grain) {
      ctx.save();
      ctx.globalAlpha = dark ? 0.05 : 0.06;
      ctx.globalCompositeOperation = "overlay";
      ctx.translate(Math.random() * 160, Math.random() * 160);
      ctx.fillStyle = grain;
      ctx.fillRect(S.x - 160, S.y - 160, S.w + 160, S.h + 160);
      ctx.restore();
    }

    const fadeIn = 1 - smooth(0, 1.2, t);
    if (fadeIn > 0) { ctx.fillStyle = `rgba(0,0,0,${fadeIn})`; ctx.fillRect(S.x, S.y, S.w, S.h); }
  }

  const CAPTION_THEMES = {
    gold:    { a: "#ffe8a3", b: "#ff9f68", glow: "rgba(255, 200, 95, 0.72)", border: "rgba(255, 215, 130, 0.42)" },
    pink:    { a: "#ffd1e8", b: "#ff5c93", glow: "rgba(255, 95, 155, 0.72)", border: "rgba(255, 130, 180, 0.42)" },
    cyan:    { a: "#c4f7ff", b: "#4dd9ff", glow: "rgba(75, 220, 255, 0.72)", border: "rgba(110, 230, 255, 0.42)" },
    rainbow: { a: "#ffd479", b: "#6ee7ff", glow: "rgba(255, 160, 220, 0.72)", border: "rgba(255, 200, 240, 0.42)" },
    white:   { a: "#ffffff", b: "#cfd3dc", glow: "rgba(255, 255, 255, 0.65)", border: "rgba(255, 255, 255, 0.36)" },
  };

  function drawRoundedRect(x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function splitGraphemes(str) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      return Array.from(seg.segment(str), (s) => s.segment);
    }
    return Array.from(str);
  }

  function extractCaptionEmojis(str) {
    try {
      const matches = str.match(/\p{Extended_Pictographic}/gu);
      if (matches && matches.length) return [...new Set(matches)];
    } catch (_) {}
    return ["🎂", "🎉", "✨", "🎈", "🥳"];
  }

  // Floating celebration emojis and starlight sparkles (pre-rendered sprites for 60fps smoothness)
  let emojiCacheKey = "";
  let emojiSprites = [];
  let sparkleSprite = null;

  function makeGlyphSprite(glyph, size, color, glowColor) {
    const pad = 16;
    const dim = Math.ceil(size + pad * 2);
    const c = document.createElement("canvas");
    c.width = dim * 2;
    c.height = dim * 2;
    const g = c.getContext("2d");
    g.scale(2, 2);
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (color) g.fillStyle = color;
    g.shadowColor = glowColor;
    g.shadowBlur = 10;
    g.font = color
      ? `${size}px "Segoe UI Symbol", sans-serif`
      : `${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    g.fillText(glyph, dim / 2, dim / 2);
    return { canvas: c, dim };
  }

  function ensureEmojiSprites() {
    const key = `${extras.caption || ""}|${extras.captionStyle || "gold"}`;
    if (key === emojiCacheKey && emojiSprites.length) return;
    emojiCacheKey = key;
    const palette = CAPTION_THEMES[extras.captionStyle] || CAPTION_THEMES.gold;
    const list = extractCaptionEmojis(extras.caption || "");
    emojiSprites = list.map((em) => makeGlyphSprite(em, 26, null, palette.glow));
    sparkleSprite = makeGlyphSprite("✦", 20, palette.a, palette.glow);
  }

  function drawEmojiCelebration(t, motion, W, H, dark, energy) {
    if (!extras.emojisEnabled) return;
    const appear = smooth(0.8, 2.2, t);
    if (appear <= 0.01) return;

    ensureEmojiSprites();
    const tm = t * (motion || 0.25);

    ctx.save();
    for (let i = 0; i < 16; i++) {
      const p = emojiParticles[i];
      const yProg = 1 - ((p.y + tm * p.speed) % 1);
      const x = p.x * W + Math.sin(tm * p.sway + p.phase) * 16;
      const y = yProg * (H * 0.92) + H * 0.04;
      const edgeFade = smooth(0, 0.14, yProg) * (1 - smooth(0.82, 1, yProg));
      const twinkle = 0.65 + 0.35 * Math.sin(t * 2.6 + p.phase);
      const scale = (p.size / 26) * (1 + energy * 0.14);

      ctx.globalAlpha = appear * edgeFade * twinkle * (p.sparkle ? 0.72 : 0.82);
      const sp = p.sparkle ? sparkleSprite : emojiSprites[p.idx % emojiSprites.length];
      if (!sp) continue;
      const drawDim = sp.dim * scale;
      ctx.drawImage(sp.canvas, x - drawDim / 2, y - drawDim / 2, drawDim, drawDim);
    }
    ctx.restore();
  }

  // Cached caption state so 60fps frames don't re-run Intl.Segmenter, measureText, or shadowBlur
  const CAPTION_FONTS = {
    editorial: (sz) => `italic 700 ${sz}px "Playfair Display", Georgia, "Times New Roman", serif`,
    script:    (sz) => `700 ${Math.round(sz * 1.15)}px "Dancing Script", "Brush Script MT", cursive`,
    royal:     (sz) => `700 ${Math.round(sz * 0.92)}px "Cinzel", Georgia, serif`,
    mono:      (sz) => `600 ${Math.round(sz * 0.9)}px "JetBrains Mono", "Courier New", monospace`,
  };
  const getCaptionFont = (sz) => (CAPTION_FONTS[extras.captionFont] || CAPTION_FONTS.editorial)(sz);
  let captionMetaKey = "";
  let captionMeta = { graphemes: [], boxW: 0, boxH: 0, fontSize: 14, padX: 13, textMaxW: 200 };
  let captionStaticKey = "";
  let captionStaticCanvas = null;
  let captionStaticW = 0;
  let captionStaticH = 0;

  if (document.fonts && document.fonts.load) {
    Promise.all([
      document.fonts.load('italic 700 15px "Playfair Display"'),
      document.fonts.load('700 17px "Dancing Script"'),
      document.fonts.load('700 14px "Cinzel"'),
      document.fonts.load('600 10px "JetBrains Mono"'),
    ]).then(() => {
      captionMetaKey = "";
      captionStaticKey = "";
    }).catch(() => {});
  }

  function ensureCaptionMeta(raw, W, H, eqSpace) {
    const fontSize = clamp(Math.round(Math.min(W * 0.02, H * 0.022)), 12, 16);
    const fontKey = extras.captionFont || "editorial";
    const key = `${raw}|${fontSize}|${fontKey}|${W}|${eqSpace}`;
    if (key === captionMetaKey) return captionMeta;
    captionMetaKey = key;
    const graphemes = splitGraphemes(raw);
    const maxBoxW = Math.min(W - 36, 520);
    ctx.save();
    ctx.font = getCaptionFont(fontSize);
    const metrics = ctx.measureText(raw);
    ctx.restore();
    const padX = clamp(fontSize * 0.9, 12, 16);
    const boxW = Math.min(maxBoxW, metrics.width + padX * 2 + eqSpace);
    const boxH = fontSize * 1.85;
    captionMeta = { graphemes, boxW, boxH, fontSize, padX, textMaxW: boxW - padX * 2 - eqSpace };
    return captionMeta;
  }

  function ensureCaptionStatic(raw, meta, dark, eqSpace) {
    const style = extras.captionStyle || "gold";
    const fontKey = extras.captionFont || "editorial";
    const key = `${raw}|${meta.boxW}|${meta.boxH}|${style}|${fontKey}|${dark ? 1 : 0}|${eqSpace}`;
    if (key === captionStaticKey && captionStaticCanvas) return captionStaticCanvas;
    captionStaticKey = key;

    const pad = 22;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.ceil(meta.boxW + pad * 2);
    const ch = Math.ceil(meta.boxH + pad * 2);
    if (!captionStaticCanvas) captionStaticCanvas = document.createElement("canvas");
    captionStaticCanvas.width = cw * dpr;
    captionStaticCanvas.height = ch * dpr;
    captionStaticW = cw;
    captionStaticH = ch;

    const cctx = captionStaticCanvas.getContext("2d");
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const themeCfg = CAPTION_THEMES[style] || CAPTION_THEMES.gold;
    const bx = pad, by = pad, bw = meta.boxW, bh = meta.boxH;

    // Pill backdrop + baked glow (paid only once!)
    const rad = Math.min(bh / 2, bw / 2);
    cctx.beginPath();
    cctx.moveTo(bx + rad, by);
    cctx.arcTo(bx + bw, by, bx + bw, by + bh, rad);
    cctx.arcTo(bx + bw, by + bh, bx, by + bh, rad);
    cctx.arcTo(bx, by + bh, bx, by, rad);
    cctx.arcTo(bx, by, bx + bw, by, rad);
    cctx.closePath();
    cctx.fillStyle = dark ? "rgba(10, 10, 16, 0.58)" : "rgba(255, 255, 255, 0.74)";
    cctx.fill();

    cctx.lineWidth = 1.25;
    cctx.strokeStyle = themeCfg.border;
    cctx.shadowColor = themeCfg.glow;
    cctx.shadowBlur = 18;
    cctx.stroke();

    const grad = cctx.createLinearGradient(bx, by, bx + bw, by);
    if (style === "rainbow") {
      grad.addColorStop(0, dark ? "#ffd479" : "#c45b00");
      grad.addColorStop(0.5, dark ? "#ff8fd8" : "#a81878");
      grad.addColorStop(1, dark ? "#6ee7ff" : "#0072a3");
    } else if (!dark) {
      grad.addColorStop(0, "#1c1c24");
      grad.addColorStop(1, "#3a2e46");
    } else {
      grad.addColorStop(0, themeCfg.a);
      grad.addColorStop(0.5, "#ffffff");
      grad.addColorStop(1, themeCfg.b);
    }

    cctx.font = getCaptionFont(meta.fontSize);
    cctx.textAlign = "center";
    cctx.textBaseline = "middle";
    cctx.fillStyle = grad;
    cctx.shadowColor = themeCfg.glow;
    cctx.shadowBlur = dark ? 14 : 3;
    cctx.fillText(raw, cw / 2 - eqSpace * 0.25, ch / 2 + 1, meta.textMaxW);

    return captionStaticCanvas;
  }

  // Cinematic glowing caption banner with ASCII-decode entrance & music-reactive pulse
  function drawCaption(t, W, H, dark, energy) {
    const raw = (extras.caption || "").trim();
    if (!raw) return;

    const appear = smooth(1.0, 2.1, t);
    if (appear <= 0.01) return;

    const playingMusic = window.AsciiMusic && window.AsciiMusic.isPlaying();
    const eqSpace = playingMusic ? 24 : 0;
    const meta = ensureCaptionMeta(raw, W, H, eqSpace);
    const themeCfg = CAPTION_THEMES[extras.captionStyle] || CAPTION_THEMES.gold;
    const isTop = extras.captionPos === "top";
    const slide = (1 - easeOut(appear)) * (isTop ? -14 : 14);
    const cx = W / 2;
    const cy = (isTop ? Math.max(66, H * 0.1) : H - Math.max(54, H * 0.085)) + slide;
    const bx = cx - meta.boxW / 2;
    const by = cy - meta.boxH / 2;

    const decodeProg = clamp((t - 1.0) / 1.4, 0, 1);

    ctx.save();
    ctx.globalAlpha = appear;

    if (decodeProg >= 1 && extras.captionStyle !== "rainbow") {
      // Fast single-blit cached glowing caption!
      const sprite = ensureCaptionStatic(raw, meta, dark, eqSpace);
      const pad = 22;
      ctx.drawImage(sprite, bx - pad, by - pad, captionStaticW, captionStaticH);
    } else {
      // Decoding animation or dynamic rainbow shimmer (zero shadowBlur for 60fps!)
      const graphemes = meta.graphemes;
      const shownCount = Math.max(1, Math.ceil(decodeProg * graphemes.length));
      let display = "";
      for (let i = 0; i < shownCount; i++) {
        const g = graphemes[i];
        if (i === shownCount - 1 && decodeProg < 1 && !/\s/.test(g) && g.length === 1) {
          display += SCRAMBLE[Math.floor(t * 24 + i) % SCRAMBLE.length];
        } else {
          display += g;
        }
      }

      drawRoundedRect(bx, by, meta.boxW, meta.boxH, meta.boxH / 2);
      ctx.fillStyle = dark ? "rgba(10, 10, 16, 0.58)" : "rgba(255, 255, 255, 0.74)";
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = themeCfg.border;
      ctx.stroke();

      const grad = ctx.createLinearGradient(bx, by, bx + meta.boxW, by);
      if (extras.captionStyle === "rainbow") {
        const shift = (t * 0.18) % 1;
        grad.addColorStop(0, `hsl(${(shift * 360) % 360}, 95%, ${dark ? 78 : 42}%)`);
        grad.addColorStop(0.5, `hsl(${(shift * 360 + 110) % 360}, 95%, ${dark ? 78 : 42}%)`);
        grad.addColorStop(1, `hsl(${(shift * 360 + 220) % 360}, 95%, ${dark ? 78 : 42}%)`);
      } else if (!dark) {
        grad.addColorStop(0, "#1c1c24");
        grad.addColorStop(1, "#3a2e46");
      } else {
        grad.addColorStop(0, themeCfg.a);
        grad.addColorStop(0.5, "#ffffff");
        grad.addColorStop(1, themeCfg.b);
      }

      ctx.font = getCaptionFont(meta.fontSize);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = grad;
      ctx.fillText(display, cx - eqSpace * 0.25, cy + 1, meta.textMaxW);
    }

    // Subtle music-reactive equalizer bars inside the right edge of the pill
    if (eqSpace > 0) {
      ctx.fillStyle = themeCfg.a;
      const ex = bx + meta.boxW - meta.padX * 0.85 - 12;
      for (let b = 0; b < 3; b++) {
        const barH = 4 + (0.35 + 0.65 * Math.abs(Math.sin(t * 7 + b * 1.4))) * (8 + energy * 10);
        ctx.fillRect(ex + b * 4.5, cy - barH / 2, 2.5, barH);
      }
    }

    ctx.restore();
  }

  // ---------- Loading photos ----------
  const topbar = document.getElementById("topbar");
  const studio = document.getElementById("studio");
  const giftOverlay = document.getElementById("gift-overlay");

  function load(src, newSettings) {
    const img = new Image();
    img.onload = () => {
      image = img;
      if (newSettings) settings = newSettings;
      startTime = performance.now();
      build();
      if (topbar) topbar.hidden = sharedMode;
      if (sharedMode && studio) studio.hidden = true;
    };
    img.src = src;
  }

  // ---------- Choosing a photo in the browser ----------
  // Nothing is uploaded anywhere: the photo is read and drawn right here on your computer.
  const welcome = document.getElementById("welcome");
  const toast = document.getElementById("toast");
  let toastTimer = null;
  const showToast = (html, autoHideMs = 0) => {
    clearTimeout(toastTimer);
    toast.innerHTML = html;
    toast.hidden = !html;
    if (html && autoHideMs > 0) {
      toastTimer = setTimeout(() => { if (!calib) showToast(""); }, autoHideMs);
    }
  };

  function loadFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      // A new photo: keep the wind/clothing defaults, but eyes and hand are unknown until set up.
      const base = window.PORTRAIT_SETTINGS || {};
      load(reader.result, { face: base.face || { x: 0.5, y: 0.42, w: 0.18, h: 0.28 }, wind: base.wind });
      if (welcome) welcome.hidden = true;
      showToast("Photo loaded! Customize Caption/Song in <b>✨ Customize</b>, or press <b>C</b> to calibrate eyes.", 7000);
    };
    reader.readAsDataURL(file);
  }
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });
  const picker = document.getElementById("picker");
  if (picker) picker.addEventListener("change", () => loadFile(picker.files[0]));
  const studioPicker = document.getElementById("studio-picker");
  if (studioPicker) studioPicker.addEventListener("change", () => loadFile(studioPicker.files[0]));

  // ---------- Studio Controls: Caption, Song, Presets ----------
  const PRESETS = {
    birthday: { caption: "🎂 Happy Birthday! 🎉✨", captionStyle: "gold", songId: "birthday", emojisEnabled: true },
    romantic: { caption: "❤️ Forever & Always 💕✨", captionStyle: "pink", songId: "romantic", emojisEnabled: true },
    wishes:   { caption: "🌟 Best Wishes & Good Vibes ✨", captionStyle: "cyan", songId: "ambient", emojisEnabled: true },
    legend:   { caption: "🔥 Pure Aura & Energy 🚀👑", captionStyle: "rainbow", songId: "party", emojisEnabled: true },
  };

  const inpCaption = document.getElementById("inp-caption");
  const selCaptionStyle = document.getElementById("sel-caption-style");
  const selCaptionFont = document.getElementById("sel-caption-font");
  const selCaptionPos = document.getElementById("sel-caption-pos");
  const chkEmojis = document.getElementById("chk-emojis");
  const selSong = document.getElementById("sel-song");
  const rngVolume = document.getElementById("rng-volume");
  const audioPicker = document.getElementById("audio-picker");
  const inpAudioUrl = document.getElementById("inp-audio-url");
  const audioUrlWrap = document.getElementById("audio-url-wrap");
  const customSongTag = document.getElementById("custom-song-tag");
  const btnMusic = document.getElementById("btn-music");
  const musicLabel = document.getElementById("music-label");
  const btnStudioPlay = document.getElementById("btn-studio-play");

  function syncMusicButton() {
    if (!window.AsciiMusic) return;
    const st = window.AsciiMusic.getState();
    if (btnMusic) btnMusic.classList.toggle("playing", st.playing);
    if (musicLabel) {
      if (st.trackId === "none") musicLabel.textContent = "Muted";
      else if (st.playing) musicLabel.textContent = "Playing";
      else musicLabel.textContent = "Play Music";
    }
    if (btnStudioPlay) btnStudioPlay.textContent = st.playing ? "⏸ Pause" : "▶ Play";
  }
  if (window.AsciiMusic) window.AsciiMusic.onChange(syncMusicButton);

  function syncStudioUI() {
    if (inpCaption) inpCaption.value = extras.caption || "";
    if (selCaptionStyle) selCaptionStyle.value = extras.captionStyle || "gold";
    if (selCaptionFont) selCaptionFont.value = extras.captionFont || "editorial";
    if (selCaptionPos) selCaptionPos.value = extras.captionPos || "bottom";
    if (chkEmojis) chkEmojis.checked = extras.emojisEnabled !== false;
    if (selSong) {
      if (extras.songId === "custom" && !selSong.querySelector('option[value="custom"]')) {
        const opt = document.createElement("option");
        opt.value = "custom";
        opt.textContent = "🎵 Custom Song";
        selSong.insertBefore(opt, selSong.lastElementChild);
      }
      selSong.value = extras.songId || "birthday";
    }
    if (window.AsciiMusic) {
      if (extras.songId === "custom" && extras.customAudioUrl) {
        window.AsciiMusic.setCustomAudio(extras.customAudioUrl, "Linked Song");
      } else if (extras.songId !== "custom") {
        window.AsciiMusic.setTrack(extras.songId, false);
      }
    }
    syncMusicButton();
  }

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = PRESETS[btn.dataset.preset];
      if (!p) return;
      const keepCustom = extras.songId === "custom" && (extras.customAudioUrl || (window.AsciiMusic && window.AsciiMusic.getState().customSrc));
      Object.assign(extras, p, keepCustom ? { songId: "custom" } : {});
      saveExtras();
      syncStudioUI();
      if (window.AsciiMusic && extras.songId !== "none") window.AsciiMusic.play();
      startTime = performance.now();
    });
  });

  if (inpCaption) inpCaption.addEventListener("input", () => { extras.caption = inpCaption.value; saveExtras(); });
  if (selCaptionStyle) selCaptionStyle.addEventListener("change", () => { extras.captionStyle = selCaptionStyle.value; saveExtras(); });
  if (selCaptionFont) selCaptionFont.addEventListener("change", () => { extras.captionFont = selCaptionFont.value; saveExtras(); });
  if (selCaptionPos) selCaptionPos.addEventListener("change", () => { extras.captionPos = selCaptionPos.value; saveExtras(); });
  if (chkEmojis) chkEmojis.addEventListener("change", () => { extras.emojisEnabled = chkEmojis.checked; saveExtras(); });

  const emojiBar = document.getElementById("emoji-bar");
  if (emojiBar && inpCaption) {
    emojiBar.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-em]");
      if (!btn) return;
      const em = btn.dataset.em;
      const pos = inpCaption.selectionStart ?? inpCaption.value.length;
      const val = inpCaption.value;
      inpCaption.value = val.slice(0, pos) + em + val.slice(pos);
      extras.caption = inpCaption.value;
      saveExtras();
      inpCaption.focus();
    });
  }

  const inpSongSearch = document.getElementById("inp-song-search");
  const btnSongSearch = document.getElementById("btn-song-search");
  const songResults = document.getElementById("song-results");

  async function searchSongs() {
    if (!inpSongSearch || !songResults) return;
    const q = inpSongSearch.value.trim();
    if (!q) return;
    songResults.hidden = false;
    songResults.innerHTML = `<div class="hint" style="padding:6px;">Searching "${q.replace(/</g, "&lt;")}"...</div>`;
    try {
      const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&limit=6`);
      const data = await res.json();
      const tracks = (data.results || []).filter((t) => t.previewUrl);
      if (!tracks.length) {
        songResults.innerHTML = `<div class="hint" style="padding:6px;">No playable previews found. Try another song name.</div>`;
        return;
      }
      songResults.innerHTML = "";
      for (const tr of tracks) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "song-item";
        btn.innerHTML = `<span>🎵 ${tr.trackName.replace(/</g, "&lt;")}</span><small>${tr.artistName.replace(/</g, "&lt;")}</small>`;
        btn.addEventListener("click", () => {
          extras.songId = "custom";
          extras.customAudioUrl = tr.previewUrl;
          saveExtras();
          if (inpAudioUrl) inpAudioUrl.value = tr.previewUrl;
          if (customSongTag) {
            customSongTag.hidden = false;
            customSongTag.textContent = `✅ Linked Song: ${tr.trackName} — ${tr.artistName} (travels in Share Link!)`;
          }
          if (window.AsciiMusic) {
            window.AsciiMusic.setCustomAudio(tr.previewUrl, tr.trackName);
            window.AsciiMusic.play();
          }
          syncStudioUI();
          songResults.hidden = true;
        });
        songResults.appendChild(btn);
      }
    } catch (_) {
      songResults.innerHTML = `<div class="hint" style="padding:6px;">Search unavailable offline. Use built-in songs or Audio URL.</div>`;
    }
  }
  if (btnSongSearch) btnSongSearch.addEventListener("click", searchSongs);
  if (inpSongSearch) inpSongSearch.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchSongs(); } });

  if (selSong) {
    selSong.addEventListener("change", () => {
      extras.songId = selSong.value;
      saveExtras();
      if (window.AsciiMusic) {
        if (extras.songId === "custom" && extras.customAudioUrl) {
          window.AsciiMusic.setCustomAudio(extras.customAudioUrl, "Custom Song");
          window.AsciiMusic.play();
        } else {
          window.AsciiMusic.setTrack(extras.songId, true);
          if (extras.songId !== "none" && !window.AsciiMusic.isPlaying()) window.AsciiMusic.play();
        }
      }
    });
  }
  if (rngVolume) rngVolume.addEventListener("input", () => {
    if (window.AsciiMusic) window.AsciiMusic.setVolume(rngVolume.value);
  });

  const CLOUDINARY_CLOUD = "tqzc5diy";
  const CLOUDINARY_PRESET = "ascii_song";
  let audioUploadPromise = null;
  let uploadSeq = 0;

  async function uploadAudioToCloud(file) {
    const form = new FormData();
    form.append("file", file);
    form.append("upload_preset", CLOUDINARY_PRESET);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD}/auto/upload`, {
      method: "POST",
      body: form,
    });
    const data = await res.json();
    if (!res.ok || !data.secure_url) {
      throw new Error((data.error && data.error.message) || "Upload failed");
    }
    return data.secure_url;
  }

  if (audioPicker) {
    audioPicker.addEventListener("change", () => {
      const f = audioPicker.files[0];
      if (!f || !window.AsciiMusic) return;
      const localUrl = URL.createObjectURL(f);
      extras.songId = "custom";
      extras.customAudioUrl = "";
      saveExtras();
      window.AsciiMusic.setCustomAudio(localUrl, f.name);
      syncStudioUI();
      window.AsciiMusic.play();
      if (customSongTag) {
        customSongTag.hidden = false;
        customSongTag.textContent = `⏳ Uploading "${f.name}" to cloud for Share Link...`;
      }

      const targetFile = f;
      const mySeq = ++uploadSeq;
      audioUploadPromise = uploadAudioToCloud(targetFile)
        .then((cloudUrl) => {
          if (mySeq !== uploadSeq) return "";
          if (extras.songId === "custom" && !extras.customAudioUrl) {
            extras.customAudioUrl = cloudUrl;
            saveExtras();
            if (inpAudioUrl) inpAudioUrl.value = cloudUrl;
            if (customSongTag) {
              customSongTag.hidden = false;
              customSongTag.textContent = `✅ Uploaded "${targetFile.name}" — travels in Share Link!`;
            }
          }
          return cloudUrl;
        })
        .catch((err) => {
          if (mySeq !== uploadSeq) return "";
          if (customSongTag) {
            customSongTag.hidden = false;
            customSongTag.textContent = `⚠️ Cloud upload failed (${err.message}). Plays locally & in 🎬 Video export.`;
          }
          return "";
        })
        .finally(() => {
          if (mySeq === uploadSeq) audioUploadPromise = null;
        });
    });
  }

  const btnAudioUrl = document.getElementById("btn-audio-url");
  if (btnAudioUrl && audioUrlWrap) {
    btnAudioUrl.addEventListener("click", () => { audioUrlWrap.hidden = !audioUrlWrap.hidden; });
  }
  if (inpAudioUrl) {
    inpAudioUrl.addEventListener("change", () => {
      const url = inpAudioUrl.value.trim();
      if (!url || !window.AsciiMusic) return;
      extras.songId = "custom";
      extras.customAudioUrl = url;
      saveExtras();
      if (customSongTag) {
        customSongTag.hidden = false;
        customSongTag.textContent = `✅ Linked Audio URL (travels in Share Link!)`;
      }
      window.AsciiMusic.setCustomAudio(url, "Linked Audio");
      syncStudioUI();
      window.AsciiMusic.play();
    });
  }

  // ---------- Save PNG, Share Link, Video Recorder ----------
  function savePNG() {
    const dpr = canvas.width / window.innerWidth;
    const out = document.createElement("canvas");
    out.width = Math.round(stage.w * dpr); out.height = Math.round(stage.h * dpr);
    out.getContext("2d").drawImage(canvas, stage.x * dpr, stage.y * dpr, out.width, out.height, 0, 0, out.width, out.height);
    const a = document.createElement("a");
    a.download = "animated-ascii-portrait.png"; a.href = out.toDataURL("image/png"); a.click();
  }

  async function sharePortrait() {
    if (!image || !window.ShareCodec) {
      showToast("Load a photo first to create a share link.", 3500);
      return;
    }
    if (audioUploadPromise) {
      showToast("⏳ Finishing song upload & creating short share link...");
      try { await audioUploadPromise; } catch (_) {}
    } else {
      showToast("Creating short share link...");
    }
    try {
      const shareSongId = extras.songId === "custom" && !extras.customAudioUrl ? "birthday" : extras.songId;
      const longUrl = await window.ShareCodec.encode({
        settings,
        caption: extras.caption,
        captionStyle: extras.captionStyle,
        captionFont: extras.captionFont,
        captionPos: extras.captionPos,
        emojisEnabled: extras.emojisEnabled,
        songId: shareSongId,
        customAudioUrl: extras.customAudioUrl,
        theme,
      }, image);

      const shortUrl = window.ShareCodec.shortenUrl ? await window.ShareCodec.shortenUrl(longUrl) : null;
      const url = shortUrl || longUrl;

      let copied = false;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        try { await navigator.clipboard.writeText(url); copied = true; } catch (_) {}
      }
      if (!copied) {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { copied = document.execCommand("copy"); } catch (_) {}
        ta.remove();
      }

      const localAudioNote = extras.songId === "custom" && !extras.customAudioUrl
        ? "<br/><b>⚠️ Note:</b> Local MP3 files from phone storage cannot travel inside a URL, so this link uses Happy Birthday synth. To send a real song inside the link, use <b>🔍 Search Song</b> or <b>🔗 Audio URL</b> (or use <b>🎬 Video</b>)!"
        : "";
      const fileProtoNote = window.location.protocol === "file:"
        ? "<br/><i>Tip: You're running locally (file://). Open the GitHub Pages link so friends get a short HTTPS link!</i>"
        : "";

      if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
        try {
          await navigator.share({ title: extras.caption || "Animated ASCII Portrait", text: extras.caption || "Open your animated portrait gift!", url });
        } catch (_) {}
      }

      const sizeNote = shortUrl ? "Short Link" : `${Math.round(url.length / 1024 * 10) / 10} KB`;
      showToast(
        `${copied ? "✅ <b>Short share link copied!</b>" : "🔗 <b>Share link ready:</b>"} (${sizeNote})` +
        `${localAudioNote}${fileProtoNote}<pre>${url}</pre><i>Anyone with this link sees the full animation, caption, emojis & music. Click outside to close.</i>`,
        14000
      );
    } catch (err) {
      showToast("Could not create share link: " + (err && err.message ? err.message : err), 5000);
    }
  }

  let recorder = null;
  let recChunks = [];
  let recTimer = null;
  let recStart = 0;
  const btnRecord = document.getElementById("btn-record");
  const btnStudioRecord = document.getElementById("btn-studio-record");

  function setRecordUI(active, sec = 0) {
    const mm = String(Math.floor(sec / 60)).padStart(2, "0");
    const ss = String(sec % 60).padStart(2, "0");
    if (btnRecord) {
      btnRecord.classList.toggle("recording", active);
      btnRecord.textContent = active ? `⏺ ${mm}:${ss} Stop` : "🎬 Video";
    }
    if (btnStudioRecord) {
      btnStudioRecord.textContent = active ? `⏹ Stop Recording (${mm}:${ss})` : "🎬 Record Video with Music";
    }
  }

  async function toggleRecording() {
    if (recorder && recorder.state === "recording") {
      recorder.stop();
      return;
    }
    if (!image || typeof MediaRecorder === "undefined" || !canvas.captureStream) {
      showToast("Video recording is not supported in this browser.", 4000);
      return;
    }

    if (window.AsciiMusic && extras.songId !== "none" && !window.AsciiMusic.isPlaying()) {
      await window.AsciiMusic.play();
    }

    const canvasStream = canvas.captureStream(30);
    const tracks = [...canvasStream.getVideoTracks()];
    if (window.AsciiMusic && extras.songId !== "none") {
      const aStream = window.AsciiMusic.getStream();
      if (aStream) tracks.push(...aStream.getAudioTracks());
    }
    const combined = new MediaStream(tracks);

    const mimeCandidates = [
      "video/webm;codecs=vp9,opus",
      "video/webm;codecs=vp8,opus",
      "video/webm",
      "video/mp4",
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";

    recChunks = [];
    try {
      recorder = mimeType ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 4500000 }) : new MediaRecorder(combined);
    } catch (_) {
      recorder = new MediaRecorder(combined);
    }

    recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
    recorder.onstop = () => {
      clearInterval(recTimer);
      setRecordUI(false, 0);
      const type = recorder.mimeType || "video/webm";
      const ext = type.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(recChunks, { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `animated-ascii-portrait.${ext}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`✅ Video saved as <b>animated-ascii-portrait.${ext}</b>!`, 5000);
    };

    // Replay reveal from the start so the video includes the full opening animation
    startTime = performance.now();
    recorder.start(250);
    recStart = Date.now();
    setRecordUI(true, 0);
    recTimer = setInterval(() => {
      setRecordUI(true, Math.floor((Date.now() - recStart) / 1000));
    }, 500);
    showToast("🎬 Recording animation + music... Click <b>Stop</b> when finished.", 4000);
  }

  // Topbar & Studio Buttons
  if (btnMusic) btnMusic.addEventListener("click", () => { if (window.AsciiMusic) window.AsciiMusic.toggle(); });
  if (btnStudioPlay) btnStudioPlay.addEventListener("click", () => { if (window.AsciiMusic) window.AsciiMusic.toggle(); });
  const btnReplay = document.getElementById("btn-replay");
  if (btnReplay) btnReplay.addEventListener("click", () => { startTime = performance.now(); });
  const btnShare = document.getElementById("btn-share");
  if (btnShare) btnShare.addEventListener("click", sharePortrait);
  const btnStudioShare = document.getElementById("btn-studio-share");
  if (btnStudioShare) btnStudioShare.addEventListener("click", sharePortrait);
  if (btnRecord) btnRecord.addEventListener("click", toggleRecording);
  if (btnStudioRecord) btnStudioRecord.addEventListener("click", toggleRecording);

  const btnStudio = document.getElementById("btn-studio");
  const btnCloseStudio = document.getElementById("btn-close-studio");
  if (btnStudio && studio) btnStudio.addEventListener("click", () => { studio.hidden = !studio.hidden; });
  if (btnCloseStudio && studio) btnCloseStudio.addEventListener("click", () => { studio.hidden = true; });

  const btnCalib = document.getElementById("btn-calib");
  if (btnCalib) btnCalib.addEventListener("click", () => { if (studio) studio.hidden = true; startCalib(); });
  const btnTheme = document.getElementById("btn-theme");
  if (btnTheme) btnTheme.addEventListener("click", () => {
    theme = theme === "dark" ? "paper" : "dark";
    if (!sharedMode) localStorage.setItem("ascii-theme", theme);
    applyTheme();
  });
  const btnSavePng = document.getElementById("btn-save-png");
  if (btnSavePng) btnSavePng.addEventListener("click", savePNG);

  // ---------- Set-up mode (press C): click left eye, right eye, chin ----------
  let calib = null;
  const CALIB_STEPS = ["the centre of the eye on the <b>left</b> of the screen",
                       "the centre of the eye on the <b>right</b> of the screen",
                       "the <b>bottom of the chin</b>"];
  function startCalib() {
    if (!image) return;
    calib = { pts: [] };
    startTime = performance.now() - 60000;   // skip the intro so the camera stands still
    showToast(`Set-up 1/3: click ${CALIB_STEPS[0]}. <i>(Esc to cancel)</i>`);
  }
  function calibClick(x, y) {
    // The camera is still during set-up, so screen → photo is a simple mapping.
    calib.pts.push([(x - offsetX) / (cols * cellW), (y - offsetY) / (rows * cellH)]);
    const n = calib.pts.length;
    if (n < 3) { showToast(`Set-up ${n + 1}/3: click ${CALIB_STEPS[n]}.`); return; }
    const [[lx, ly], [rx, ry], [, chinY]] = calib.pts;
    const dx = Math.abs(rx - lx), eyeY = (ly + ry) / 2, aspect = image.width / image.height;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const ew = r3(dx * 0.45), eh = r3(dx * 0.45 * aspect * 0.42);
    const eyesSet = [{ x: r3(lx), y: r3(ly), w: ew, h: eh }, { x: r3(rx), y: r3(ry), w: ew, h: eh }];
    const faceSet = { x: r3((lx + rx) / 2), y: r3(eyeY + (chinY - eyeY) * 0.25), w: r3(dx), h: r3((chinY - eyeY) * 0.83) };
    settings = Object.assign({}, settings, { eyes: eyesSet, face: faceSet });
    calib = null;
    build();
    const code = `eyes: [\n    ${JSON.stringify(eyesSet[0])},\n    ${JSON.stringify(eyesSet[1])}\n  ],\n  face: ${JSON.stringify(faceSet)},`
      .replace(/"(\w+)":/g, "$1: ").replace(/,(?=\w)/g, ", ");
    if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
    showToast(`Done! Blinking and eye-tracking are on. To keep these, paste into the settings in
      <b>my-portrait.js</b> (or portrait.js), replacing the eyes/face lines:<pre>${code}</pre>
      <i>Press D to check the green shapes. Click anywhere to close.</i>`);
    calib = { done: true };
  }

  // ---------- Interaction ----------
  const setMouse = (x, y) => {
    if (!mouse.active && mouse.presence < 0.05) { mouse.sx = x; mouse.sy = y; }  // no swoop in from far away
    mouse.x = x; mouse.y = y; mouse.active = true;
  };
  window.addEventListener("pointermove", (e) => setMouse(e.clientX, e.clientY));
  document.addEventListener("pointerleave", () => { mouse.active = false; });
  window.addEventListener("blur", () => { mouse.active = false; });
  window.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest("#welcome, #toast pre, #studio, #topbar, #gift-overlay")) return;
    if (calib && calib.done) { calib = null; showToast(""); return; }
    if (calib) { calibClick(e.clientX, e.clientY); return; }
    setMouse(e.clientX, e.clientY);
    ripples.push({ x: e.clientX, y: e.clientY, t: (performance.now() - startTime) / 1000 });
  });
  window.addEventListener("keydown", (e) => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/i.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === "t") { theme = theme === "dark" ? "paper" : "dark"; if (!sharedMode) localStorage.setItem("ascii-theme", theme); applyTheme(); }
    if (k === "s") savePNG();
    if (k === "r") startTime = performance.now();
    if (k === "d") debug = !debug;
    if (k === "c") startCalib();
    if (k === "escape") {
      if (calib) { calib = null; showToast(""); }
      else if (studio && !studio.hidden) studio.hidden = true;
    }
  });
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); });

  // ---------- Startup: Shared Link (#share=), Embedded Portrait, or Welcome ----------
  async function init() {
    build();   // size the canvas right away, even before a photo is chosen
    syncStudioUI();

    if (window.ShareCodec && window.location.hash.startsWith(window.ShareCodec.HASH_PREFIX)) {
      try {
        const data = await window.ShareCodec.decodeFromLocation();
        if (data && data.img) {
          sharedMode = true;
          extras = Object.assign({}, defaultExtras, {
            caption: data.c ?? defaultExtras.caption,
            captionStyle: data.cs || "gold",
            captionFont: data.cf || "editorial",
            captionPos: data.cp || "bottom",
            emojisEnabled: data.em !== 0,
            songId: data.m || "birthday",
            customAudioUrl: data.mu || "",
          });
          if (data.t) theme = data.t;
          if (welcome) welcome.hidden = true;
          syncStudioUI();
          load(data.img, data.s || {});

          const giftPreview = document.getElementById("gift-preview");
          const giftFrom = document.getElementById("gift-from");
          if (giftPreview) giftPreview.textContent = extras.caption || "✨ Animated Portrait ✨";
          if (giftFrom) giftFrom.textContent = "✦ SPECIAL PORTRAIT GIFT ✦";

          if (giftOverlay && extras.songId !== "none") {
            giftOverlay.hidden = false;
            const openGift = async (withSound) => {
              giftOverlay.hidden = true;
              startTime = performance.now();
              if (withSound && window.AsciiMusic && extras.songId !== "none") {
                await window.AsciiMusic.play();
              }
            };
            const btnOpenGift = document.getElementById("btn-open-gift");
            const btnOpenSilent = document.getElementById("btn-open-silent");
            if (btnOpenGift) btnOpenGift.onclick = () => openGift(true);
            if (btnOpenSilent) btnOpenSilent.onclick = () => openGift(false);
          }
          requestAnimationFrame(frame);
          return;
        }
      } catch (err) {
        showToast("Could not open share link: " + (err && err.message ? err.message : err), 6000);
      }
    }

    if (window.PORTRAIT_SRC) load(window.PORTRAIT_SRC);
    else if (welcome) welcome.hidden = false;   // no photo yet: show the "choose a photo" screen
    requestAnimationFrame(frame);
  }

  init();
})();
