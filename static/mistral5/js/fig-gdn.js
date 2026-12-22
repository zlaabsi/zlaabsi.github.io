// Gated DeltaNet and Gated DeltaProduct, side by side.
// 2D: two wiring diagrams that differ in two places are compared by eye, box
// for box. Redrawn from figure 4 of Sebastian Raschka's "Mistral 5 Architecture
// Notes". The two differences are in the reference code: `num_householder: 3`
// in params.json, and `RMSNormGated(..., norm_before_gate=False)` in gdp.py.

import { scaffold, svg, group, note } from "../../olala/js/core.js";
import { gdp } from "./wiring.js";

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const H = 480;
  const s = svg(canvas, W, H, "Wiring of a Gated DeltaNet layer and of a Gated DeltaProduct layer: one or three delta-rule updates per token, RMSNorm before or after the output gate");
  const col = (x0, title, sub, opts, lines) => {
    s.append("text").attr("class", "ol-th").attr("x", x0 + 95).attr("y", 26).attr("text-anchor", "middle").text(title);
    s.append("text").attr("class", "ol-t2").attr("x", x0 + 95).attr("y", 44).attr("text-anchor", "middle").text(sub);
    gdp(s, x0, 74, opts);
    lines.forEach((ln, i) => s.append("text").attr("x", x0 + 95).attr("y", 448 + i * 18).attr("text-anchor", "middle").attr("class", i ? "ol-t2" : null).text(ln));
  };
  col(60, "Gated DeltaNet", "as used in Qwen3-Next", { updates: 1, normAfterGate: false }, ["one write to the memory per token", "normalised, then gated"]);
  s.append("line").attr("x1", W / 2).attr("x2", W / 2).attr("y1", 20).attr("y2", H - 20).attr("stroke", "var(--ol-rule)");
  col(420, "Gated DeltaProduct", "Mistral 5", { updates: 3, normAfterGate: true }, ["three writes to the same memory per token", "gated, then normalised"]);

  note(group(panel))(
    `<p>The two layers have the same parts in the same order, with two exceptions. The delta rule runs three times per token on one memory instead of once, each time with its own key, value and step size. And the output is multiplied by the gate before it is normalised, where Qwen3-Next normalises first.</p><p>Data enters at the bottom. The first projection also produces the gate, which is why its wire leaves from there.</p><p class="ol-src">Redrawn from figure 4 of Sebastian Raschka's notes. Both differences are stated by the reference code: <code>num_householder: 3</code> and <code>norm_before_gate=False</code>.</p>`
  );
}
