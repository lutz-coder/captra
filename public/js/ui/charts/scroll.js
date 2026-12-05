// Wide charts (Mac and phone): swipeable, with a fixed axis on the left.
//
// If a chart has more points or bars than fit on the screen, prepareScroll() makes
// it wider and puts it into a box that can be swiped sideways. The axis on the left (numbers
// and labels) is copied after every draw into a small image of its own that stays put.
// At the start the far right is visible, i.e. the newest. If the chart fits, everything stays normal.

// canvas: the chart, width: it should be at least this wide (pixels), 0 = never swipe
export function prepareScroll(canvas, width) {
  const box = canvas.closest(".chart-box");
  let inner = canvas.parentElement.classList.contains("chart-inner") ? canvas.parentElement : null;
  if (!box || !width || width <= box.clientWidth + 8) {
    if (inner) inner.parentElement.replaceWith(canvas);   // back to normal
    box?.querySelector("canvas.y-axis")?.remove();
    box?.classList.remove("scrolling");
    delete canvas.dataset.sticky;
    return;
  }
  if (!inner) {
    const scroller = document.createElement("div");
    scroller.className = "chart-scroll";
    inner = document.createElement("div");
    inner.className = "chart-inner";
    canvas.replaceWith(scroller);
    scroller.appendChild(inner);
    inner.appendChild(canvas);
  }
  inner.style.width = `${Math.round(width)}px`;
  box.classList.add("scrolling", "at-end");   // at the start far right (the newest)
  canvas.dataset.sticky = "1";
  requestAnimationFrame(() => { inner.parentElement.scrollLeft = inner.scrollWidth; });
}

// Chart.js plugin: after every draw copy the axis on the left into an image of its own
export const stickyAxis = {
  id: "stickyAxis",
  afterRender(chart) {
    const canvas = chart.canvas;
    if (!canvas.dataset.sticky || !chart.chartArea) return;
    const box = canvas.closest(".chart-box");
    let axis = box.querySelector("canvas.y-axis");
    if (!axis) {
      axis = document.createElement("canvas");
      axis.className = "y-axis";
      box.appendChild(axis);
    }
    const ratio = chart.currentDevicePixelRatio || window.devicePixelRatio || 1;
    const width = Math.ceil(chart.chartArea.left) + 2;
    const extra = 14;   // cover a little wider at the bottom, so no half labels peek out
    const baseline = Math.ceil(chart.chartArea.bottom) + 7;   // + 7: the lower half of the "0" at the axis
    const height = canvas.clientHeight;
    axis.width = (width + extra) * ratio;
    axis.height = height * ratio;
    axis.style.width = `${width + extra}px`;
    axis.style.height = `${height}px`;
    const ctx = axis.getContext("2d");
    ctx.clearRect(0, 0, axis.width, axis.height);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--surface").trim() || "#fff";   // Karten-Farbe
    ctx.fillRect(0, 0, width * ratio, baseline * ratio);
    ctx.drawImage(canvas, 0, 0, width * ratio, baseline * ratio, 0, 0, width * ratio, baseline * ratio);
    // only background at the bottom: labels vanish behind the axis instead of peeking out halfway
    ctx.fillRect(0, baseline * ratio, (width + extra) * ratio, (height - baseline) * ratio);
  },
};

// Hide the shadow on the right ("there is more") when swiped all the way to the right
document.addEventListener("scroll", (event) => {
  const scroller = event.target;
  if (!scroller.classList || !scroller.classList.contains("chart-scroll")) return;
  const atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2;
  scroller.parentElement.classList.toggle("at-end", atEnd);
}, true);
