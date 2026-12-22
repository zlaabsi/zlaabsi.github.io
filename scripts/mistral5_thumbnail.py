#!/usr/bin/env python3
"""Thumbnail of the Mistral 5 article: its figure 15, one block in relief
(Flash, block 5), as a standalone SVG. It is taken from the figure module
itself, run in headless Chrome, so the thumbnail cannot drift from the figure.

    hugo server            # the page must be served on localhost:1313
    python3 scripts/mistral5_thumbnail.py

Writes static/images/mistral5/block.svg. Run scripts/generate_og_cards.py after it.
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
HARNESS = ROOT / "static" / "mistral5" / "_thumbnail.html"
OUT = ROOT / "static" / "images" / "mistral5" / "block.svg"
URL = "http://localhost:1313/mistral5/_thumbnail.html"

PAGE = r"""<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/olala/olala.css"><link rel="stylesheet" href="/mistral5/m5.css">
<body style="background:#fff;width:1100px"><figure class="ol-fig m5-fig" id="fig-block"><div class="ol-stage"></div></figure>
<script type="module">
import mount from "/mistral5/js/fig-block.js";
await mount(document.querySelector(".ol-stage"));
await new Promise((r) => setTimeout(r, 300));
const src = document.querySelector("#fig-block svg");
const out = src.cloneNode(true);
const a = [...src.querySelectorAll("*")], b = [...out.querySelectorAll("*")];
const r = (v) => String(v).replace(/-?\d+\.\d+/g, (n) => String(Math.round(+n * 10) / 10));
a.forEach((el, i) => {
  const t = b[i], cs = getComputedStyle(el);
  if (el.classList.contains("ol-hit")) return t.setAttribute("data-drop", "1");
  if (el.tagName !== "g") {
    t.setAttribute("fill", cs.fill);
    if (cs.stroke !== "none") { t.setAttribute("stroke", cs.stroke); t.setAttribute("stroke-width", r(parseFloat(cs.strokeWidth))); }
  }
  if (cs.opacity !== "1") t.setAttribute("opacity", r(cs.opacity));
  if (el.tagName === "text" || el.tagName === "tspan") {
    t.setAttribute("font-size", r(parseFloat(cs.fontSize)));
    t.setAttribute("font-weight", cs.fontWeight);
    if (cs.paintOrder.includes("stroke")) t.setAttribute("paint-order", "stroke");
    if (cs.strokeLinejoin !== "miter") t.setAttribute("stroke-linejoin", cs.strokeLinejoin);
  }
  for (const n of ["class", "style", "data-g", "tabindex", "role"]) t.removeAttribute(n);
  for (const n of ["d", "transform", "x", "y", "dy"]) if (t.hasAttribute(n)) t.setAttribute(n, r(t.getAttribute(n)));
});
out.querySelectorAll("[data-drop]").forEach((e) => e.remove());
const X = -16, Y = -14, W = 792, H = 528; // 3:2, as the other thumbnails, with a margin around the drawing
out.setAttribute("xmlns", "http://www.w3.org/2000/svg");
out.setAttribute("viewBox", `${X} ${Y} ${W} ${H}`);
out.setAttribute("width", W); out.setAttribute("height", H);
out.setAttribute("font-family", '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
for (const n of ["class", "style", "role"]) out.removeAttribute(n);
out.setAttribute("aria-label", "One block of Mistral 5 Flash in relief: three stream lanes, the mixer, the shared expert and the routed experts, joined by ribbons whose width is the learned gate");
const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
for (const [k, v] of Object.entries({ x: X, y: Y, width: W, height: H, fill: "#ffffff" })) bg.setAttribute(k, v);
out.insertBefore(bg, out.firstChild);
const pre = document.createElement("pre");
pre.id = "result";
pre.textContent = new XMLSerializer().serializeToString(out).replace(/>\s+</g, "><");
document.body.replaceChildren(pre);
</script>"""


def main() -> None:
    HARNESS.write_text(PAGE)
    try:
        dom = subprocess.run(
            [CHROME, "--headless=new", "--disable-gpu", "--window-size=1200,1000", "--virtual-time-budget=20000", "--dump-dom", URL],
            capture_output=True, text=True, timeout=120,
        ).stdout
    finally:
        HARNESS.unlink()
    found = re.search(r'<pre id="result">(.*?)</pre>', dom, re.S)
    if not found:
        sys.exit("the figure did not render: is `hugo server` running on localhost:1313?")
    svg = found.group(1).replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&amp;", "&")
    if "block 5" not in svg:
        sys.exit("unexpected figure state: the thumbnail is block 5 of Flash")
    OUT.write_text(svg + "\n")
    print(f"{OUT.relative_to(ROOT)}  {len(svg) / 1000:.1f} kB")


if __name__ == "__main__":
    main()
