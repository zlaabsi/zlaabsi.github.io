// Size against score, for the models that appear in the benchmark tables of the
// two Mistral 5 model cards. Scores are the Artificial Analysis Intelligence
// Index v5.0.2 as printed there; parameter counts are as reported by each maker.

import { d3, scaffold, svg, group, segmented, note, axes, tip } from "../../olala/js/core.js";

// [name, total B, active B, index, is Mistral 5]
const ROWS = [
  ["Mistral 5 Nano", 95.2, 6.7, 35.6, true],
  ["Mistral 5 Flash", 422.1, 24.1, 40.4, true],
  ["DeepSeek V4.1 Flash 1214", 552, 16, 40.6, false],
  ["Amazon Ergo", 1100, 55, 38.0, false],
  ["GLM-5.3", 744, 40, 31.3, false],
  ["Inkling 2 Small", 594, 17, 30.7, false],
  ["Qwen3.8-Flash-Next", 125, 6, 28.2, false],
  ["Qwen4 35B A3B", 35, 3, 24.7, false],
];

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const H = 420;
  const m = { l: 56, r: 26, t: 44, b: 46 };
  const s = svg(canvas, W, H, "Artificial Analysis Intelligence Index against parameter count for Mistral 5 and the models its cards compare it with");
  const plot = s.append("g");
  const state = { by: "total" };
  const g1 = group(panel);
  segmented(g1, {
    label: "horizontal axis",
    options: [
      { value: "total", label: "parameters stored" },
      { value: "active", label: "read per token" },
    ],
    value: "total",
    onChange: (v) => ((state.by = v), draw()),
  });
  const say = note(group(panel));

  function draw() {
    const col = state.by === "total" ? 1 : 2;
    const x = d3.scaleLog(state.by === "total" ? [20, 2000] : [2, 100], [m.l, W - m.r]);
    const y = d3.scaleLinear([20, 45], [H - m.b, m.t]);
    plot.selectAll("*").remove();
    axes(plot, {
      x, y, W, H, m,
      xTicks: state.by === "total" ? [20, 50, 100, 200, 500, 1000, 2000] : [2, 5, 10, 20, 50, 100],
      xFormat: (v) => (v >= 1000 ? `${v / 1000}T` : `${v}B`),
      yTicks: [20, 25, 30, 35, 40, 45],
      xLabel: state.by === "total" ? "parameters stored, log scale" : "parameters read per token, log scale",
      yLabel: "Artificial Analysis Intelligence Index v5.0.2",
    });
    const pts = ROWS.map((r) => ({ name: r[0], v: r[col], total: r[1], active: r[2], score: r[3], own: r[4], px: x(r[col]), py: y(r[3]) }));
    // Greedy label placement: right, left, above, below; first spot that is free.
    const taken = pts.map((p) => ({ x0: p.px - 8, x1: p.px + 8, y0: p.py - 8, y1: p.py + 8 }));
    const hits = (b) => b.x0 < m.l || b.x1 > W - m.r || b.y0 < m.t || taken.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
    for (const p of [...pts].sort((a, b) => b.own - a.own)) {
      const w = p.name.length * (p.own ? 7.6 : 6.9) + 4;
      const spots = [
        { x: p.px + 11, y: p.py + 4, a: "start", b: { x0: p.px + 9, x1: p.px + 11 + w, y0: p.py - 9, y1: p.py + 8 } },
        { x: p.px - 11, y: p.py + 4, a: "end", b: { x0: p.px - 11 - w, x1: p.px - 9, y0: p.py - 9, y1: p.py + 8 } },
        { x: p.px, y: p.py - 13, a: "middle", b: { x0: p.px - w / 2, x1: p.px + w / 2, y0: p.py - 27, y1: p.py - 9 } },
        { x: p.px, y: p.py + 23, a: "middle", b: { x0: p.px - w / 2, x1: p.px + w / 2, y0: p.py + 10, y1: p.py + 27 } },
      ];
      p.spot = spots.find((sp) => !hits(sp.b)) || spots[0];
      taken.push(p.spot.b);
    }
    plot
      .selectAll("circle")
      .data(pts)
      .join("circle")
      .attr("class", (p) => `ol-dot ${p.own ? "c-attn" : "c-muted"}`)
      .attr("r", (p) => (p.own ? 7 : 5.5))
      .attr("cx", (p) => p.px)
      .attr("cy", (p) => p.py)
      .on("mousemove", (evt, p) => tip.show(evt, `<b>${p.name}</b><br>index ${p.score}<div class="ol-tip-sub">${p.total >= 1000 ? `${p.total / 1000}T` : `${p.total}B`} stored · ${p.active}B read per token</div>`))
      .on("mouseleave", tip.hide);
    plot
      .selectAll("text.lbl")
      .data(pts)
      .join("text")
      .attr("class", "lbl ol-halo")
      .attr("x", (p) => p.spot.x)
      .attr("y", (p) => p.spot.y)
      .attr("text-anchor", (p) => p.spot.a)
      .attr("font-weight", (p) => (p.own ? 600 : 400))
      .attr("fill", (p) => (p.own ? "var(--ol-ink)" : "var(--ol-ink2)"))
      .text((p) => p.name);
    say(
      state.by === "total"
        ? `<p>Flash scores 0.2 points under DeepSeek V4.1 Flash with three quarters of its parameters. Nano, at 95B, scores above two models that store six to eight times more.</p><p class="ol-src">Scores and sizes as printed in the two model cards on 17 December 2026, Mistral 5 at maximum reasoning effort. One index, one date; the cards also list the individual evaluations, where the order changes.</p>`
        : `<p>Per token the order is different. Flash reads 24.1B parameters by its card's count (24.3B by the count of section 1), more than DeepSeek V4.1 Flash (16B while decoding, 8B while prefilling) for the same score. Nano reads about as much as Qwen3.8-Flash-Next and scores 7.4 points higher.</p><p class="ol-src">Per-token counts as reported by each maker; they do not all count the same things. Qwen's totals leave out an n-gram embedding table and a prediction head, as the Nano card notes.</p>`
    );
  }
  draw();
}
