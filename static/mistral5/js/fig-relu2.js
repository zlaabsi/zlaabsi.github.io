// The activation of every feed-forward path: relu(c * tanh(x / c))^2, with
// c = 16 in both models (squared_relu_tanh_clamp_scale). Near zero it is the
// squared ReLU; far from zero it cannot exceed c^2. The lower strip is its
// slope, which is what a saturated unit loses.

import { d3, scaffold, svg, group, slider, readout, note, axes, fmt } from "../../olala/js/core.js";
import { DATA } from "./m5.js";

const act = (x, c) => Math.max(0, c * Math.tanh(x / c)) ** 2;

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 720;
  const HC = 380; // the activation
  const H = 512; // then its slope
  const m = { l: 60, r: 26, t: 44, b: 46 };
  const s = svg(canvas, W, H, "The clamped squared ReLU against the plain squared ReLU, and under it the slope of the clamped one");
  const plot = s.append("g");
  const C0 = DATA.flash.cfg.clamp;
  const g1 = group(panel);
  const cS = slider(g1, { label: "clamp scale c", min: 2, max: 32, step: 0.5, value: C0, format: (v) => v.toFixed(1), marks: [{ value: C0, label: `${C0} in both models`, align: "left" }], onInput: draw });
  const xS = slider(g1, { label: "pre-activation x", min: -10, max: 80, step: 0.5, value: 12, format: (v) => v.toFixed(1), onInput: draw });
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "y", label: "output" },
    { key: "plain", label: "plain squared ReLU" },
    { key: "cap", label: "ceiling, c²" },
    { key: "slope", label: "slope at x" },
  ]);
  const say = note(g2);

  function draw() {
    const c = cS.value;
    const x0 = xS.value;
    const x = d3.scaleLinear([-10, 80], [m.l, W - m.r]);
    const y = d3.scaleLinear([0, c * c * 1.25], [HC - m.b, m.t]).clamp(true);
    plot.selectAll("*").remove();
    axes(plot, { x, y, W, H: HC, m, xTicks: 9, yTicks: 5, xLabel: "pre-activation x", yLabel: "output" });
    const xs = d3.range(-10, 80.01, 0.25);
    const line = (f) => d3.line().x((v) => x(v)).y((v) => y(f(v))).defined((v) => f(v) <= c * c * 1.25)(xs);
    plot.append("line").attr("class", "ol-ref").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(c * c)).attr("y2", y(c * c));
    plot.append("text").attr("class", "ol-t2 ol-halo").attr("x", W - m.r - 4).attr("y", y(c * c) - 7).attr("text-anchor", "end").text(`ceiling c² = ${fmt.int(Math.round(c * c))}`);
    plot.append("path").attr("class", "ol-line c-muted").attr("stroke-dasharray", "6 5").attr("d", line((v) => Math.max(0, v) ** 2));
    plot.append("path").attr("class", "ol-line c-moe").attr("stroke-width", 2.8).attr("d", line((v) => act(v, c)));
    const xl = Math.min(0.78 * c, 40);
    plot.append("text").attr("class", "ol-t2 ol-halo").attr("x", x(xl) - 10).attr("y", y(xl * xl)).attr("text-anchor", "end").text("plain x²");
    plot.append("text").attr("class", "ol-halo").attr("x", x(Math.min(2.2 * c, 62))).attr("y", y(act(Math.min(2.2 * c, 62), c)) + 22).attr("font-weight", 600).text("clamped");
    plot.append("line").attr("class", "ol-ref").attr("x1", x(x0)).attr("x2", x(x0)).attr("y1", y(act(x0, c))).attr("y2", HC - m.b);
    plot.append("circle").attr("class", "ol-dot c-moe").attr("r", 5).attr("cx", x(x0)).attr("cy", y(act(x0, c)));
    // Slope of the activation: 2 c tanh(x/c) (1 - tanh(x/c)^2) for x > 0, zero below.
    const slopeAt = (v) => {
      if (v <= 0) return 0;
      const th = Math.tanh(v / c);
      return 2 * c * th * (1 - th * th);
    };
    const peakX = c * Math.atanh(1 / Math.sqrt(3));
    const peak = slopeAt(peakX);
    const y2 = d3.scaleLinear([0, peak * 1.12], [492, 418]);
    plot.append("text").attr("class", "ol-t2").attr("x", m.l).attr("y", 408).text("slope of the activation: what a gradient is multiplied by");
    plot.append("line").attr("stroke", "var(--ol-rule)").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y2(0)).attr("y2", y2(0));
    for (const tv of [0, peak]) {
      plot.append("text").attr("class", "m5-small m5-num").attr("x", m.l - 8).attr("y", y2(tv) + 4).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text(tv === 0 ? "0" : tv.toFixed(1));
    }
    plot.append("line").attr("class", "ol-ref").attr("x1", x(peakX)).attr("x2", x(peakX)).attr("y1", y2(peak)).attr("y2", y2(0));
    plot.append("path").attr("class", "ol-line c-moe").attr("stroke-width", 2.2).attr("d", d3.line().x((v) => x(v)).y((v) => y2(slopeAt(v)))(xs));
    // On the right, clear of the marker wherever the slider puts it.
    plot.append("text").attr("class", "ol-t2 ol-halo").attr("x", W - m.r).attr("y", y2(peak) + 4).attr("text-anchor", "end").text(`steepest at x = ${peakX.toFixed(1)}, then it falls back to zero`);
    plot.append("circle").attr("class", "ol-dot c-moe").attr("r", 4.5).attr("cx", x(x0)).attr("cy", y2(slopeAt(x0)));
    const t = Math.tanh(x0 / c);
    const slope = x0 > 0 ? 2 * c * t * (1 - t * t) : 0;
    out({
      y: act(x0, c).toFixed(2),
      plain: (Math.max(0, x0) ** 2).toFixed(2),
      cap: fmt.int(Math.round(c * c)),
      slope: slope.toFixed(3),
    });
    say(
      `<p>For small inputs the two curves coincide: \\(c\\tanh(x/c) \\approx x\\). The slope peaks near \\(x \\approx 0.66\\,c\\) and then falls back to zero, so a unit pushed far into saturation stops receiving gradient, the same as a unit stuck below zero.</p><p class="ol-src">Exact arithmetic on \\(\\max(0,\\, c\\tanh(x/c))^2\\). Both checkpoints set <code>squared_relu_tanh_clamp_scale</code> to ${C0}.</p>`
    );
  }
  draw();
}
