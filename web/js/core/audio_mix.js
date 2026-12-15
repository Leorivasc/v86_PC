// The sound of the PC as samples: the PC speaker (a square wave from the timer), the
// digital output of the Sound Blaster and its FM synthesizer (adlib.js). Everything follows
// the time of the PC, so the same run gives the same samples.
(function (root) {
  "use strict";

  const SAMPLE_RATE = 48000;
  const TIMER_HZ = 1193181.6;
  const SPEAKER_LEVEL = 0.2;
  // The chip's samples are 16-bit; one voice uses only a part of that, so they are louder here.
  const FM_GAIN = 2 / 32768;

  // `fm` (optional) is the card of adlib.js.
  function create(fm) {
    let rendered = 0; // samples since the start
    let gate = false, hz = 0, phase = 0;
    let rate = 22050;
    let queue = [], at = 0, queued = 0; // digital sound: [left, right] blocks
    let left = [], right = [], heard = false;

    // Makes the samples up to `ms` of the PC's time.
    function render(ms) {
      const end = Math.floor(ms * SAMPLE_RATE / 1000);
      let music = null, from = 0; // FM samples, and the sample number of their first one
      for (; rendered < end; rendered++) {
        let l = 0, r = 0;
        if (fm && (!music || 2 * (rendered - from) >= music.length)) {
          music = fm.generate(end - rendered);
          from = rendered;
        }
        if (music) {
          l = music[2 * (rendered - from)] * FM_GAIN;
          r = music[2 * (rendered - from) + 1] * FM_GAIN;
        }
        if (gate && hz > 0 && hz < SAMPLE_RATE / 2) {
          phase = (phase + hz / SAMPLE_RATE) % 1;
          const level = phase < 0.5 ? SPEAKER_LEVEL : -SPEAKER_LEVEL;
          l += level;
          r += level;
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
      // What the machine must keep in a snapshot. Waiting samples are not kept.
      getState: () => ({ gate, hz, rate }),
      // Sets the state, and continues at the time `ms` of the next render().
      setState(state, ms) {
        ({ gate, hz, rate } = state);
        rendered = Math.floor(ms * SAMPLE_RATE / 1000);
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
