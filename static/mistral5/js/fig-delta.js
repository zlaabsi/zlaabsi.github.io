// One token of a Gated DeltaProduct head, as the matrices it is made of.
// 2.5D: the point is a stack. Each delta-rule update adds a rank-one sheet
//   D_j = beta * (v_j - S_{j-1} k_j) k_j^T
// to the memory, so the new memory is the decayed old one plus three sheets,
// each computed against the memory as the previous sheet left it. Depth is
// what lets "three corrections" and "one matrix" be seen together.
//
//   S_0 = alpha * S_old,   S_j = S_{j-1} + D_j,   read-back error = |S k_j - v_j| / |v_j|
//
// A 6 x 12 toy memory with random keys and values. In the model a head's
// memory is 64 x 128; nothing here is read from the checkpoint.

import { d3, scaffold, svg, group, slider, button, readout, note, isoProjector, rng } from "../../olala/js/core.js";

const V = 6; // value dimension drawn (rows)
const K = 12; // key dimension drawn (columns)
const U = 12; // tile pitch
const GAP = 84; // vertical distance between sheets
const SX = K * U;
const SY = V * U;
const OFF = 206; // where the result sheet sits along x

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 760;
  const H = 548;
  const s = svg(canvas, W, H, "A decayed memory matrix, three rank-one correction sheets stacked above it, and the memory they sum to");
  const scene = s.append("g");
  const iso = isoProjector({ ox: 258, oy: 296 });
  const state = { seed: 3 };

  const g1 = group(panel);
  const nS = slider(g1, { label: "updates applied to this token", min: 0, max: 3, step: 1, value: 3, format: (v) => String(Math.round(v)), onInput: draw });
  const bS = slider(g1, { label: "update strength β", min: 0.05, max: 1, step: 0.01, value: 0.7, onInput: draw });
  const aS = slider(g1, { label: "decay α of the old memory", min: 0.3, max: 1, step: 0.01, value: 0.9, onInput: draw });
  const oS = slider(g1, { label: "shared direction in the three keys", min: 0, max: 0.9, step: 0.01, value: 0.3, onInput: draw });
  button(g1, "Another token", () => ((state.seed += 1), draw()));
  const g2 = group(panel, "read-back error after the token");
  const out = readout(g2, [
    { key: "e1", label: "key 1 returns value 1 within" },
    { key: "e2", label: "key 2 returns value 2 within" },
    { key: "e3", label: "key 3 returns value 3 within" },
  ]);
  const say = note(g2);

  const unit = (v) => {
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  };
  const mulK = (S, k) => S.map((row) => row.reduce((a, x, c) => a + x * k[c], 0));

  function sheet(M, x0, z, scale, ghost) {
    const g = scene.append("g");
    g.append("path")
      .attr("d", iso.path([[x0 - 2, -2, z], [x0 + SX, -2, z], [x0 + SX, SY, z], [x0 - 2, SY, z]]))
      .attr("fill", "var(--ol-surface)")
      .attr("fill-opacity", 0.88)
      .attr("stroke", "var(--ol-rule)")
      .attr("stroke-dasharray", ghost ? "4 4" : null);
    if (ghost) return;
    for (let r = 0; r < V; r++)
      for (let c = 0; c < K; c++) {
        const v = M[r][c];
        const x = x0 + c * U;
        const y = r * U;
        g.append("path")
          .attr("d", iso.path([[x, y, z], [x + U - 2, y, z], [x + U - 2, y + U - 2, z], [x, y + U - 2, z]]))
          .attr("class", `ol-fill ${v >= 0 ? "c-mamba" : "c-noise"}`)
          .attr("opacity", Math.min(1, Math.abs(v) / scale) * 0.92 + 0.04);
      }
  }
  function label(pt, dx, dy, lines, anchor = "start") {
    const [px, py] = iso(...pt);
    const t = scene.append("text").attr("text-anchor", anchor).attr("x", px + dx).attr("y", py + dy);
    lines.forEach((ln, i) => t.append("tspan").attr("x", px + dx).attr("dy", i ? 16 : 0).attr("class", i ? "ol-t2" : "ol-th").text(ln));
    scene.append("line").attr("stroke", "var(--ol-muted)").attr("stroke-width", 0.8).attr("x1", px).attr("y1", py).attr("x2", px + dx + (anchor === "end" ? 6 : -6)).attr("y2", py + dy - 4);
  }

  function draw() {
    const n = Math.round(nS.value);
    const beta = bS.value;
    const r = rng(500 + state.seed);
    const old = d3.range(V).map(() => d3.range(K).map(() => 0.55 * r.normal()));
    const u = unit(d3.range(K).map(() => r.normal()));
    const ov = oS.value;
    const keys = d3.range(3).map(() => unit(unit(d3.range(K).map(() => r.normal())).map((x, c) => ov * u[c] + Math.sqrt(1 - ov * ov) * x)));
    const vals = d3.range(3).map(() => d3.range(V).map(() => 1.6 * r.normal()));

    let S = old.map((row) => row.map((x) => aS.value * x));
    const S0 = S;
    const sheets = [];
    for (let j = 0; j < n; j++) {
      const got = mulK(S, keys[j]);
      const D = d3.range(V).map((row) => keys[j].map((kc) => beta * (vals[j][row] - got[row]) * kc));
      sheets.push(D);
      S = S.map((row, i) => row.map((x, c) => x + D[i][c]));
    }
    const scale = 0.85;

    scene.selectAll("*").remove();
    sheet(S0, 0, 0, scale, false);
    for (let j = 0; j < 3; j++) sheet(sheets[j], 0, (j + 1) * GAP, scale, j >= n);
    sheet(S, OFF, 0, scale, false);

    label([0, SY, 0], -22, 44, ["old memory, decayed", `α = ${aS.value.toFixed(2)}`], "end");
    for (let j = 0; j < 3; j++) {
      const on = j < n;
      label([SX, 0, (j + 1) * GAP], 34, -6, [on ? `update ${j + 1}, a rank-one sheet` : `update ${j + 1}, not applied`, on ? `β × (value ${j + 1} − what key ${j + 1} returns) × key ${j + 1}` : "move the first slider"], "start");
    }
    label([OFF + SX, SY / 2, 0], 26, 40, ["memory after the token", n ? `old memory + ${n} sheet${n > 1 ? "s" : ""}` : "nothing written yet"], "start");
    const [ex, ey] = iso(OFF - 34, SY / 2, 0);
    scene.append("text").attr("class", "ol-th").attr("x", ex).attr("y", ey + 6).attr("text-anchor", "middle").attr("font-size", 22).text("=");
    for (let j = 0; j < 3; j++) {
      const [px, py] = iso(-16, SY + 8, (j + 0.5) * GAP);
      scene.append("text").attr("class", "ol-th").attr("x", px - 14).attr("y", py + 6).attr("text-anchor", "middle").attr("font-size", 20).attr("fill", j < n ? "var(--ol-ink)" : "var(--ol-muted)").text("+");
    }
    scene.append("text").attr("class", "ol-t2").attr("x", 14).attr("y", 24).text("blue cells are positive, pink cells negative, darker = larger");

    const err = (j) => {
      const got = mulK(S, keys[j]);
      return Math.hypot(...got.map((x, i) => x - vals[j][i])) / Math.hypot(...vals[j]);
    };
    const show = (j) => (j < n ? `${(err(j) * 100).toFixed(0)}%` : "not written");
    out({ e1: show(0), e2: show(1), e3: show(2) });
    const cos = Math.abs(keys[0].reduce((a, x, c) => a + x * keys[1][c], 0));
    say(
      `<p>Each sheet is the outer product of two vectors: the part of a value that the memory does not yet return, and the key it is filed under. With \\(\\beta = 1\\) and keys at right angles every pair would be stored exactly. Here keys 1 and 2 overlap by ${cos.toFixed(2)}, so a later sheet partly overwrites an earlier one, and \\(\\beta < 1\\) leaves ${((1 - beta) * 100).toFixed(0)}% of each error in place.</p><p class="ol-src">A toy memory of ${V} × ${K} with random keys and values; a head of the model holds 64 × 128. The percentage is \\(\\lVert S k_j - v_j\\rVert / \\lVert v_j\\rVert\\) once the token is done.</p>`
    );
  }
  draw();
}
