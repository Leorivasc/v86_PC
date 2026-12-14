// V86_PCRunLoop: runs the frames of the PC that real time asks for.
// A fast host draws every frame and waits between them. A slow host runs two frames for
// each picture, draws only the frame that it shows, and does not wait.
(function (root) {
  "use strict";

  // The most frames for one picture.
  const FRAMES_PER_PICTURE = 2;
  // A host that is more than this behind drops the rest.
  const MOST_OWED = 4;
  const WAIT_MS = 8;

  // options: framesPerSecond, now() in ms, later(fn, ms), soon(fn) (no minimum wait, but
  // messages can come first), step(draw) -> Promise, show(), failed(error).
  function create(options) {
    const { framesPerSecond, now, later, soon, step, show, failed } = options;
    // Each start or stop ends the chain of calls that ran before.
    let chain = 0;
    let owed = 0;
    let last = 0;

    async function turn(mine) {
      if (mine !== chain) return;
      const time = now();
      owed = Math.min(MOST_OWED, owed + (time - last) * framesPerSecond / 1000);
      last = time;
      const frames = Math.min(FRAMES_PER_PICTURE, Math.floor(owed));
      try {
        for (let i = 0; i < frames; i++) {
          await step(i === frames - 1);
          if (mine !== chain) return;
          owed--;
        }
        if (frames) show();
      } catch (error) {
        chain++;
        failed(error);
        return;
      }
      // The time that the frames took is owed too.
      if (owed + (now() - last) * framesPerSecond / 1000 >= 1) soon(() => turn(mine));
      else later(() => turn(mine), WAIT_MS);
    }

    return {
      start() {
        chain++;
        owed = 0;
        last = now();
        turn(chain);
      },
      stop() { chain++; },
    };
  }

  const api = { create };
  root.V86_PCRunLoop = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
