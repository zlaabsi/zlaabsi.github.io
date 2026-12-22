// How long a Gated DeltaProduct head remembers, and what its convolution looks at.
// 2D: three views of one-dimensional quantities.
// Per token and per head the state is multiplied by exp(g) with
//   g = -exp(A_log) * softplus(w_decay . x + dt_bias).
// With the input term at zero, the half-life in tokens is ln 2 / (exp(A_log) softplus(dt_bias)).
//   by layer   every head of every layer, one layer picked out and described
//   all heads  the share of heads that remember longer than x, for both models
//   conv taps  where the width-4 causal convolution in front of q, k and v puts
//              its weight: share of absolute filter weight per tap, averaged over layers

import { d3, scaffold, svg, group, segmented, readout, note, axes, tip, fmt } from "../../olala/js/core.js";
import { DATA, NAME, modelSwitch, quantile } from "./m5.js";

const W = 720;
const H = 440;
const m = { l: 62, r: 22, t: 46, b: 46 };
const CAP = 1e5;
const short = (model) => NAME[model].replace("Mistral 5 ", "");
const tokens = (v) => (v > CAP ? "over 100,000" : v >= 100 ? fmt.int(Math.round(v)) : v.toFixed(1));

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const holder = d3.select(canvas).append("div").node();
  holder.style.maxWidth = "none";
  const state = { model: "flash", view: "half", pick: null };
  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), (state.pick = null), draw()));
  segmented(g1, {
    label: "view: every head by layer, all heads together, or the convolution in front",
    options: [
      { value: "half", label: "by layer" },
      { value: "dist", label: "all heads" },
      { value: "conv", label: "conv taps" },
    ],
    value: state.view,
    onChange: (v) => ((state.view = v), draw()),
  });
  const g2 = group(panel);
  const title = d3.select(g2).append("div").attr("class", "ol-group-title");
  const outBox = d3.select(g2).append("div").node();
  const say = note(g2);

  const layers = (model) => DATA[model].blocks.filter((b) => b.half);
  const allHeads = (model) => layers(model).flatMap((b) => b.half).sort(d3.ascending);
  const other = (model) => (model === "flash" ? "nano" : "flash");
  const refs = (d) => [
    { v: d.cfg.conv, label: `convolution window, ${d.cfg.conv} tokens` },
    { v: d.cfg.topk, label: `what one attention query can read, ${fmt.int(d.cfg.topk)} tokens` },
  ];

  function drawHalf(s, d) {
    const N = d.blocks.length;
    const L = layers(state.model);
    if (!state.pick || !L.some((b) => b.i === state.pick)) state.pick = L.reduce((a, b) => (quantile(b.half, 0.5) > quantile(a.half, 0.5) ? b : a)).i;
    const x = d3.scaleLinear([0, 1], [m.l, W - m.r]);
    const y = d3.scaleLog([0.3, CAP], [H - m.b, m.t]).clamp(true);
    axes(s, { x, y, W, H, m, xTicks: [0, 0.25, 0.5, 0.75, 1], xFormat: fmt.pct, yTicks: [1, 10, 100, 1000, 10000, 100000], yFormat: (v) => fmt.int(v), xLabel: "depth of the layer in the decoder", yLabel: "resting half-life of a head, tokens" });
    for (const ref of refs(d)) {
      s.append("line").attr("class", "ol-ref").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(ref.v)).attr("y2", y(ref.v));
      s.append("text").attr("class", "ol-t2 ol-halo").attr("x", W - m.r - 4).attr("y", y(ref.v) + (ref.v < 100 ? 15 : -6)).attr("text-anchor", "end").text(ref.label);
    }
    const jit = d3.randomUniform.source(d3.randomLcg(4))(-0.006, 0.006);
    const dots = [];
    for (const b of L) for (const h of b.half) dots.push({ x: b.i / N + jit(), h, i: b.i });
    const gDots = s.append("g");
    const circles = gDots
      .selectAll("circle")
      .data(dots)
      .join("circle")
      .attr("class", "ol-fill c-mamba")
      .attr("cx", (p) => x(p.x))
      .attr("cy", (p) => y(Math.min(p.h, CAP)));
    const guide = s.append("line").attr("stroke", "var(--ol-muted)").attr("stroke-width", 1).attr("y1", m.t).attr("y2", H - m.b);
    const med = (model) => layers(model).map((b) => [b.i / DATA[model].blocks.length, quantile(b.half, 0.5)]);
    const line = d3.line().x((p) => x(p[0])).y((p) => y(p[1]));
    s.append("path").attr("class", "ol-line c-muted").attr("stroke-width", 1.6).attr("stroke-dasharray", "5 4").attr("d", line(med(other(state.model))));
    s.append("path").attr("class", "ol-line c-ink").attr("stroke-width", 2.2).attr("d", line(med(state.model)));
    const meds = s
      .append("g")
      .selectAll("circle")
      .data(L)
      .join("circle")
      .attr("class", "ol-dot c-ink")
      .attr("cx", (b) => x(b.i / N))
      .attr("cy", (b) => y(quantile(b.half, 0.5)));
    const lg = s.append("g").attr("transform", `translate(${W - m.r - 272},${m.t - 12})`);
    lg.append("line").attr("class", "ol-line c-ink").attr("x1", 0).attr("x2", 22).attr("y1", -4).attr("y2", -4);
    lg.append("text").attr("class", "ol-t2").attr("x", 28).attr("y", 0).text(`median per layer, ${short(state.model)}`);
    lg.append("line").attr("class", "ol-line c-muted").attr("stroke-dasharray", "5 4").attr("x1", 196).attr("x2", 218).attr("y1", -4).attr("y2", -4);
    lg.append("text").attr("class", "ol-t2").attr("x", 224).attr("y", 0).text(short(other(state.model)));

    const all = allHeads(state.model);
    function pin(i) {
      state.pick = i;
      const b = L.find((q) => q.i === i);
      circles.attr("fill-opacity", (p) => (p.i === i ? 0.95 : 0.28)).attr("r", (p) => (p.i === i ? 2.9 : 1.9));
      circles.filter((p) => p.i === i).raise();
      meds.attr("r", (q) => (q.i === i ? 5 : 3.2));
      guide.attr("x1", x(i / N)).attr("x2", x(i / N));
      title.text(`Layer picked: block ${i}`);
      outBox.innerHTML = "";
      readout(outBox, [
        { key: "med", label: "its median, against all layers" },
        { key: "range", label: "its shortest and longest head" },
        { key: "long", label: "its heads above 1,000 tokens" },
        { key: "short", label: "its heads under 2 tokens" },
      ])({
        med: `${quantile(b.half, 0.5).toFixed(1)} / ${quantile(all, 0.5).toFixed(1)}`,
        range: `${tokens(b.half[0])} – ${tokens(b.half[b.half.length - 1])}`,
        long: `${b.half.filter((h) => h > 1000).length} of ${b.half.length}`,
        short: `${b.half.filter((h) => h < 2).length} of ${b.half.length}`,
      });
    }
    // Click anywhere in the plot to pick the nearest layer.
    s.append("rect")
      .attr("class", "ol-hit")
      .attr("x", m.l)
      .attr("y", m.t)
      .attr("width", W - m.l - m.r)
      .attr("height", H - m.t - m.b)
      .on("click", (evt) => {
        const [px] = d3.pointer(evt);
        pin(L.reduce((a, b) => (Math.abs(x(b.i / N) - px) < Math.abs(x(a.i / N) - px) ? b : a)).i);
      })
      .on("pointermove", (evt) => {
        const [px] = d3.pointer(evt);
        const b = L.reduce((a, q) => (Math.abs(x(q.i / N) - px) < Math.abs(x(a.i / N) - px) ? q : a));
        tip.show(evt, `<b>Block ${b.i}</b><br>median ${quantile(b.half, 0.5).toFixed(1)} tokens<div class="ol-tip-sub">click to pick this layer</div>`);
      })
      .on("pointerleave", tip.hide);
    pin(state.pick);
    say(
      `<p>Every layer holds heads of very different speeds: some forget within the convolution window, a few would keep a value for longer than the context. Across ${NAME[state.model]}, ${fmt.pct1(all.filter((h) => h > 1000).length / all.length)} of the ${fmt.int(all.length)} heads rest above 1,000 tokens and ${fmt.pct1(all.filter((h) => h < 2).length / all.length)} under 2.</p><p class="ol-src">Computed from <code>A_log</code> and <code>dt_bias</code>. The input-dependent term <code>w_decay·x</code> is set to zero, so this is each head's default, not what it does on a given text. Dots above 100,000 tokens are drawn at the top edge. Click the plot to pick another layer.</p>`
    );
  }

  function drawDist(s, d) {
    // The scale stops short of the edge so that its last tick label, 100,000, is not cut.
    const x = d3.scaleLog([0.3, CAP], [m.l, W - m.r - 22]).clamp(true);
    const y = d3.scaleLinear([0, 1], [H - m.b, m.t]);
    axes(s, { x, y, W, H, m, xTicks: [1, 10, 100, 1000, 10000, 100000], xFormat: (v) => fmt.int(v), yTicks: [0, 0.25, 0.5, 0.75, 1], yFormat: fmt.pct, xLabel: "resting half-life, tokens", yLabel: "share of heads that remember longer than that" });
    for (const ref of refs(d)) {
      s.append("line").attr("class", "ol-ref").attr("x1", x(ref.v)).attr("x2", x(ref.v)).attr("y1", m.t).attr("y2", H - m.b);
      // Each label sits to the right of its own line; the second one is shortened to fit before the edge.
      s.append("text").attr("class", "ol-t2 ol-halo").attr("x", x(ref.v) + 6).attr("y", m.t + 14).text(ref.v > 100 ? `attention reach, ${fmt.int(ref.v)} tokens` : ref.label);
    }
    const curve = (model) => {
      const a = allHeads(model);
      const pts = [[0.3, 1]];
      a.forEach((h, i) => pts.push([Math.min(h, CAP), 1 - (i + 1) / a.length]));
      return d3.line().x((p) => x(p[0])).y((p) => y(p[1])).curve(d3.curveStepAfter)(pts);
    };
    s.append("path").attr("class", "ol-line c-muted").attr("stroke-width", 1.8).attr("stroke-dasharray", "5 4").attr("d", curve(other(state.model)));
    s.append("path").attr("class", "ol-line c-mamba").attr("stroke-width", 2.6).attr("d", curve(state.model));
    const share = (model, v) => {
      const a = allHeads(model);
      return a.filter((h) => h > v).length / a.length;
    };
    // The medians are marked on the curves and named in a legend, in the empty part of the plot.
    [[state.model, "c-mamba", null, 2.6], [other(state.model), "c-muted", "5 4", 1.8]].forEach(([model, cls, dash, width], k) => {
      const med = quantile(allHeads(model), 0.5);
      s.append("circle").attr("class", `ol-dot ${cls}`).attr("r", 4.5).attr("cx", x(med)).attr("cy", y(0.5));
      const ly = y(0.84) + k * 22;
      const lx = x(120);
      s.append("line").attr("class", `ol-line ${cls}`).attr("stroke-width", width).attr("stroke-dasharray", dash).attr("x1", lx).attr("x2", lx + 24).attr("y1", ly - 4).attr("y2", ly - 4);
      s.append("text").attr("class", "ol-halo").attr("x", lx + 32).attr("y", ly).attr("font-weight", k ? 400 : 600).text(`${short(model)}, median ${med.toFixed(1)} tokens`);
    });
    title.text("share of heads that remember longer than");
    outBox.innerHTML = `<table class="m5-table"><thead><tr><th></th><th>Flash</th><th>Nano</th></tr></thead><tbody>${[d.cfg.conv, 100, 1000, d.cfg.topk]
      .map((v) => `<tr><td>${fmt.int(v)} tokens</td><td>${fmt.pct1(share("flash", v))}</td><td>${fmt.pct1(share("nano", v))}</td></tr>`)
      .join("")}</tbody></table>`;
    const ratio = quantile(allHeads("nano"), 0.5) / quantile(allHeads("flash"), 0.5);
    say(
      `<p>At the median, Nano's heads rest ${ratio.toFixed(1)} times slower than Flash's. Past the reach of one attention query, ${fmt.pct1(share("nano", d.cfg.topk))} of Nano's heads are still above half, against ${fmt.pct1(share("flash", d.cfg.topk))} of Flash's.</p><p class="ol-src">${fmt.int(allHeads("flash").length)} heads for Flash and ${fmt.int(allHeads("nano").length)} for Nano, all layers together. Same resting half-life as in the first view.</p>`
    );
  }

  function drawConv(s, d) {
    const L = layers(state.model);
    const mean = (rows) => rows[0].map((_, t) => d3.mean(rows, (r) => r[t]));
    const groups = [{ label: "query", sub: "", v: mean(L.map((b) => b.cq)) }];
    for (let j = 0; j < d.cfg.householder; j++) groups.push({ label: "key", sub: `update ${j + 1}`, v: mean(L.map((b) => b.ck[j])) });
    for (let j = 0; j < d.cfg.householder; j++) groups.push({ label: "value", sub: `update ${j + 1}`, v: mean(L.map((b) => b.cv[j])) });
    const x0 = d3.scaleBand(d3.range(groups.length), [m.l, W - m.r]).paddingInner(0.22).paddingOuter(0.1);
    const x1 = d3.scaleBand(d3.range(d.cfg.conv), [0, x0.bandwidth()]).padding(0.12);
    const y = d3.scaleLinear([0, 1], [H - m.b - 22, m.t]);
    const gy = s.append("g").attr("class", "ol-axis ol-axis--y");
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      gy.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(t)).attr("y2", y(t));
      gy.append("text").attr("x", m.l - 8).attr("y", y(t) + 4).attr("text-anchor", "end").text(fmt.pct(t));
    }
    s.append("text").attr("class", "ol-t2").attr("x", m.l).attr("y", m.t - 14).text("share of the filter's absolute weight on each of the last four tokens");
    const tapName = (t) => (t === d.cfg.conv - 1 ? "t" : `t−${d.cfg.conv - 1 - t}`);
    groups.forEach((g, gi) => {
      const gx = x0(gi);
      g.v.forEach((v, t) => {
        s.append("rect")
          .attr("class", "m5-plate c-mamba")
          .attr("fill-opacity", [0.25, 0.42, 0.65, 1][t])
          .attr("x", gx + x1(t))
          .attr("y", y(v))
          .attr("width", x1.bandwidth())
          .attr("height", y(0) - y(v))
          .on("mousemove", (evt) => tip.show(evt, `<b>${g.label}${g.sub ? `, ${g.sub}` : ""}</b><br>token ${tapName(t)}: ${fmt.pct1(v)}`))
          .on("mouseleave", tip.hide);
        // Only the oldest and the current token are named: four labels do not fit under four bars.
        if (t === 0 || t === d.cfg.conv - 1) s.append("text").attr("class", "m5-small").attr("x", gx + x1(t) + (t === 0 ? 0 : x1.bandwidth())).attr("y", y(0) + 14).attr("text-anchor", t === 0 ? "start" : "end").attr("fill", "var(--ol-ink2)").text(tapName(t));
      });
      s.append("text").attr("x", gx + x0.bandwidth() / 2).attr("y", H - 24).attr("text-anchor", "middle").attr("font-weight", 600).text(g.label);
      if (g.sub) s.append("text").attr("class", "m5-small").attr("x", gx + x0.bandwidth() / 2).attr("y", H - 9).attr("text-anchor", "middle").attr("fill", "var(--ol-ink2)").text(g.sub);
    });
    const last = d.cfg.conv - 1;
    title.text("weight on the current token");
    outBox.innerHTML = "";
    readout(outBox, [
      { key: "q", label: "query" },
      { key: "k", label: "keys, updates 1 → 3" },
      { key: "v", label: "values, updates 1 → 3" },
    ])({
      q: fmt.pct(groups[0].v[last]),
      k: groups.slice(1, 4).map((g) => fmt.pct(g.v[last])).join(" → "),
      v: groups.slice(4, 7).map((g) => fmt.pct(g.v[last])).join(" → "),
    });
    say(
      `<p>The query mostly reads the token it belongs to. Keys and values spread over the last two tokens, and from the first update to the third they lean a little more on the current one: the later updates write fresher content.</p><p class="ol-src">Mean over the ${L.length} GDP layers of ${NAME[state.model]}, from <code>q_conv1d</code>, <code>k_conv1d</code> and <code>v_conv1d</code>. A depthwise filter has ${d.cfg.conv} weights per channel; a SiLU follows it.</p>`
    );
  }

  function draw() {
    const d = DATA[state.model];
    holder.innerHTML = "";
    const label = { half: "resting half-life of every Gated DeltaProduct head, by layer", dist: "share of Gated DeltaProduct heads that remember longer than a given number of tokens, for both models", conv: "where the causal convolution of the GDP layers puts its weight" }[state.view];
    const s = svg(holder, W, H, `${NAME[state.model]}: ${label}`);
    s.style("min-width", "600px").style("max-width", "none");
    ({ half: drawHalf, dist: drawDist, conv: drawConv })[state.view](s, d);
  }
  draw();
}
