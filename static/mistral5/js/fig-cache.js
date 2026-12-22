// What the model keeps in memory per sequence, as the context grows.
// Sparse MQA layers cache one key and one value of 256 numbers per token
// (one KV head), plus one 128-number indexer key. In the FP8 cache a row is
// 528 bytes (K, V and four scales) and an indexer key 132 bytes; in BF16 they
// are 1,024 and 256 bytes. The strip under the chart draws that row to scale. Gated DeltaProduct layers keep a state of fixed
// size: heads x 64 x 128 float32 numbers, whatever the context length.
// The dashed line is a counterfactual, not a model: the same number of blocks,
// all of them attention with g KV heads of 128 numbers in BF16.

import { d3, scaffold, svg, group, segmented, slider, readout, note, axes, logScale, fmt } from "../../olala/js/core.js";
import { DATA, NAME, modelSwitch } from "./m5.js";

const ROW = { fp8: { kv: 528, ix: 132 }, bf16: { kv: 1024, ix: 256 } };

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const HC = 430; // the chart
  const H = 552; // chart, then the row of one cached token
  const m = { l: 66, r: 26, t: 44, b: 46 };
  const s = svg(canvas, W, H, "Memory kept per sequence against context length: sparse attention cache, fixed recurrent state, and an all-attention counterfactual");
  const x = d3.scaleLog([1024, 1048576], [m.l, W - m.r]).base(2);
  const y = d3.scaleLog([1e6, 1e12], [HC - m.b, m.t]);
  axes(s, {
    x, y, W, H: HC, m,
    xTicks: [1024, 4096, 16384, 65536, 262144, 1048576],
    xFormat: (v) => (v >= 1048576 ? "1M" : `${v / 1024}k`),
    yTicks: [1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12],
    yFormat: (v) => fmt.bytes(v).replace(".00", "").replace(".0", ""),
    xLabel: "tokens in the context",
    yLabel: "memory kept for one sequence",
  });
  const pAll = s.append("path").attr("class", "ol-line c-muted").attr("stroke-dasharray", "6 5");
  const pState = s.append("path").attr("class", "ol-line c-mamba");
  const pCache = s.append("path").attr("class", "ol-line c-attn");
  const pTotal = s.append("path").attr("class", "ol-line c-ink").attr("stroke-width", 2.8);
  const labels = ["c-muted", "c-mamba", "c-attn", "c-ink"].map(() => s.append("text").attr("class", "ol-t2 ol-halo"));
  const mark = s.append("line").attr("class", "ol-ref").attr("y1", m.t).attr("y2", HC - m.b);
  const dot = s.append("circle").attr("class", "ol-dot c-ink").attr("r", 5);
  const ruler = s.append("g");

  const state = { model: "flash", dtype: "fp8" };
  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), draw()));
  segmented(g1, {
    label: "cache precision",
    options: [
      { value: "fp8", label: "FP8 (default)" },
      { value: "bf16", label: "BF16" },
    ],
    value: "fp8",
    onChange: (v) => ((state.dtype = v), draw()),
  });
  const ctx = slider(g1, { label: "context length", value: 1048576, scale: logScale(1024, 1048576), format: (v) => `${fmt.int(Math.round(v))} tokens`, onInput: draw });
  const heads = slider(g1, { label: "KV heads in the all-attention counterfactual", min: 1, max: 16, step: 1, value: 8, format: (v) => String(Math.round(v)), onInput: draw });
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "tok", label: "cache bytes per token" },
    { key: "cache", label: "attention and indexer cache" },
    { key: "st", label: "GDP states, fixed" },
    { key: "tot", label: "total" },
    { key: "all", label: "all-attention counterfactual" },
    { key: "ratio", label: "its bytes per token, against the model's" },
    { key: "fit", label: "sequences of this length per 100 GB" },
    { key: "frac", label: "context one query can read" },
  ]);
  const say = note(g2);

  function draw() {
    const d = DATA[state.model];
    const nMqa = d.blocks.filter((b) => b.mixer === "mqa").length;
    const nGdp = d.blocks.length - nMqa;
    const perTok = nMqa * (ROW[state.dtype].kv + ROW[state.dtype].ix);
    const stateBytes = nGdp * d.cfg.gdpHeads * d.cfg.gdpVal * d.cfg.gdpKey * 4;
    const g = Math.round(heads.value);
    const allTok = d.blocks.length * g * 128 * 2 * 2;
    const ns = d3.range(10, 20.01, 0.1).map((e) => 2 ** e);
    const line = (f) => d3.line().x((n) => x(n)).y((n) => y(f(n)))(ns);
    pCache.attr("d", line((n) => perTok * n));
    pState.attr("d", line(() => stateBytes));
    pTotal.attr("d", line((n) => perTok * n + stateBytes));
    pAll.attr("d", line((n) => allTok * n));
    const n = ctx.value;
    mark.attr("x1", x(n)).attr("x2", x(n));
    dot.attr("cx", x(n)).attr("cy", y(perTok * n + stateBytes));

    // Curve labels at fixed x, each on the side of its curve where there is room.
    const at = (frac) => 2 ** (10 + 10 * frac);
    const put = (i, text, n0, v, dy, anchor = "start") => labels[i].attr("x", x(n0)).attr("y", y(v) + dy).attr("text-anchor", anchor).text(text);
    // A label above a rising line is anchored at its right end, one below it at its left end.
    put(0, `attention in all ${d.blocks.length} blocks, ${g} KV head${g > 1 ? "s" : ""}`, at(0.6), allTok * at(0.6), -12, "end");
    put(1, "GDP states", at(0.62), stateBytes, stateBytes > perTok * at(0.62) ? -9 : 18);
    put(2, "sparse attention cache", at(0.06), perTok * at(0.06), 20);
    // When the counterfactual runs just above the total, the label goes under its own line.
    if (allTok / perTok < 4) put(3, "total", at(0.74), perTok * at(0.74) + stateBytes, 22).attr("font-weight", 600);
    else put(3, "total", at(0.86), perTok * at(0.86) + stateBytes, -12, "end").attr("font-weight", 600);

    // The row of one cached token in one attention layer, byte for byte.
    const fp8 = state.dtype === "fp8";
    const parts = fp8
      ? [
          { name: "key", bytes: 256, cls: "m5-plate c-attn", inside: true },
          { name: "value", bytes: 256, cls: "m5-tint c-attn", inside: true, dark: true },
          { name: "4 scales", bytes: 16, cls: "m5-plate c-muted" },
          { name: "indexer key", bytes: 128, cls: "m5-plate c-noise", inside: true },
          { name: "scale", bytes: 4, cls: "m5-plate c-muted" },
        ]
      : [
          { name: "key", bytes: 512, cls: "m5-plate c-attn", inside: true },
          { name: "value", bytes: 512, cls: "m5-tint c-attn", inside: true, dark: true },
          { name: "indexer key", bytes: 256, cls: "m5-plate c-noise", inside: true },
        ];
    const rowBytes = d3.sum(parts, (q) => q.bytes);
    const rx = d3.scaleLinear([0, rowBytes], [m.l, W - m.r]);
    ruler.selectAll("*").remove();
    ruler.append("text").attr("class", "ol-th").attr("x", m.l).attr("y", 478).text(`One cached token in one attention layer: ${fmt.int(rowBytes)} bytes`);
    ruler.append("text").attr("class", "ol-t2").attr("x", W - m.r).attr("y", 478).attr("text-anchor", "end").text(fp8 ? "8-bit floats, one scale per 128 values" : "16-bit floats, no scales");
    let acc = 0;
    let lastNarrow = -1e9;
    for (const q of parts) {
      const x0 = rx(acc);
      const x1 = rx(acc + q.bytes);
      acc += q.bytes;
      ruler.append("rect").attr("class", q.cls).attr("x", x0 + 0.5).attr("y", 490).attr("width", Math.max(1.5, x1 - x0 - 1)).attr("height", 26).attr("rx", 2);
      if (q.inside) {
        ruler.append("text").attr("class", "m5-small m5-num").attr("x", (x0 + x1) / 2).attr("y", 507).attr("text-anchor", "middle").attr("font-weight", 600).attr("fill", q.dark ? "var(--ol-ink)" : "var(--ol-surface)").text(`${q.name} · ${q.bytes} B`);
      } else {
        // Too narrow to hold its name: the label goes under it, the last one right-aligned on the edge.
        const end = x1 > W - m.r - 30;
        const lx = end ? W - m.r : Math.max((x0 + x1) / 2, lastNarrow + 70);
        ruler.append("line").attr("stroke", "var(--ol-muted)").attr("x1", (x0 + x1) / 2).attr("x2", (x0 + x1) / 2).attr("y1", 517).attr("y2", 524);
        ruler.append("text").attr("class", "m5-small m5-num").attr("x", lx).attr("y", 537).attr("text-anchor", end ? "end" : "middle").attr("fill", "var(--ol-ink2)").text(`${q.name} · ${q.bytes} B`);
        lastNarrow = lx;
      }
    }

    out({
      tok: `${nMqa} × ${ROW[state.dtype].kv + ROW[state.dtype].ix} = ${fmt.int(perTok)}`,
      cache: fmt.bytes(perTok * n),
      st: fmt.bytes(stateBytes),
      tot: fmt.bytes(perTok * n + stateBytes),
      all: fmt.bytes(allTok * n),
      ratio: `${(allTok / perTok).toFixed(0)}×`,
      fit: fmt.int(Math.floor(100e9 / (perTok * n + stateBytes))),
      frac: n <= d.cfg.topk ? "all of it" : fmt.pct1(d.cfg.topk / n),
    });
    const cross = stateBytes / perTok;
    say(
      `<p>Only ${nMqa} of the ${d.blocks.length} blocks grow with the context, by ${ROW[state.dtype].kv} bytes for a key and a value and ${ROW[state.dtype].ix} for an indexer key. The ${nGdp} recurrent states weigh more than the whole attention cache until about ${fmt.int(Math.round(cross / 100) * 100)} tokens, then stay where they are.</p><p class="ol-src">${NAME[state.model]}, row sizes from <code>sparse_mqa_fp8_cache.py</code> and <code>indexer.py</code>, state shape from <code>gdp.py</code>. Convolution states and the draft head's own cache are left out. Decimal units.</p>`
    );
  }
  draw();
}
