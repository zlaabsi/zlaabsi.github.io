// Sparse multi-query attention: one shared key and value head, and an indexer
// that decides which cached tokens a query may read.
// 2D: a mask is a matrix, and a matrix is read flat. Redrawn from figure 3 of
// Sebastian Raschka's "Mistral 5 Architecture Notes" and made adjustable: the
// current token and the number of positions kept are yours to move.
// The scores are random; in the model they come from the indexer, a small
// attention of its own, and 2,048 positions are kept out of up to 1,048,576.

import { d3, scaffold, svg, group, slider, button, readout, note, rng, fmt } from "../../olala/js/core.js";
import { DATA, NAME, modelSwitch } from "./m5.js";
import { mqa } from "./wiring.js";

const N = 8; // tokens drawn
const CELL = 26;

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 760;
  const H = 392;
  const s = svg(canvas, W, H, "Multi-query attention with one shared key and value head, a top-k mask chosen by an indexer, and the positions the current token reads");
  const scene = s.append("g");
  const state = { model: "flash", seed: 2 };
  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), draw()));
  const tS = slider(g1, { label: "current token", min: 1, max: N, step: 1, value: 6, format: (v) => String(Math.round(v)), onInput: draw });
  const kS = slider(g1, { label: "positions kept, top-k", min: 1, max: N, step: 1, value: 3, format: (v) => String(Math.round(v)), onInput: draw });
  button(g1, "Other indexer scores", () => ((state.seed += 1), draw()));
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "sel", label: "positions the current token reads" },
    { key: "share", label: "share of its context" },
    { key: "real", label: "in the model, at full context" },
  ]);
  const say = note(g2);

  function draw() {
    const c = DATA[state.model].cfg;
    const t = Math.round(tS.value);
    const k = Math.round(kS.value);
    const r = rng(40 + state.seed);
    const score = d3.range(N).map(() => d3.range(N).map(() => r()));
    // Causal top-k: token i may read tokens 1..i, and keeps the k best of them.
    const kept = (i) => new Set(d3.range(i + 1).sort((a, b) => score[i][b] - score[i][a]).slice(0, k));
    scene.selectAll("*").remove();
    const title = (x, a, b) => {
      scene.append("text").attr("class", "ol-th").attr("x", x).attr("y", 26).attr("text-anchor", "middle").text(a);
      scene.append("text").attr("class", "ol-t2").attr("x", x).attr("y", 45).attr("text-anchor", "middle").text(b);
    };
    const sign = (x, y, ch) => scene.append("text").attr("x", x).attr("y", y).attr("text-anchor", "middle").attr("font-size", 24).attr("fill", "var(--ol-ink2)").text(ch);

    // 1. Multi-query attention.
    title(125, "Multi-query attention", "one shared key and value head");
    mqa(scene, 0, 92, { heads: c.qHeads });
    sign(262, 196, "+");

    // 2. The mask.
    const mx = 290;
    const my = 92;
    title(mx + (N * CELL) / 2, "Indexer mask", `row: the reader · column: what it may read`);
    for (let i = 0; i < N; i++) {
      const sel = kept(i);
      for (let j = 0; j < N; j++) {
        const cls = j > i ? "m5-none" : sel.has(j) ? "m5-plate c-attn" : "m5-tint c-attn";
        scene.append("rect").attr("class", cls).attr("x", mx + j * CELL + 1).attr("y", my + i * CELL + 1).attr("width", CELL - 2).attr("height", CELL - 2).attr("rx", 2).attr("fill-opacity", j <= i && !sel.has(j) ? 0.45 : null);
      }
      scene.append("text").attr("class", "m5-small m5-num").attr("x", mx - 8).attr("y", my + i * CELL + 17).attr("text-anchor", "end").attr("fill", i === t - 1 ? "var(--ol-ink)" : "var(--ol-muted)").attr("font-weight", i === t - 1 ? 700 : 400).text(i + 1);
      scene.append("text").attr("class", "m5-small m5-num").attr("x", mx + i * CELL + CELL / 2).attr("y", my - 8).attr("text-anchor", "middle").attr("fill", "var(--ol-muted)").text(i + 1);
    }
    scene.append("rect").attr("class", "m5-pick").attr("x", mx - 1).attr("y", my + (t - 1) * CELL - 1).attr("width", N * CELL + 2).attr("height", CELL + 2).attr("rx", 3);
    scene.append("rect").attr("class", "ol-hit").attr("x", mx).attr("y", my).attr("width", N * CELL).attr("height", N * CELL).on("click", (evt) => tS.set(Math.max(1, Math.min(N, Math.floor((d3.pointer(evt)[1] - my) / CELL) + 1)), true));
    scene.append("text").attr("class", "ol-t2").attr("x", mx + (N * CELL) / 2).attr("y", my + N * CELL + 24).attr("text-anchor", "middle").text(`top ${k} of what came before, row by row`);
    sign(522, 196, "=");

    // 3. What the current token reads.
    const sx = 548;
    const pitch = 25.5;
    const sel = kept(t - 1);
    title(sx + (N * pitch) / 2 - 2, `Token ${t} reads`, `the same positions for all ${c.qHeads} heads`);
    const fan = [sx + (N * pitch) / 2 - 2, 250];
    for (let j = 0; j < N; j++) {
      const x = sx + j * pitch + 11;
      const on = sel.has(j);
      const cell = (y, label, cls) => {
        scene.append("rect").attr("class", on ? `ol-soft ${cls}` : "m5-none").attr("x", x - 10.5).attr("y", y).attr("width", 21).attr("height", 21).attr("rx", 2);
        scene.append("text").attr("class", "m5-small").attr("x", x).attr("y", y + 15).attr("text-anchor", "middle").attr("fill", on ? "var(--ol-ink)" : "var(--ol-muted)").text(label);
      };
      scene.append("text").attr("class", "m5-small m5-num").attr("x", x).attr("y", 86).attr("text-anchor", "middle").attr("fill", on ? "var(--ol-ink)" : "var(--ol-muted)").attr("font-weight", on ? 700 : 400).text(j + 1);
      cell(94, "v", "c-geo");
      cell(121, "k", "c-violet");
      if (on) scene.append("path").attr("d", `M${x},143V${190}L${fan[0]},${fan[1]}`).attr("fill", "none").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1.2);
    }
    const qs = [sx + 22, sx + 70, sx + 132, sx + 180];
    qs.forEach((x, i) => {
      scene.append("path").attr("d", `M${fan[0]},${fan[1]}L${x},288`).attr("fill", "none").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1.2);
      scene.append("rect").attr("class", "ol-soft c-attn").attr("x", x - 15).attr("y", 288).attr("width", 30).attr("height", 30).attr("rx", 3);
      scene.append("text").attr("x", x).attr("y", 308).attr("text-anchor", "middle").text("q");
      scene.append("text").attr("class", "ol-t2").attr("x", x).attr("y", 338).attr("text-anchor", "middle").text([1, 2, c.qHeads - 1, c.qHeads][i]);
    });
    scene.append("text").attr("x", (qs[1] + qs[2]) / 2).attr("y", 308).attr("text-anchor", "middle").attr("font-weight", 600).text("···");
    scene.append("circle").attr("cx", fan[0]).attr("cy", fan[1]).attr("r", 2.6).attr("fill", "var(--ol-ink2)");

    const list = [...sel].sort(d3.ascending).map((j) => j + 1);
    out({
      sel: list.join(", "),
      share: `${list.length} of ${t} · ${fmt.pct(list.length / t)}`,
      real: `${fmt.int(c.topk)} of ${fmt.int(c.ctx)} · ${fmt.pct1(c.topk / c.ctx)}`,
    });
    say(
      `<p>Each query head keeps its own weights, but all ${c.qHeads} of them work on the same ${list.length} cached pair${list.length > 1 ? "s" : ""} of key and value. The indexer has chosen them once for the token, not once per head.</p><p>Greyed pairs are still in the cache: another token may select them. Sparsity saves reading, not storage.</p><p class="ol-src">Redrawn from figure 3 of Sebastian Raschka's notes, on ${N} tokens with random indexer scores. ${NAME[state.model]}: ${c.qHeads} query heads, ${c.kvHeads} KV head, ${c.ixHeads} indexer heads of ${c.ixDim}, <code>topk ${fmt.int(c.topk)}</code>.</p>`
    );
  }
  draw();
}
