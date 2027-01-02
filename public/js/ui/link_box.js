// A login link to hand over: QR code, the address, "Kopieren" and (where the device can) "Teilen". Used for a new
// device and for invites (ui/pages/invite.js, ui/access_page.js). The link is shown once, the server keeps only its hash.
// The QR code generator (vendor/qrcode.js) is loaded when first needed; nothing goes over the network for the code.
import { t } from "../i18n.js";
import { el, esc, on } from "./dom.js";

// The link as a QR code (SVG): error correction M is enough for a screen
export function qrSvg(qrcode, text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

// box: id of the element to fill. shareTitle: title in the share sheet. note: how long the link works
export async function showLinkBox(box, { link, shareTitle, note }) {
  const { default: qrcode } = await import("../../vendor/qrcode.js");
  const target = el(box);
  target.innerHTML = `<div class="device-qr" role="img" aria-label="QR-Code">${qrSvg(qrcode, link)}</div>`
    + `<div class="invite-result"><input class="text-input" type="text" readonly value="${esc(link)}" aria-label="Link">`
    + `<button type="button" class="pill" data-link-copy>Kopieren</button>`
    + (navigator.share ? `<button type="button" class="pill" data-link-share="${esc(shareTitle)}">Teilen</button>` : "")
    + `</div><p class="note">${esc(note)}</p>`;
  target.hidden = false;
}

export function hideLinkBox(box) {
  el(box).hidden = true;
  el(box).innerHTML = "";
}

const inputOf = (button) => button.closest(".link-box").querySelector("input");

export function setup() {
  on("click", "[data-link-copy]", async (event, button) => {
    const input = inputOf(button);
    try {
      await navigator.clipboard.writeText(input.value);
      button.textContent = t("Kopiert.");
    } catch {
      input.select();
    }
  });
  on("click", "[data-link-share]", (event, button) => navigator.share({ title: button.dataset.linkShare, url: inputOf(button).value }).catch(() => {}));
}
