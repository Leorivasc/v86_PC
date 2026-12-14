// The sound of the PC as samples: the PC speaker (a square wave from the timer) and the
// digital output of the Sound Blaster. Everything follows the time of the PC, so the same
// run gives the same samples. There is no FM (AdLib) sound.
(function (root) {
  "use strict";

  const SAMPLE_RATE = 48000;
  const TIMER_HZ = 1193181.6;
  const SPEAKER_LEVEL = 0.2;

  function create() {
    let rendered = 0; // samples since the start
    let gate = false, hz = 0, phase = 0;
    let rate = 22050;
    let queue = [], at = 0, queued = 0; // digital sound: [left, right] blocks
    let left = [], right = [], heard = false;

    // Makes the samples up to `ms` of the PC's time.
    function render(ms) {
      const end = Math.floor(ms * SAMPLE_RATE / 1000);
      for (; rendered < end; rendered++) {
        let l = 0, r = 0;
        if (gate && hz > 0 && hz < SAMPLE_RATE / 2) {
          phase = (phase + hz / SAMPLE_RATE) % 1;
          l = r = phase < 0.5 ? SPEAKER_LEVEL : -SPEAKER_LEVEL;
        }
        if (queue.length) {
          const block = queue[0], i = Math.floor(at);
          l += block[0][i];
          r += block[1][i];
          at += rate / SAMPLE_RATE;
          if (at >= block[0].length) {
            queued -= block[0].length;
            at -= block[0].length;
            queue.shift();
            if (!queue.length) at = 0;
          }
        }
        if (l || r) heard = true;
        left.push(l);
        right.push(r);
      }
    }

    return {
      render,
      // The samples since the last take(), or null when they are all silent.
      take() {
        const sound = heard ? { left: Float32Array.from(left), right: Float32Array.from(right) } : null;
        left = [];
        right = [];
        heard = false;
        return sound;
      },
      speakerGate(on) { gate = !!on; },
      // Channel 2 of the timer: only mode 3 (square wave) makes a tone.
      speakerTone(mode, reload) { hz = mode === 3 ? TIMER_HZ / (reload || 65536) : 0; },
      dacRate(value) { if (value > 0) rate = value; },
      dacData(l, r) {
        if (!l.length) return;
        queue.push([Float32Array.from(l), Float32Array.from(r)]);
        queued += l.length;
      },
      // How much digital sound waits to be played.
      dacQueuedMs: () => Math.max(0, queued - at) * 1000 / rate,
      reset() {
        gate = false;
        hz = phase = at = queued = 0;
        queue = [];
      },
    };
  }

  const api = { create, SAMPLE_RATE };
  root.V86_PCAudioMix = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
