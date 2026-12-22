// What the shortcut buys: the critical path of a block.
// 2D: this is a schedule, and a schedule is read along one axis. The routed
// experts need nothing from the mixer (the previous figure shows why), so they
// can run beside it. The durations are set with the sliders; they are yours,
// not measurements.

import { d3, scaffold, svg, group, slider, readout, note } from "../../olala/js/core.js";

const W = 720;
const H = 236;

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const s = svg(canvas, W, H, "Critical path of a block when the routed experts wait for the mixer and when they run beside it");

  const g0 = s.append("g").attr("transform", "translate(0,-236)");
  // ---- Critical path.
  g0.append("text").attr("class", "ol-th").attr("x", 20).attr("y", 278).text("Critical path of the block");
  g0.append("text").attr("class", "ol-t2").attr("x", 700).attr("y", 278).attr("text-anchor", "end").text("time →");
  const rowS = 300;
  const rowP = 372;
  g0.append("text").attr("x", 20).attr("y", rowS + 18).text("experts wait");
  g0.append("text").attr("class", "ol-t2").attr("x", 20).attr("y", rowS + 34).text("for the mixer");
  g0.append("text").attr("x", 20).attr("y", rowP + 18).text("with the");
  g0.append("text").attr("x", 20).attr("y", rowP + 34).text("shortcut");
  const bars = g0.append("g");

  const g1 = group(panel, "relative durations");
  const sm = slider(g1, { label: "mixer", min: 0.5, max: 10, step: 0.1, value: 4, format: (v) => v.toFixed(1), onInput: draw });
  const sr = slider(g1, { label: "router and routed experts", min: 0.5, max: 10, step: 0.1, value: 3.5, format: (v) => v.toFixed(1), onInput: draw });
  const ss = slider(g1, { label: "shared expert", min: 0.5, max: 5, step: 0.1, value: 1.5, format: (v) => v.toFixed(1), onInput: draw });
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "seq", label: "experts wait: mixer + routed + shared" },
    { key: "par", label: "shortcut: max(mixer + shared, routed)" },
    { key: "gain", label: "time saved" },
    { key: "crit", label: "the block now waits for" },
  ]);
  const say = note(g2);

  function draw() {
    const m = sm.value;
    const r = sr.value;
    const sh = ss.value;
    const seq = m + r + sh;
    const par = Math.max(m + sh, r);
    const x = d3.scaleLinear([0, seq * 1.12], [124, 700]);
    bars.selectAll("*").remove();
    const bar = (t0, t1, y, label, cls, h = 26) => {
      bars.append("rect").attr("class", cls).attr("x", x(t0)).attr("y", y).attr("width", Math.max(1, x(t1) - x(t0) - 2)).attr("height", h).attr("rx", 3);
      if (x(t1) - x(t0) > 58) bars.append("text").attr("class", "m5-small").attr("x", (x(t0) + x(t1)) / 2 - 1).attr("y", y + h / 2 + 4).attr("text-anchor", "middle").text(label);
    };
    bar(0, m, rowS + 4, "mixer", "ol-soft c-mamba");
    bar(m, m + r, rowS + 4, "routed", "ol-soft c-moe");
    bar(m + r, seq, rowS + 4, "shared", "ol-soft c-moe");
    bars.append("text").attr("class", "m5-num").attr("x", x(seq) + 6).attr("y", rowS + 22).attr("font-weight", 600).text(seq.toFixed(1));
    bar(0, m, rowP - 6, "mixer", "ol-soft c-mamba", 22);
    bar(m, m + sh, rowP - 6, "shared", "ol-soft c-moe", 22);
    bar(0, r, rowP + 20, "routed", "ol-soft c-moe", 22);
    bars.append("line").attr("class", "ol-ref").attr("x1", x(par)).attr("x2", x(par)).attr("y1", rowP - 12).attr("y2", rowP + 48);
    bars.append("text").attr("class", "m5-num").attr("x", x(par) + 6).attr("y", rowP + 22).attr("font-weight", 600).text(par.toFixed(1));
    const ax = bars.append("g").attr("class", "ol-axis");
    ax.append("line").attr("x1", 124).attr("x2", 700).attr("y1", 438).attr("y2", 438);
    for (const t of x.ticks(6)) ax.append("text").attr("x", x(t)).attr("y", 456).attr("text-anchor", "middle").text(t);

    out({
      seq: seq.toFixed(1),
      par: par.toFixed(1),
      gain: `${(seq - par).toFixed(1)} · ${((1 - par / seq) * 100).toFixed(0)}%`,
      crit: r > m + sh ? "routed experts" : "mixer, then shared",
    });
    say(
      `<p>The saving is the shorter of the two tracks, \\(\\min(t_\\text{routed},\\, t_\\text{mixer} + t_\\text{shared})\\). ${r > m + sh ? "Here the experts are the long track, so the mixer is the part that became free." : "Here the experts finish first: their whole duration has left the critical path."}</p><p class="ol-src">A model of the dependency graph, with durations you set. It assumes the two tracks do not slow each other down; on one GPU they share the same cores, which is what the reference implementation's scheduling of the side stream is for.</p>`
    );
  }
  draw();
}
