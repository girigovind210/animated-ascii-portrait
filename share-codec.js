/*
 * ShareCodec — Compresses an Animated ASCII Portrait (photo + settings + caption
 * + song + Govind watermark) into a single shareable URL hash (#share=...).
 * Works 100% client-side with zero backend or uploads.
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

  async function compressString(text) {
    const raw = new TextEncoder().encode(text);
    if (typeof CompressionStream === "function") {
      try {
        const cs = new CompressionStream("deflate-raw");
        const writer = cs.writable.getWriter();
        writer.write(raw);
        writer.close();
        const buf = await new Response(cs.readable).arrayBuffer();
        return "z1_" + bytesToBase64Url(new Uint8Array(buf));
      } catch (_) {}
    }
    return "j1_" + bytesToBase64Url(raw);
  }

  async function decompressString(token) {
    if (token.startsWith("z1_")) {
      if (typeof DecompressionStream !== "function") {
        throw new Error("Browser does not support compressed share links.");
      }
      const bytes = base64UrlToBytes(token.slice(3));
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const buf = await new Response(ds.readable).arrayBuffer();
      return new TextDecoder().decode(buf);
    }
    if (token.startsWith("j1_")) {
      const bytes = base64UrlToBytes(token.slice(3));
      return new TextDecoder().decode(bytes);
    }
    throw new Error("Invalid share link format.");
  }

  // Resize photo to fit ASCII resolution (~220px max side) so the share link stays compact.
  function shrinkImage(img, maxDim = 210, quality = 0.72) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(24, Math.round((img.width || maxDim) * scale));
    const h = Math.max(24, Math.round((img.height || maxDim) * scale));

    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);

    // Check if source image has transparent edges; if so, prefer WebP (supports alpha)
    // or composite on white for JPEG so flood-fill background removal keeps working.
    const data = ctx.getImageData(0, 0, w, h).data;
    let hasAlpha = false;
    for (let i = 3; i < data.length; i += 16) {
      if (data[i] < 245) { hasAlpha = true; break; }
    }

    if (hasAlpha) {
      const webp = c.toDataURL("image/webp", quality);
      if (webp.startsWith("data:image/webp") && webp.length < 28000) return webp;
      // Composite onto white before JPEG encoding
      const cw = document.createElement("canvas");
      cw.width = w;
      cw.height = h;
      const wctx = cw.getContext("2d");
      wctx.fillStyle = "#ffffff";
      wctx.fillRect(0, 0, w, h);
      wctx.drawImage(c, 0, 0);
      return cw.toDataURL("image/jpeg", quality);
    }

    const webp = c.toDataURL("image/webp", quality);
    const jpeg = c.toDataURL("image/jpeg", quality);
    if (webp.startsWith("data:image/webp") && webp.length < jpeg.length) return webp;
    return jpeg;
  }

  async function encode(state, image) {
    const imgData = image ? shrinkImage(image, 210, 0.72) : "";
    const payload = {
      v: 1,
      img: imgData,
      s: state.settings || {},
      c: state.caption || "",
      cs: state.captionStyle || "gold",
      cp: state.captionPos || "bottom",
      em: state.emojisEnabled !== false ? 1 : 0,
      m: state.songId || "birthday",
      mu: state.customAudioUrl || "",
      w: state.watermark ?? "Govind",
      ws: state.watermarkStyle || "badge",
      t: state.theme || "dark",
    };

    let token = await compressString(JSON.stringify(payload));
    // If URL is still very large (> 18KB), downscale image slightly further
    if (token.length > 18000 && image) {
      payload.img = shrinkImage(image, 150, 0.62);
      token = await compressString(JSON.stringify(payload));
    }

    const base = window.location.href.split("#")[0];
    return `${base}${HASH_PREFIX}${token}`;
  }

  async function decodeFromLocation() {
    const hash = window.location.hash || "";
    if (!hash.startsWith(HASH_PREFIX)) return null;
    const token = hash.slice(HASH_PREFIX.length).trim();
    if (!token) return null;
    const json = await decompressString(token);
    return JSON.parse(json);
  }

  window.ShareCodec = {
    encode,
    decodeFromLocation,
    HASH_PREFIX,
  };
})();
