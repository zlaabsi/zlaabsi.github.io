// Why three updates per token. Each delta-rule update multiplies the memory by
// (I - beta k k^T). One token applies n of them, so the state transition is
//   A = (I - b1 k1 k1^T)(I - b2 k2 k2^T) ... (I - bn kn kn^T).
// A is the identity outside span{k1..kn}; inside it, A K = K C with
//   C = prod_j (I - b_j e_j g_j^T),   g_j = row j of the Gram matrix K^T K,
// an n x n matrix whose eigenvalues are computed here in closed form.
// The figure draws them for many random tokens and counts how often the
// transition rotates (a complex pair) or flips a sign (a negative eigenvalue).

import { d3, scaffold, svg, group, segmented, slider, button, readout, note, axes, rng, fmt } from "../../olala/js/core.js";
import { eig } from "./m5.js";

const D = 128; // key dimension of a Gated DeltaProduct head
const DRAWS = 800;

function gauss(r) {
  return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

function keys(r, n, overlap) {
  const unit = () => {
    const v = Array.from({ length: D }, () => gauss(r));
    const s = Math.hypot(...v);
    return v.map((x) => x / s);
  };
  const u = unit();
  const out = [];
  for (let j = 0; j < n; j++) {
    const g = unit();
    const v = g.map((x, i) => overlap * u[i] + Math.sqrt(1 - overlap * overlap) * x);
    const s = Math.hypot(...v);
    out.push(v.map((x) => x / s));
  }
  return out;
}

const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

function transition(K, betas) {
  const n = K.length;
  const G = K.map((a) => K.map((b) => dot(a, b)));
  let C = G.map((_, i) => G.map((__, j) => (i === j ? 1 : 0)));
  for (let j = 0; j < n; j++) {
    // C <- C (I - b_j e_j g_j^T): subtract b_j * (column j of C) g_j^T.
    const col = C.map((row) => row[j]);
    C = C.map((row, i) => row.map((v, c) => v - betas[j] * col[i] * G[j][c]));
  }
  return { C, G };
}

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const H = 420;
  const m = { l: 62, r: 24, t: 44, b: 46 };
  const s = svg(canvas, W, H, "Eigenvalues of the per-token state transition of a delta-rule memory, for one, two or three updates per token");
  const plot = s.append("g");
  const state = { n: 3, bmax: 1, seed: 7 };

  const g1 = group(panel);
  segmented(g1, { label: "updates per token", options: [1, 2, 3].map((v) => ({ value: v, label: String(v) })), value: 3, onChange: (v) => ((state.n = +v), draw()) });
  segmented(g1, {
    label: "update strength β",
    options: [
      { value: 1, label: "in (0, 1), as here" },
      { value: 2, label: "in (0, 2)" },
    ],
    value: 1,
    onChange: (v) => ((state.bmax = +v), draw()),
  });
  const ov = slider(g1, { label: "shared direction in the keys", min: 0, max: 0.95, step: 0.01, value: 0.5, onInput: draw });
  button(g1, "Draw new keys", () => ((state.seed += 1), draw()));
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "cos", label: "mean |cos| between two keys" },
    { key: "rot", label: "tokens whose transition rotates" },
    { key: "ang", label: "largest rotation angle" },
    { key: "neg", label: "tokens with a sign flip" },
  ]);
  const say = note(g2);

  function draw() {
    const r = rng(1000 + state.seed);
    const pts = [];
    let rot = 0;
    let neg = 0;
    let ang = 0;
    let cosSum = 0;
    let cosN = 0;
    for (let t = 0; t < DRAWS; t++) {
      const K = keys(r, state.n, ov.value);
      const betas = K.map(() => r() * state.bmax);
      const { C, G } = transition(K, betas);
      for (let a = 0; a < state.n; a++) for (let b = a + 1; b < state.n; b++) ((cosSum += Math.abs(G[a][b])), cosN++);
      const ev = eig(C);
      const complex = ev.some((e) => Math.abs(e[1]) > 1e-9);
      if (complex) {
        rot++;
        ang = Math.max(ang, ...ev.map((e) => Math.abs(Math.atan2(e[1], e[0]))));
      }
      if (ev.some((e) => Math.abs(e[1]) <= 1e-9 && e[0] < -1e-9)) neg++;
      for (const e of ev) pts.push({ re: e[0], im: e[1], complex: Math.abs(e[1]) > 1e-9 });
    }
    const imMax = Math.max(0.02, 1.25 * d3.max(pts, (p) => Math.abs(p.im)));
    const reMin = Math.min(-0.05, d3.min(pts, (p) => p.re) - 0.05);
    const x = d3.scaleLinear([reMin, 1.05], [m.l, W - m.r]);
    const y = d3.scaleLinear([-imMax, imMax], [H - m.b, m.t]).nice(4);
    plot.selectAll("*").remove();
    axes(plot, { x, y, W, H, m, xTicks: 6, yTicks: 4, xLabel: "real part", yLabel: "imaginary part of the eigenvalues of the transition, inside the span of the keys" });
    plot.append("line").attr("class", "ol-ref").attr("x1", x(0)).attr("x2", x(0)).attr("y1", m.t).attr("y2", H - m.b);
    plot.append("line").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1).attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(0)).attr("y2", y(0));
    plot
      .append("g")
      .selectAll("circle")
      .data(pts)
      .join("circle")
      .attr("class", (p) => (p.complex ? "ol-fill c-attn" : "ol-fill c-mamba"))
      .attr("fill-opacity", (p) => (p.complex ? 0.85 : 0.22))
      .attr("r", (p) => (p.complex ? 3 : 2.4))
      .attr("cx", (p) => x(p.re))
      .attr("cy", (p) => y(p.im));
    plot.append("text").attr("class", "ol-t2 ol-halo").attr("x", W - m.r).attr("y", y(0) - 10).attr("text-anchor", "end").text("1 = left as it was");
    if (reMin < -0.2) plot.append("text").attr("class", "ol-t2 ol-halo").attr("x", x(0) - 8).attr("y", m.t + 14).attr("text-anchor", "end").text("sign flips");

    out({
      cos: cosN ? (cosSum / cosN).toFixed(3) : "one key only",
      rot: `${fmt.pct1(rot / DRAWS)} of ${DRAWS}`,
      ang: rot ? `${((ang * 180) / Math.PI).toFixed(1)}°` : "none",
      neg: fmt.pct1(neg / DRAWS),
    });
    const why =
      state.bmax === 1
        ? state.n === 1
          ? `One update scales a single direction by \\(1-\\beta\\), a number between 0 and 1. Nothing can turn.`
          : state.n === 2
            ? `Each factor is symmetric positive definite when \\(\\beta<1\\), and a product of two such matrices always has real positive eigenvalues. Two updates still cannot turn anything.`
            : `Three factors is the first count at which the product can have a complex pair of eigenvalues, drawn in orange: a small rotation inside the span of the keys, with no eigenvalue ever crossing zero.`
        : state.n === 1
          ? `Above \\(\\beta = 1\\) the scaled direction changes sign, and at \\(\\beta = 2\\) the update is a reflection. One reflection per token flips, it does not turn.`
          : `With \\(\\beta\\) up to 2 the factors include reflections, so two of them already compose into rotations, at the price of eigenvalues on the negative side.`;
    say(`<p>${why}</p><p class="ol-src">${DRAWS} random tokens, unit keys in ${D} dimensions, \\(\\beta\\) uniform. Random keys in ${D} dimensions overlap by about 0.07 on average; the slider adds a direction they share.</p>`);
  }
  draw();
}
