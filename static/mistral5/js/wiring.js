// Wiring diagrams shared by several figures: the inside of a Gated DeltaProduct
// layer, of a sparse multi-query attention layer, and of a latent mixture of
// experts with or without the shortcut. The layouts follow the drawings in
// Sebastian Raschka's "Mistral 5 Architecture Notes" (figures 1, 2, 4 and 5),
// redrawn with this site's marks. Data flows from the bottom to the top.

import { arrow } from "../../olala/js/core.js";

// A box with one or two centred lines of text. With two lines the first is a
// heading, unless `plain` says the two lines are one name.
export function node(g, cx, cy, w, h, lines, cls = "ol-box", attrs = {}, plain = false) {
  const grp = g.append("g");
  const r = grp.append("rect").attr("class", cls).attr("x", cx - w / 2).attr("y", cy - h / 2).attr("width", w).attr("height", h).attr("rx", 6);
  for (const [k, v] of Object.entries(attrs)) r.attr(k, v);
  const L = [].concat(lines);
  L.forEach((ln, i) => {
    grp
      .append("text")
      .attr("x", cx)
      .attr("y", cy + 4.5 + (i - (L.length - 1) / 2) * 16)
      .attr("text-anchor", "middle")
      .attr("font-weight", i === 0 && L.length > 1 && !plain ? 600 : null)
      .text(ln);
  });
  return grp;
}

// A round operator: a product, a sum, or a gate.
export function op(g, cx, cy, sym) {
  g.append("circle").attr("class", "ol-box").attr("cx", cx).attr("cy", cy).attr("r", 11);
  if (sym === "σ") g.append("text").attr("class", "ol-mi").attr("x", cx).attr("y", cy + 4).attr("text-anchor", "middle").attr("font-size", 13).text("σ");
  else {
    const d = sym === "×" ? `M${cx - 6},${cy - 6}L${cx + 6},${cy + 6}M${cx - 6},${cy + 6}L${cx + 6},${cy - 6}` : `M${cx - 7},${cy}H${cx + 7}M${cx},${cy - 7}V${cy + 7}`;
    g.append("path").attr("d", d).attr("fill", "none").attr("stroke", "var(--ol-ink)").attr("stroke-width", 1.6);
  }
}

// A wire through the given points, without a head.
export function wire(g, pts, stroke = "var(--ol-ink2)", width = 1.6) {
  return g.append("path").attr("d", "M" + pts.map((p) => p.join(",")).join("L")).attr("fill", "none").attr("stroke", stroke).attr("stroke-width", width).attr("stroke-linejoin", "round");
}
export const up = (g, x, y1, y2, cls = "") => arrow(g, x, y1, x, y2, cls, { head: 7 });

// A Gated DeltaNet / DeltaProduct layer. 290 wide, 356 tall.
//   updates          delta-rule updates per token (1 in Gated DeltaNet, 3 here)
//   normAfterGate    RMSNorm after the output gate (Mistral 5) or before it (Qwen3-Next)
export function gdp(g0, x0, y0, { updates = 3, normAfterGate = true } = {}) {
  const g = g0.append("g").attr("transform", `translate(${x0},${y0})`);
  const cx = 95;
  const W = 136;
  const Y = normAfterGate ? { out: 20, norm: 76, gate: 128, delta: 186 } : { out: 20, gate: 72, norm: 126, delta: 186 };
  const conv = 250;
  const lin = 314;
  // Gate branch: taken from the first projection, applied to the read of the memory.
  wire(g, [[cx, 282], [206, 282], [206, 219]]);
  g.append("circle").attr("cx", cx).attr("cy", 282).attr("r", 2.6).attr("fill", "var(--ol-ink2)");
  wire(g, [[206, 197], [206, Y.gate]]);
  arrow(g, 206, Y.gate, cx + 12, Y.gate, "", { head: 7 });
  op(g, 206, 208, "σ");
  g.append("text").attr("class", "ol-t2").attr("x", 224).attr("y", 212).text("SiLU gate");

  up(g, cx, 352, lin + 17);
  node(g, cx, lin, W, 34, "linear");
  up(g, cx, lin - 17, conv + 17);
  node(g, cx, conv, W, 34, "causal conv, SiLU", "ol-soft c-geo");
  up(g, cx, conv - 17, Y.delta + 23);
  // One card per update, stacked.
  for (let k = updates - 1; k >= 1; k--) g.append("rect").attr("class", "ol-soft c-mamba").attr("x", cx - W / 2 - 4 - k * 5).attr("y", Y.delta - 23 - k * 5).attr("width", W + 8).attr("height", 46).attr("rx", 6);
  node(g, cx, Y.delta, W + 8, 46, ["delta rule", updates === 1 ? "1 update per token" : `${updates} updates per token`], "ol-soft c-mamba");
  const first = normAfterGate ? Y.gate : Y.norm;
  up(g, cx, Y.delta - 23 - (updates - 1) * 5, first + (normAfterGate ? 11 : 17));
  if (normAfterGate) {
    op(g, cx, Y.gate, "×");
    up(g, cx, Y.gate - 11, Y.norm + 17);
    node(g, cx, Y.norm, W, 34, "RMSNorm", "ol-soft c-noise");
    up(g, cx, Y.norm - 17, Y.out + 17);
  } else {
    node(g, cx, Y.norm, W, 34, "RMSNorm", "ol-soft c-noise");
    up(g, cx, Y.norm - 17, Y.gate + 11);
    op(g, cx, Y.gate, "×");
    up(g, cx, Y.gate - 11, Y.out + 17);
  }
  node(g, cx, Y.out, W, 34, "linear");
  up(g, cx, Y.out - 17, -8);
  return g;
}

// Multi-query attention: every query head reads the same key and value head. 250 wide, 196 tall at k = 1.
export function mqa(g0, x0, y0, { heads = 32, k = 1 } = {}) {
  // k enlarges the drawing (250k wide, 196k tall); the head numbers keep the text size.
  const g = g0.append("g").attr("transform", `translate(${x0},${y0})`);
  const cx = 125 * k;
  const half = 17 * k;
  const sq = (x, y, label, cls) => {
    g.append("rect").attr("class", `ol-soft ${cls}`).attr("x", x - half).attr("y", y - half).attr("width", 2 * half).attr("height", 2 * half).attr("rx", 3 * k);
    const t = g.append("text").attr("x", x).attr("y", y + 5 * Math.sqrt(k)).attr("text-anchor", "middle").text(label);
    if (k > 1) t.attr("font-size", Math.round(12 * Math.sqrt(k)));
  };
  wire(g, [[cx, 37 * k], [cx, 63 * k]]);
  const xs = [30, 82, 168, 220].map((x) => x * k);
  for (const x of xs) wire(g, [[cx, 97 * k], [x, 138 * k]], "var(--ol-ink2)", 1.2);
  sq(cx, 20 * k, "v", "c-geo");
  sq(cx, 80 * k, "k", "c-violet");
  xs.forEach((x, i) => {
    sq(x, 155 * k, "q", "c-attn");
    g.append("text").attr("class", "ol-t2").attr("x", x).attr("y", 172 * k + 20).attr("text-anchor", "middle").text([1, 2, heads - 1, heads][i]);
  });
  g.append("text").attr("x", cx).attr("y", 155 * k + 5).attr("text-anchor", "middle").attr("font-weight", 600).text("···");
  return g;
}

// A latent mixture of experts. 400 wide, 340 tall.
//   shortcut   the routed path reads the block input, before the mixer (Mistral 5)
//   mixer      the lines written in the mixer box
export function moe(g0, x0, y0, { shortcut = true, mixer = ["Gated DeltaProduct", "or sparse MQA"], k = 10, n = 512, dim = "5,632", latent = "1,536", norm = true } = {}) {
  const g = g0.append("g").attr("transform", `translate(${x0},${y0})`);
  const xl = 112; // routed column
  const xr = 316; // shared column
  const xm = 214; // where the two meet
  const WL = 212;
  // The sum at the top.
  wire(g, [[xl, 60], [xl, 24]]);
  arrow(g, xl, 24, xm - 12, 24, "", { head: 7 });
  wire(g, [[xr, 114], [xr, 24]]);
  arrow(g, xr, 24, xm + 12, 24, "", { head: 7 });
  op(g, xm, 24, "+");
  up(g, xm, 13, -6);
  node(g, xl, 83, WL, 46, [norm ? "weighted sum, RMSNorm" : "weighted sum", `up-project ${latent} → ${dim}`]);
  up(g, xl, 131, 106);
  node(g, xl, 152, WL, 40, `${k} of ${n} routed experts`, "ol-soft c-moe");
  up(g, xl, 197, 172);
  node(g, xl, 216, WL, 36, `down-project ${dim} → ${latent}`);
  node(g, xr, 134, 132, 40, "1 shared expert", "ol-soft c-moe");
  if (shortcut) {
    // The routed path leaves the block input directly; only the shared expert follows the mixer.
    wire(g, [[xm, 318], [xm, 296]]);
    wire(g, [[xm, 296], [xr, 296]]);
    up(g, xr, 296, 252);
    node(g, xr, 222, 156, 56, mixer, "ol-soft c-mamba");
    up(g, xr, 194, 154);
    wire(g, [[xm, 296], [xl, 296]], "var(--ol-moe)", 2.4);
    arrow(g, xl, 296, xl, 234, "c-moe", { head: 8, width: 2.4 });
    g.append("circle").attr("cx", xm).attr("cy", 296).attr("r", 2.8).attr("fill", "var(--ol-ink2)");
    g.append("text").attr("x", xl - 10).attr("y", 272).attr("text-anchor", "end").attr("font-weight", 600).attr("fill", "var(--ol-moe)").text("shortcut");
  } else {
    // Both paths start after the mixer.
    up(g, xm, 318, 304);
    node(g, xm, 284, 190, 40, mixer, "ol-soft c-mamba");
    wire(g, [[xm, 264], [xm, 250]]);
    wire(g, [[xl, 250], [xr, 250]]);
    g.append("circle").attr("cx", xm).attr("cy", 250).attr("r", 2.8).attr("fill", "var(--ol-ink2)");
    up(g, xl, 250, 234);
    up(g, xr, 250, 154);
  }
  g.append("text").attr("x", xm).attr("y", 336).attr("text-anchor", "middle").attr("font-weight", 600).text("block input");
  return g;
}
