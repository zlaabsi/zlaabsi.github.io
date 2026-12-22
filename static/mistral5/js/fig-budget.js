// Where the parameters are, and which of them one token reads.
// Counted from the tensor shapes in the safetensors headers of both
// checkpoints (vision encoder and multi-token-prediction head left out).
// "Read per token" keeps everything except the routed experts that the router
// does not select: 10 of 512 in each mixture-of-experts block.

import { d3, scaffold, svg, group, readout, note, tip, fmt } from "../../olala/js/core.js";
import { DATA, billions } from "./m5.js";

const PARTS = [
  { key: "gdp", label: "Gated DeltaProduct mixers", cls: "c-mamba", tint: false },
  { key: "mqa", label: "sparse MQA and indexers", cls: "c-attn", tint: false },
  { key: "routed", label: "routed experts", cls: "c-moe", tint: false },
  { key: "shared", label: "shared experts", cls: "c-moe", tint: true },
  { key: "glue", label: "routers and latent projections", cls: "c-muted", tint: true },
  { key: "dense", label: "dense feed-forward", cls: "c-violet", tint: false },
  { key: "emb", label: "embedding and output matrices", cls: "c-muted", tint: false },
];

function parts(d, active) {
  const b = d.budget;
  const nMoe = d.blocks.filter((x) => x.ffn === "moe").length;
  return {
    gdp: b.gdp,
    mqa: b.mqa + b.indexer,
    routed: active ? nMoe * d.cfg.expertsPerTok * d.expert : b.routed,
    shared: b.shared,
    glue: b.router + b.latent + b.gates,
    dense: b.dense,
    emb: b.embedding + b.unembedding,
  };
}

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const H = 262;
  const s = svg(canvas, W, H, "Parameters stored and parameters read per token, by component, for Mistral 5 Flash and Nano");
  const x0 = 150;
  const x1 = 628;
  const x = d3.scaleLinear([0, 1], [x0, x1]);
  const rows = [
    { model: "flash", active: false, y: 50, name: "Flash", what: "stored" },
    { model: "flash", active: true, y: 90, name: "", what: "read per token" },
    { model: "nano", active: false, y: 162, name: "Nano", what: "stored" },
    { model: "nano", active: true, y: 202, name: "", what: "read per token" },
  ];
  const ax = s.append("g").attr("class", "ol-axis");
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    ax.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", 36).attr("y2", 236).attr("stroke", "var(--ol-grid)");
    ax.append("text").attr("x", x(t)).attr("y", 26).attr("text-anchor", "middle").text(fmt.pct(t));
  }
  s.append("text").attr("class", "ol-t2").attr("x", x1 + 24).attr("y", 26).text("total");

  for (const r of rows) {
    const d = DATA[r.model];
    const p = parts(d, r.active);
    const total = d3.sum(Object.values(p));
    if (r.name) s.append("text").attr("class", "ol-th").attr("x", 14).attr("y", r.y + 18).text(r.name);
    s.append("text").attr("class", "ol-t2").attr("x", x0 - 10).attr("y", r.y + 18).attr("text-anchor", "end").text(r.what);
    s.append("text").attr("class", "m5-num").attr("x", x1 + 24).attr("y", r.y + 18).attr("font-weight", 600).text(billions(total));
    let acc = 0;
    for (const part of PARTS) {
      const v = p[part.key];
      const a = x(acc / total);
      const w = x((acc + v) / total) - a;
      acc += v;
      if (w < 0.4) continue;
      s.append("rect")
        .attr("class", `${part.tint ? "m5-tint" : "m5-plate"} ${part.cls}`)
        .attr("x", a + 0.5)
        .attr("y", r.y)
        .attr("width", Math.max(0.6, w - 1))
        .attr("height", 28)
        .on("mousemove", (evt) => tip.show(evt, `<b>${part.label}</b><br>${billions(v)} · ${fmt.pct1(v / total)} of ${r.what === "stored" ? "what is stored" : "what one token reads"}`))
        .on("mouseleave", tip.hide);
      if (w > 46) {
        s.append("text")
          .attr("class", "m5-small m5-num")
          .attr("x", a + w / 2)
          .attr("y", r.y + 18)
          .attr("text-anchor", "middle")
          .attr("pointer-events", "none")
          .attr("fill", part.tint ? "var(--ol-ink)" : "var(--ol-surface)")
          .attr("font-weight", 600)
          .text(fmt.pct(v / total));
      }
    }
  }

  const g1 = group(panel);
  const legend = d3.select(g1).append("div").attr("class", "ol-legend");
  for (const part of PARTS) {
    const bg = part.tint ? "color-mix(in srgb, var(--c) 30%, var(--ol-surface))" : "var(--c)";
    legend.append("span").attr("class", part.cls).html(`<span class="ol-key" style="background:${bg}"></span>${part.label}`);
  }
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "fr", label: "Flash, share of its parameters one token reads" },
    { key: "nr", label: "Nano, same share" },
    { key: "fe", label: "Flash, one routed expert" },
    { key: "ne", label: "Nano, one routed expert" },
  ]);
  const F = DATA.flash;
  const Nn = DATA.nano;
  out({
    fr: fmt.pct1(F.active / F.trunk),
    nr: fmt.pct1(Nn.active / Nn.trunk),
    fe: billions(F.expert),
    ne: billions(Nn.expert),
  });
  note(g2)(
    `<p>The routed experts are ${fmt.pct(F.budget.routed / F.trunk)} of Flash and ${fmt.pct(Nn.budget.routed / Nn.trunk)} of Nano on disk. Per token the picture inverts: the mixers and the experts weigh about the same, and the two vocabulary matrices become a visible slice.</p><p class="ol-src">My count, from tensor shapes. The model cards give 422.1B / 24.1B and 95.2B / 6.7B; my per-token figures are under 1% above theirs.</p>`
  );
}
