// Plays the sound that the worker sends: stereo blocks at 48000 Hz, one after the other,
// a short time ahead of the audio clock.
(function (root) {
  "use strict";

  const LEAD_S = 0.06;   // how far ahead of the clock a sound starts
  const MAX_LEAD_S = 0.3; // more than this waiting: blocks are dropped, so sound does not lag

  function create(sampleRate) {
    let context = null;
    let next = 0;
    let enabled = true;
    let played = 0; // samples

    return {
      // Call it from a click or a key: the browser allows sound only then.
      resume() {
        const AudioContext = root.AudioContext || root.webkitAudioContext;
        if (!enabled || !AudioContext) return;
        if (!context) context = new AudioContext();
        context.resume();
      },
      play(left, right) {
        if (!enabled || !context || context.state !== "running") return;
        const now = context.currentTime;
        if (next < now) next = now + LEAD_S;
        if (next > now + MAX_LEAD_S) return;
        const buffer = context.createBuffer(2, left.length, sampleRate);
        buffer.copyToChannel(left, 0);
        buffer.copyToChannel(right, 1);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(next);
        next += buffer.duration;
        played += left.length;
      },
      setEnabled(value) {
        enabled = !!value;
        if (enabled) this.resume(); else if (context) context.suspend();
      },
      played: () => played,
      state: () => (context ? context.state : "none"),
    };
  }

  root.V86_PCSound = { create };
})(window);
