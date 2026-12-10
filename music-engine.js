/*
 * AsciiMusic — Zero-dependency Web Audio Synthesizer & Audio Player
 * Provides built-in melodies (Happy Birthday, Romantic, Celebration, Ambient)
 * plus custom MP3/audio file or URL playback, real-time beat energy analysis,
 * and a MediaStream audio track for video recording.
 */
(() => {
  "use strict";

  const NOTE_FREQ = {
    C3: 130.81, D3: 146.83, E3: 164.81, F3: 174.61, G3: 196.0, A3: 220.0, Bb3: 233.08, B3: 246.94,
    C4: 261.63, D4: 293.66, Eb4: 311.13, E4: 329.63, F4: 349.23, G4: 392.0, Ab4: 415.3, A4: 440.0, Bb4: 466.16, B4: 493.88,
    C5: 523.25, D5: 587.33, Eb5: 622.25, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0,
  };

  // Built-in song sequences: { bpm, stepBeats, loopBeats, melody: [[beat, note, durBeats, vel]], chords: [[beat, [notes], durBeats]] }
  const SONGS = {
    birthday: {
      name: "Happy Birthday",
      bpm: 112,
      loopBeats: 26,
      melody: [
        [0.0, "C4", 0.7, 0.8], [0.75, "C4", 0.25, 0.7], [1.0, "D4", 0.9, 0.85], [2.0, "C4", 0.9, 0.85], [3.0, "F4", 0.9, 0.95], [4.0, "E4", 1.8, 0.9],
        [6.0, "C4", 0.7, 0.8], [6.75, "C4", 0.25, 0.7], [7.0, "D4", 0.9, 0.85], [8.0, "C4", 0.9, 0.85], [9.0, "G4", 0.9, 0.95], [10.0, "F4", 1.8, 0.9],
        [12.0, "C4", 0.7, 0.85], [12.75, "C4", 0.25, 0.75], [13.0, "C5", 0.9, 1.0], [14.0, "A4", 0.9, 0.92], [15.0, "F4", 0.9, 0.88], [16.0, "E4", 0.9, 0.85], [17.0, "D4", 1.8, 0.88],
        [19.0, "Bb4", 0.7, 0.9], [19.75, "Bb4", 0.25, 0.8], [20.0, "A4", 0.9, 0.92], [21.0, "F4", 0.9, 0.9], [22.0, "G4", 0.9, 0.95], [23.0, "F4", 2.6, 1.0],
      ],
      chords: [
        [1.0, ["F3", "A3", "C4"], 3.0],
        [4.0, ["C3", "G3", "Bb3", "E4"], 3.0],
        [7.0, ["C3", "G3", "Bb3", "E4"], 3.0],
        [10.0, ["F3", "A3", "C4"], 3.0],
        [13.0, ["F3", "A3", "C4", "F4"], 3.0],
        [16.0, ["Bb3", "D4", "F4"], 3.0],
        [20.0, ["F3", "A3", "C4"], 2.0],
        [22.0, ["C3", "G3", "Bb3"], 1.0],
        [23.0, ["F3", "A3", "C4", "F4"], 3.0],
      ],
      tone: "celesta",
    },
    romantic: {
      name: "Dreamy Love",
      bpm: 78,
      loopBeats: 16,
      melody: [
        [0.0, "E4", 1.5, 0.7], [1.5, "G4", 1.0, 0.75], [2.5, "B4", 1.5, 0.85],
        [4.0, "A4", 1.5, 0.8], [5.5, "G4", 1.0, 0.72], [6.5, "E4", 1.5, 0.75],
        [8.0, "F4", 1.5, 0.8], [9.5, "A4", 1.0, 0.85], [10.5, "C5", 1.5, 0.9],
        [12.0, "B4", 1.5, 0.82], [13.5, "G4", 1.0, 0.75], [14.5, "D4", 1.5, 0.7],
      ],
      chords: [
        [0.0, ["C3", "G3", "B3", "E4"], 4.0],
        [4.0, ["A3", "E4", "G4", "C5"], 4.0],
        [8.0, ["F3", "C4", "E4", "A4"], 4.0],
        [12.0, ["G3", "D4", "G4", "B4"], 4.0],
      ],
      tone: "dream",
    },
    party: {
      name: "Celebration Groove",
      bpm: 118,
      loopBeats: 16,
      melody: [
        [0.0, "C5", 0.5, 0.9], [0.5, "E5", 0.5, 0.85], [1.0, "G5", 0.75, 0.95], [2.0, "E5", 0.5, 0.8], [2.5, "G5", 1.0, 0.95],
        [4.0, "A4", 0.5, 0.85], [4.5, "C5", 0.5, 0.85], [5.0, "E5", 0.75, 0.92], [6.0, "D5", 0.5, 0.82], [6.5, "C5", 1.0, 0.9],
        [8.0, "F4", 0.5, 0.85], [8.5, "A4", 0.5, 0.85], [9.0, "C5", 0.75, 0.92], [10.0, "D5", 0.5, 0.85], [10.5, "E5", 1.0, 0.95],
        [12.0, "G4", 0.5, 0.85], [12.5, "B4", 0.5, 0.85], [13.0, "D5", 0.75, 0.92], [14.0, "F5", 0.75, 0.95], [15.0, "E5", 0.75, 0.9],
      ],
      chords: [
        [0.0, ["C3", "G3", "E4"], 4.0],
        [4.0, ["A3", "E4", "C5"], 4.0],
        [8.0, ["F3", "C4", "A4"], 4.0],
        [12.0, ["G3", "D4", "B4"], 4.0],
      ],
      drums: true,
      tone: "spark",
    },
    ambient: {
      name: "Starlight Chill",
      bpm: 66,
      loopBeats: 16,
      melody: [
        [0.0, "G4", 2.5, 0.65], [3.0, "D5", 2.0, 0.7],
        [5.5, "E5", 2.5, 0.72], [8.5, "C5", 2.0, 0.68],
        [11.0, "B4", 2.0, 0.65], [13.5, "A4", 2.5, 0.65],
      ],
      chords: [
        [0.0, ["C3", "G3", "D4", "E4"], 8.0],
        [8.0, ["A3", "E4", "G4", "B4"], 8.0],
      ],
      tone: "dream",
    },
  };

  let ac = null;
  let master = null;
  let delayNode = null;
  let delayGain = null;
  let analyser = null;
  let streamDest = null;
  let freqData = null;

  let trackId = "birthday"; // "birthday" | "romantic" | "party" | "ambient" | "custom" | "none"
  let customSrc = "";
  let customLabel = "";
  let corsAudioEl = null;
  let plainAudioEl = null;
  let activeAudioEl = null;
  let mediaSourceConnected = false;

  let playing = false;
  let volume = 0.72;
  let schedulerTimer = null;
  let nextBeatTime = 0;
  let currentBeat = 0;
  let onStateChange = null;

  function ensureContext() {
    if (ac) return ac;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    ac = new Ctx();

    master = ac.createGain();
    master.gain.value = volume;

    // Gentle stereo-ish feedback delay for warmth
    delayNode = ac.createDelay(1.0);
    delayNode.delayTime.value = 0.28;
    const fb = ac.createGain();
    fb.gain.value = 0.24;
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2600;
    delayGain = ac.createGain();
    delayGain.gain.value = 0.28;

    delayNode.connect(lp);
    lp.connect(fb);
    fb.connect(delayNode);
    lp.connect(delayGain);
    delayGain.connect(master);

    analyser = ac.createAnalyser();
    analyser.fftSize = 64;
    freqData = new Uint8Array(analyser.frequencyBinCount);

    master.connect(analyser);
    analyser.connect(ac.destination);

    if (ac.createMediaStreamDestination) {
      streamDest = ac.createMediaStreamDestination();
      master.connect(streamDest);
    }
    return ac;
  }

  function playNote(freq, time, dur, vel, tone) {
    if (!ac || !master || !freq) return;
    const osc1 = ac.createOscillator();
    const osc2 = ac.createOscillator();
    const g = ac.createGain();

    if (tone === "celesta") {
      osc1.type = "triangle";
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(freq * 2, time);
    } else if (tone === "spark") {
      osc1.type = "triangle";
      osc2.type = "sawtooth";
      osc2.frequency.setValueAtTime(freq * 1.003, time);
    } else {
      osc1.type = "sine";
      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(freq * 0.5, time);
    }
    osc1.frequency.setValueAtTime(freq, time);

    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(tone === "spark" ? 3200 : 2400, time);
    filter.frequency.exponentialRampToValueAtTime(900, time + dur);

    const peak = 0.16 * vel;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.018);
    g.gain.exponentialRampToValueAtTime(peak * 0.45, time + Math.min(dur * 0.4, 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.18);

    const g2 = ac.createGain();
    g2.gain.value = tone === "celesta" ? 0.22 : 0.18;

    osc1.connect(filter);
    osc2.connect(g2);
    g2.connect(filter);
    filter.connect(g);
    g.connect(master);
    if (delayNode) g.connect(delayNode);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.25);
    osc2.stop(time + dur + 0.25);
  }

  function playPadChord(notes, time, dur) {
    if (!ac || !master) return;
    for (const n of notes) {
      const f = NOTE_FREQ[n];
      if (!f) continue;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f, time);
      g.gain.setValueAtTime(0.0001, time);
      g.gain.linearRampToValueAtTime(0.045, time + 0.22);
      g.gain.exponentialRampToValueAtTime(0.0001, time + dur + 0.2);
      osc.connect(g);
      g.connect(master);
      osc.start(time);
      osc.stop(time + dur + 0.25);
    }
  }

  function playKick(time) {
    if (!ac || !master) return;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(125, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);
    g.gain.setValueAtTime(0.18, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
    osc.connect(g);
    g.connect(master);
    osc.start(time);
    osc.stop(time + 0.18);
  }

  function scheduleLoop() {
    if (!playing || trackId === "none" || trackId === "custom") return;
    const song = SONGS[trackId];
    if (!song || !ac) return;

    const secPerBeat = 60 / song.bpm;
    const lookahead = 0.25;

    while (nextBeatTime < ac.currentTime + lookahead) {
      const beatMod = currentBeat % song.loopBeats;

      for (const [b, note, durB, vel] of song.melody) {
        if (Math.abs(b - beatMod) < 0.01) {
          playNote(NOTE_FREQ[note], nextBeatTime, durB * secPerBeat, vel, song.tone);
        }
      }
      for (const [b, notes, durB] of song.chords) {
        if (Math.abs(b - beatMod) < 0.01) {
          playPadChord(notes, nextBeatTime, durB * secPerBeat);
        }
      }
      if (song.drums && Math.abs(beatMod % 1) < 0.01) {
        playKick(nextBeatTime);
      }

      // Advance in quarter-beat steps so 0.25 / 0.5 / 0.75 notes align cleanly
      currentBeat = Math.round((currentBeat + 0.25) * 100) / 100;
      nextBeatTime += secPerBeat * 0.25;
    }
  }

  function stopSynth() {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
  }

  function stopCustomAudio() {
    if (corsAudioEl) corsAudioEl.pause();
    if (plainAudioEl) plainAudioEl.pause();
    activeAudioEl = null;
  }

  function ensureCorsAudio(src) {
    ensureContext();
    if (!corsAudioEl) {
      corsAudioEl = document.createElement("audio");
      corsAudioEl.loop = true;
      corsAudioEl.preload = "auto";
      corsAudioEl.crossOrigin = "anonymous";
      corsAudioEl.addEventListener("ended", () => {
        if (!corsAudioEl.loop && activeAudioEl === corsAudioEl) { playing = false; notify(); }
      });
    }
    if (corsAudioEl.src !== src) corsAudioEl.src = src;
    corsAudioEl.volume = volume;
    if (ac && !mediaSourceConnected && ac.createMediaElementSource) {
      try {
        const node = ac.createMediaElementSource(corsAudioEl);
        node.connect(master);
        mediaSourceConnected = true;
      } catch (_) {}
    }
    return corsAudioEl;
  }

  function ensurePlainAudio(src) {
    if (!plainAudioEl) {
      plainAudioEl = document.createElement("audio");
      plainAudioEl.loop = true;
      plainAudioEl.preload = "auto";
      plainAudioEl.addEventListener("ended", () => {
        if (!plainAudioEl.loop && activeAudioEl === plainAudioEl) { playing = false; notify(); }
      });
    }
    if (plainAudioEl.src !== src) plainAudioEl.src = src;
    plainAudioEl.volume = volume;
    return plainAudioEl;
  }

  async function play() {
    if (trackId === "none") {
      playing = false;
      notify();
      return false;
    }
    const ctx = ensureContext();
    if (ctx && ctx.state === "suspended") {
      try { await ctx.resume(); } catch (_) {}
    }

    stopSynth();
    stopCustomAudio();

    if (trackId === "custom" && customSrc) {
      try {
        const el = ensureCorsAudio(customSrc);
        activeAudioEl = el;
        await el.play();
        playing = true;
      } catch (_) {
        // Fallback if remote server blocks CORS (plays directly via speakers)
        try {
          const el2 = ensurePlainAudio(customSrc);
          activeAudioEl = el2;
          await el2.play();
          playing = true;
        } catch (__) {
          playing = false;
        }
      }
      notify();
      return playing;
    }

    if (!SONGS[trackId]) trackId = "birthday";
    currentBeat = 0;
    nextBeatTime = ctx ? ctx.currentTime + 0.05 : 0;
    playing = true;
    scheduleLoop();
    schedulerTimer = setInterval(scheduleLoop, 45);
    notify();
    return true;
  }

  function pause() {
    playing = false;
    stopSynth();
    stopCustomAudio();
    notify();
  }

  function toggle() {
    if (playing) { pause(); return Promise.resolve(false); }
    return play();
  }

  function setTrack(id, restartIfPlaying = true) {
    trackId = id || "none";
    if (trackId === "none") {
      pause();
      return;
    }
    if (playing && restartIfPlaying) play();
    else notify();
  }

  function setCustomAudio(src, label = "Custom Song") {
    customSrc = src || "";
    customLabel = label || "Custom Song";
    if (customSrc) {
      trackId = "custom";
      if (playing) play();
      else notify();
    }
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, Number(v)));
    if (master && ac) master.gain.setTargetAtTime(volume, ac.currentTime, 0.03);
    if (corsAudioEl) corsAudioEl.volume = volume;
    if (plainAudioEl) plainAudioEl.volume = volume;
  }

  function getEnergy() {
    if (!playing) return 0;
    if (!analyser || !freqData) return 0.25;
    analyser.getByteFrequencyData(freqData);
    let sum = 0;
    const bins = Math.min(12, freqData.length);
    for (let i = 0; i < bins; i++) sum += freqData[i];
    return Math.min(1, sum / (bins * 180));
  }

  function getStream() {
    ensureContext();
    return streamDest ? streamDest.stream : null;
  }

  function notify() {
    if (typeof onStateChange === "function") {
      onStateChange({ playing, trackId, customSrc, customLabel, volume });
    }
  }

  window.AsciiMusic = {
    SONGS,
    play,
    pause,
    toggle,
    setTrack,
    setCustomAudio,
    setVolume,
    getEnergy,
    getStream,
    isPlaying: () => playing,
    getState: () => ({ playing, trackId, customSrc, customLabel, volume }),
    onChange: (fn) => { onStateChange = fn; },
  };
})();
