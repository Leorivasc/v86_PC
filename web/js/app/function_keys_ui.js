// Function keys overlay: F1 to F12 across the top of the screen. The bar fades in while the
// pointer is over that band (or for a few seconds after a touch, because touch screens have no
// hover). Each key sends the same KeyboardEvent.code value as the physical keyboard. Several
// keys can be held at the same time, one for each pointer.
(function (root) {
  "use strict";

  const TOUCH_HIDE_MS = 3000;     // how long the bar stays after a touch

  // zone: the band with the .functionKey buttons. keyDown(code) and keyUp(code) send a key.
  function init({ zone, keyDown, keyUp, focusScreen }) {
    const held = new Map();           // pointerId -> button
    let hideTimer = 0;

    const setVisible = (visible) => zone.classList.toggle("visible", visible);

    function release(pointerId) {
      const button = held.get(pointerId);
      if (!button) return;
      held.delete(pointerId);
      button.classList.remove("pressed");
      keyUp(button.dataset.code);
    }

    zone.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch") return;
      clearTimeout(hideTimer);
      setVisible(true);
    });
    zone.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch" && held.size === 0) setVisible(false);
    });

    zone.addEventListener("pointerdown", (e) => {
      const button = e.target.closest(".functionKey");
      const wasVisible = zone.classList.contains("visible");
      if (e.pointerType === "touch") {
        // A touch first shows the bar; a touch on a key that is shown presses it.
        clearTimeout(hideTimer);
        setVisible(true);
        hideTimer = setTimeout(() => { if (held.size === 0) setVisible(false); }, TOUCH_HIDE_MS);
      }
      e.preventDefault(); // the keyboard stays on the screen
      focusScreen();
      if (!button || !wasVisible) return;
      try { button.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
      release(e.pointerId);
      held.set(e.pointerId, button);
      button.classList.add("pressed");
      keyDown(button.dataset.code);
    });

    function onPointerEnd(e) {
      release(e.pointerId);
      if (e.pointerType !== "touch" && held.size === 0 && !zone.matches(":hover")) setVisible(false);
    }
    zone.addEventListener("pointerup", onPointerEnd);
    zone.addEventListener("pointercancel", onPointerEnd);
    zone.addEventListener("lostpointercapture", onPointerEnd);
  }

  root.V86_PCFunctionKeys = { init };
})(window);
