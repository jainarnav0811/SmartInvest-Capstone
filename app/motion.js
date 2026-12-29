/* Shared by the app, the sector atlas and the paper order ticket. */
(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = matchMedia("(hover: hover) and (pointer: fine)");
  const groups = ".motion-tabs,.wi-switch,.si-phone-tabs,.si-wi-pills,.si-cw-rpills,nav:not(.segTrack)";
  const toggles = ".si-res-chip,.si-indicator-toggle,.si-wl-result,.si-rat-opt,#si-theme-toggle,input[type=checkbox],.si-cw-dchip,.si-cw-gchip,#buy-side,#sell-side,#summary [data-move]";
  const tiles = ".si-res-ret,.wi-choices button,.si-cw-spill";
  const magnetic = ".wi-actions button,.si-res-actions button:not(.si-res-btn-primary):not([aria-pressed]),.wi-first button,#details #peers";
  const animations = new WeakMap();

  function animate(el, frames, duration) {
    animations.get(el)?.cancel();
    animations.set(el, el.animate(frames, { duration, easing: "cubic-bezier(.2,.82,.22,1)" }));
  }

  // Capture the old selection before React commits the next one.
  function glide(el) {
    const parent = el.parentElement;
    if (!parent.matches(groups)) return;
    const previous = parent.querySelector(":scope > button:is([aria-pressed=true],[aria-current=page]),:scope > button:has(>span.absolute)");
    if (!previous || previous === el) return;
    const before = (previous.querySelector("span.absolute") || previous).getBoundingClientRect();
    requestAnimationFrame(() => {
      if (!el.isConnected || reduced.matches) return;
      const underline = el.querySelector("span.absolute");
      if (!underline && !el.matches("[aria-pressed=true],[aria-current=page]")) return;
      const after = (underline || el).getBoundingClientRect();
      if (!after.width) return;
      const dx = before.left - after.left + (before.width - after.width) / 2;
      if (underline) {
        animate(underline, { translate: [dx + "px 0", "0px 0"] }, 300);
        return;
      }
      const style = getComputedStyle(el);
      const bg = style.backgroundImage === "none" ? style.backgroundColor : style.backgroundImage;
      if (bg === "rgba(0, 0, 0, 0)") return;
      const dy = previous.offsetTop - el.offsetTop;
      el.style.setProperty("--pill", bg);
      el.style.setProperty("--dx", dx + "px");
      el.style.setProperty("--dy", dy + "px");
      el.style.setProperty("--ratio", before.width / after.width);
      el.classList.add("motion-glide");
    });
  }

  for (const type of ["animationend", "animationcancel"]) {
    document.addEventListener(type, event => {
      if (event.animationName !== "siGlide") return;
      event.target.classList.remove("motion-glide");
      for (const name of ["--pill","--dx","--dy","--ratio"]) event.target.style.removeProperty(name);
    });
  }

  document.addEventListener("click", event => {
    if (reduced.matches) return;
    const el = event.target.closest("button,input[type=checkbox]");
    if (!el || el.disabled) return;
    const heart = el.querySelector(".motion-heart");
    if (heart || el.matches(toggles)) {
      animate(heart || el, { scale: ["1", "1.09 .85", ".96 1.08", "1"] }, heart ? 380 : 260);
    }
    const dialog = el.closest(".si-wl")?.querySelector("dialog:not([open])");
    if (dialog) {
      const box = el.getBoundingClientRect();
      requestAnimationFrame(() => {
        if (!dialog.open) return;
        const rect = dialog.getBoundingClientRect();
        const x = box.left + box.width / 2 - rect.left;
        const y = box.top + box.height / 2 - rect.top;
        dialog.style.setProperty("--origin", x + "px " + y + "px");
      });
    }
    glide(el);
  }, true);

  // Sample pointer position once per display frame. Cache geometry on entry and
  // stop scheduling frames as soon as the pointer and the tile have settled.
  let target, box, tile, frame, latest, previous, lastTime;
  let x = 0, y = 0, angle = 0, speed = 0;
  const clamp = value => Math.max(-.5, Math.min(.5, value));

  function leave() {
    if (!target) return;
    cancelAnimationFrame(frame);
    target.style.removeProperty("translate");
    target.style.removeProperty("rotate");
    target = previous = latest = frame = lastTime = null;
    x = y = angle = speed = 0;
  }

  function draw(time) {
    frame = null;
    if (!target.isConnected) return leave();
    const dt = lastTime ? Math.min(50, time - lastTime) : 8;
    lastTime = time;
    const ease = 1 - Math.exp(-dt / 42);
    const dx = clamp((latest.clientX - box.left) / box.width - .5);
    const dy = clamp((latest.clientY - box.top) / box.height - .5);
    if (tile && previous && previous !== latest) {
      const distance = Math.hypot(latest.clientX - previous.clientX, latest.clientY - previous.clientY);
      speed = Math.min(1, distance / Math.max(1, latest.timeStamp - previous.timeStamp) / 1.3);
    } else {
      speed *= Math.exp(-dt / 65);
    }
    previous = latest;
    const tx = tile ? 0 : dx * 8;
    const ty = tile ? -1 - speed * 3 : dy * 6;
    const rotation = tile ? dx * speed * 1.6 : 0;
    x += (tx - x) * ease;
    y += (ty - y) * ease;
    angle += (rotation - angle) * ease;
    target.style.translate = x.toFixed(2) + "px " + y.toFixed(2) + "px";
    if (tile) target.style.rotate = angle.toFixed(2) + "deg";
    if (speed > .01 || Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(rotation - angle) > .03) {
      frame = requestAnimationFrame(draw);
    } else {
      lastTime = null;
    }
  }

  document.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse" || reduced.matches || !pointer.matches) return;
    const next = event.target.closest(tiles + "," + magnetic);
    if (next === target) return;
    leave();
    if (!next || next.disabled) return;
    box = next.getBoundingClientRect();
    if (!box.width || !box.height) return;
    target = next;
    tile = target.matches(tiles);
    latest = event;
    frame = requestAnimationFrame(draw);
  }, { passive: true });

  document.addEventListener("pointermove", event => {
    if (!target) return;
    latest = event;
    if (frame === null) frame = requestAnimationFrame(draw);
  }, { passive: true });

  for (const type of ["blur", "resize", "scroll", "pointercancel"]) {
    window.addEventListener(type, leave, { capture: true, passive: true });
  }
  document.addEventListener("pointerleave", leave);
  reduced.addEventListener("change", leave);
  pointer.addEventListener("change", leave);
})();
