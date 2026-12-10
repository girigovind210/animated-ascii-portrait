/*
 * ShareCodec — Packs an Animated ASCII Portrait (photo + settings + caption + song)
 * into a compact binary URL hash (#share=b2_...) and optionally shortens it via clck.ru
 * so users get a tiny shareable link with zero backend.
 */
(() => {
  "use strict";

  const HASH_PREFIX = "#share=";

  function bytesToBase64Url(bytes) {
    let bin = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64UrlToBytes(str) {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function deflateRaw(bytes) {
    if (typeof CompressionStream === "function") {
      try {
        const cs = new CompressionStream("deflate-raw");
        const writer = cs.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return { bytes: new Uint8Array(buf), compressed: true };
      } catch (_) {}
    }
    return { bytes, compressed: false };
  }

  async function inflateRaw(bytes, compressed) {
    if (!compressed) return bytes;
    if (typeof DecompressionStream !== "function") {
      throw new Error("Browser does not support compressed share links.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  function canvasToBytes(canvas, mime, quality) {
    return new Promise((resolve) => {
      if (canvas.toBlob) {
        canvas.toBlob(async (blob) => {
          if (!blob) { resolve(null); return; }
          const buf = await blob.arrayBuffer();
          resolve(new Uint8Array(buf));
        }, mime, quality);
      } else {
        const url = canvas.toDataURL(mime, quality);
        const idx = url.indexOf(",");
        if (idx < 0) { resolve(null); return; }
        const bin = atob(url.slice(idx + 1));
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        resolve(out);
      }
    });
  }

  // Resize photo to fit ASCII grid resolution cleanly while keeping binary size tiny
  async function shrinkImageBytes(img, maxDim = 150, quality = 0.5) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(24, Math.round((img.width || maxDim) * scale));
    const h = Math.max(24, Math.round((img.height || maxDim) * scale));

    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] < 245) { hasAlpha = true; break; }
    }

    if (hasAlpha) {
      const webp = await canvasToBytes(c, "image/webp", quality);
      if (webp && webp.length > 0 && webp.length < 2600) {
        return { bytes: webp, isJpeg: false };
      }
      const cw = document.createElement("canvas");
      cw.width = w;
      cw.height = h;
      const wctx = cw.getContext("2d");
      wctx.fillStyle = "#ffffff";
      wctx.fillRect(0, 0, w, h);
      wctx.drawImage(c, 0, 0);
      const jpg = await canvasToBytes(cw, "image/jpeg", quality);
      return { bytes: jpg || new Uint8Array(0), isJpeg: true };
    }

    const webp = await canvasToBytes(c, "image/webp", quality);
    const jpg = await canvasToBytes(c, "image/jpeg", quality);
    if (webp && (!jpg || webp.length <= jpg.length)) {
      return { bytes: webp, isJpeg: false };
    }
    return { bytes: jpg || new Uint8Array(0), isJpeg: true };
  }

  function roundSettings(s) {
    if (!s || typeof s !== "object") return {};
    const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
    const out = {};
    if (Array.isArray(s.eyes) && s.eyes.length) {
      out.eyes = s.eyes.map((e) => ({ x: r3(e.x), y: r3(e.y), w: r3(e.w), h: r3(e.h) }));
    }
    if (s.face) {
      out.face = { x: r3(s.face.x), y: r3(s.face.y), w: r3(s.face.w), h: r3(s.face.h) };
    }
    if (s.wind) {
      out.wind = { x: r3(s.wind.x), y: r3(s.wind.y) };
    }
    if (Array.isArray(s.body) && s.body.length) out.body = s.body;
    if (Array.isArray(s.hand) && s.hand.length) out.hand = s.hand;
    if (Array.isArray(s.fingers) && s.fingers.length) out.fingers = s.fingers;
    return out;
  }

  async function encode(state, image) {
    const metaObj = {
      s: roundSettings(state.settings),
      c: state.caption || "",
      cs: state.captionStyle || "gold",
      cf: state.captionFont || "editorial",
      cp: state.captionPos || "bottom",
      em: state.emojisEnabled !== false ? 1 : 0,
      m: state.songId || "birthday",
      mu: state.customAudioUrl || "",
      t: state.theme || "dark",
    };

    const metaRaw = new TextEncoder().encode(JSON.stringify(metaObj));
    const { bytes: metaBytes, compressed } = await deflateRaw(metaRaw);

    let imgInfo = { bytes: new Uint8Array(0), isJpeg: false };
    if (image) {
      imgInfo = await shrinkImageBytes(image, 150, 0.52);
      if (imgInfo.bytes.length + metaBytes.length > 2400) {
        imgInfo = await shrinkImageBytes(image, 118, 0.44);
      }
      if (imgInfo.bytes.length + metaBytes.length > 2600) {
        imgInfo = await shrinkImageBytes(image, 96, 0.38);
      }
    }

    const flags = (compressed ? 0x80 : 0) | (!image ? 0x02 : imgInfo.isJpeg ? 0x01 : 0x00);
    const packet = new Uint8Array(3 + metaBytes.length + imgInfo.bytes.length);
    packet[0] = flags;
    packet[1] = (metaBytes.length >> 8) & 0xff;
    packet[2] = metaBytes.length & 0xff;
    packet.set(metaBytes, 3);
    packet.set(imgInfo.bytes, 3 + metaBytes.length);

    const token = "b2_" + bytesToBase64Url(packet);
    const base = window.location.href.split("#")[0];
    return `${base}${HASH_PREFIX}${token}`;
  }

  async function shortenUrl(longUrl) {
    if (!/^https?:\/\//i.test(longUrl) || longUrl.length > 3800) return null;
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    try {
      const res = await fetch(`https://clck.ru/--?url=${encodeURIComponent(longUrl)}`, {
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) return null;
      const short = (await res.text()).trim();
      return /^https:\/\/clck\.ru\/\S+$/i.test(short) ? short : null;
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function decodeFromLocation() {
    const hash = window.location.hash || "";
    if (!hash.startsWith(HASH_PREFIX)) return null;
    const token = hash.slice(HASH_PREFIX.length).trim();
    if (!token) return null;

    if (token.startsWith("b2_")) {
      const packet = base64UrlToBytes(token.slice(3));
      const flags = packet[0];
      const compressed = (flags & 0x80) !== 0;
      const imgKind = flags & 0x03;
      const metaLen = (packet[1] << 8) | packet[2];
      const metaSlice = packet.subarray(3, 3 + metaLen);
      const imgSlice = packet.subarray(3 + metaLen);

      const metaBytes = await inflateRaw(metaSlice, compressed);
      const meta = JSON.parse(new TextDecoder().decode(metaBytes));
      let img = "";
      if (imgKind !== 0x02 && imgSlice.length > 0 && typeof Blob === "function" && typeof URL !== "undefined") {
        const mime = imgKind === 0x01 ? "image/jpeg" : "image/webp";
        img = URL.createObjectURL(new Blob([imgSlice], { type: mime }));
      } else if (imgKind !== 0x02 && imgSlice.length > 0) {
        const mime = imgKind === 0x01 ? "image/jpeg" : "image/webp";
        let bin = "";
        for (let i = 0; i < imgSlice.length; i++) bin += String.fromCharCode(imgSlice[i]);
        img = `data:${mime};base64,${btoa(bin)}`;
      }
      return Object.assign(meta, { img });
    }

    // Legacy v1 tokens (z1_ / j1_)
    let json = "";
    if (token.startsWith("z1_")) {
      const bytes = await inflateRaw(base64UrlToBytes(token.slice(3)), true);
      json = new TextDecoder().decode(bytes);
    } else if (token.startsWith("j1_")) {
      json = new TextDecoder().decode(base64UrlToBytes(token.slice(3)));
    } else {
      throw new Error("Invalid share link format.");
    }
    return JSON.parse(json);
  }

  window.ShareCodec = {
    encode,
    shortenUrl,
    decodeFromLocation,
    HASH_PREFIX,
  };
})();
