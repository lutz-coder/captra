// Sorting game ("Buch oder Hörbuch?"): swipe a card (phone), arrow keys or buttons (Mac).
// This file only does the movement. It passes the decision on to the page:
//   setupSwipe((choice) => …)   choice: "left" (book) | "right" (audiobook) | "skip" | "undo"

const THRESHOLD = 90;   // so weit (Pixel) muss man wischen

export function setupSwipe(onChoice) {
  let drag = null;
  let flying = false;
  const card = () => document.getElementById("swipe-card");
  const active = () => document.body.dataset.page === "formats" && !document.getElementById("game").hidden;

  function fly(choice) {
    const c = card();
    if (choice === "undo" || !c) {
      if (choice === "undo") onChoice("undo");
      return;
    }
    if (flying) return;
    flying = true;
    const x = choice === "left" ? -1 : choice === "right" ? 1 : 0;
    c.style.transition = "transform .28s ease-in, opacity .28s ease-in";
    c.style.setProperty("--dx", x * 160);
    c.style.transform = x ? `translate(${x * 140}%, -4%) rotate(${x * 24}deg)` : "translateY(-30%) scale(.9)";
    c.style.opacity = "0";
    setTimeout(() => { flying = false; onChoice(choice); }, 260);
  }

  document.addEventListener("pointerdown", (e) => {
    const c = e.target.closest && e.target.closest("#swipe-card");
    if (!c || flying || e.button > 0) return;
    drag = { x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId };
    c.setPointerCapture(e.pointerId);
    c.style.transition = "none";
    c.classList.add("dragging");
  });

  document.addEventListener("pointermove", (e) => {
    const c = card();
    if (!drag || !c || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x;
    const dy = (e.clientY - drag.y) * 0.3;
    c.style.transform = `translate(${drag.dx}px, ${dy}px) rotate(${drag.dx / 14}deg)`;
    c.style.setProperty("--dx", drag.dx);
  });

  function release() {
    const c = card();
    if (!drag || !c) { drag = null; return; }
    c.classList.remove("dragging");
    const dx = drag.dx;
    drag = null;
    if (Math.abs(dx) > THRESHOLD) { fly(dx < 0 ? "left" : "right"); return; }
    c.style.transition = "transform .25s cubic-bezier(.3,1.6,.5,1)";
    c.style.transform = "";
    c.style.setProperty("--dx", 0);
  }
  document.addEventListener("pointerup", release);
  document.addEventListener("pointercancel", release);

  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-swipe]");
    if (b) fly(b.dataset.swipe);
  });

  document.addEventListener("keydown", (e) => {
    if (!active() || e.metaKey || e.ctrlKey || e.oldKey) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const keys = { ArrowLeft: "left", ArrowRight: "right", ArrowDown: "skip", z: "undo", Z: "undo", Backspace: "undo" };
    const choice = keys[e.key];
    if (!choice) return;
    e.preventDefault();
    const btn = document.querySelector(`[data-swipe="${choice}"]`);
    if (btn) { btn.classList.add("pressed"); setTimeout(() => btn.classList.remove("pressed"), 150); }
    fly(choice);
  });
}
