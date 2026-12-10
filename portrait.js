// Settings for your portrait. All positions are fractions of the photo:
// x: 0 = left edge, 1 = right edge   y: 0 = top, 1 = bottom.
//
// Easiest way to fill these in: open index.html, choose your photo, press C and click
// your eyes and chin. The page prints the numbers for you to paste here.
// Press D any time to see these shapes drawn over your photo.
//
// Your photo itself is NOT stored here. `node tools/embed-photo.js my-photo.jpg`
// writes it to my-portrait.js, which .gitignore keeps out of the repo.
window.PORTRAIT_SETTINGS = {
  // Eye centres and sizes, used for blinking and eyes that follow the cursor.
  eyes: [
    { x: 0.40, y: 0.36, w: 0.07, h: 0.04 },
    { x: 0.56, y: 0.36, w: 0.07, h: 0.04 }
  ],
  // Rough face oval (centre and half-size). Dark areas outside it are treated as hair.
  face: { x: 0.48, y: 0.45, w: 0.16, h: 0.28 },
  // Which way the wind blows the hair: x 1 = to the right, -1 = to the left; y -0.2 = slightly up.
  wind: { x: 1, y: -0.2 },
  // Optional: dark clothing areas (polygons) so they breathe instead of blowing like hair.
  // Example: [[[0.05, 0.88], [0.20, 0.87], [0.25, 1.0], [0.05, 1.0]]]
  body: [],
  // Optional: if a hand is visible, its outline (polygon)...
  hand: [],
  // ...and each finger as a line from knuckle to fingertip, e.g. [[0.23, 0.55], [0.26, 0.49], [0.29, 0.46]]
  fingers: []
};

// Default caption, song, and watermark settings (can also be customized live in the Studio panel)
window.PORTRAIT_EXTRAS = {
  caption: "🎂 Happy Birthday! 🎉✨",
  captionStyle: "gold",        // "gold" | "pink" | "cyan" | "rainbow" | "white"
  captionPos: "bottom",        // "bottom" | "top"
  emojisEnabled: true,
  songId: "birthday",          // "birthday" | "romantic" | "party" | "ambient" | "none"
  watermark: "Govind",
  watermarkStyle: "badge"      // "badge" | "signature" | "minimal"
};

window.PORTRAIT_SRC = "";   // filled in by my-portrait.js (your photo stays on your computer)
