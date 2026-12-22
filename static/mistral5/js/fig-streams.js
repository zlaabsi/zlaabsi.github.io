// The three residual streams, from the learned gates of the checkpoint.
// Each sublayer writes   x_s <- keep_s * x_s + write_s * update
// with keep_s = 1 - 0.1 * sigmoid(-d_s) and write_s = 2 * sigmoid(b_s), and each
// reader takes  sum_s sigmoid(a_s) * x_s  before its RMSNorm. All gates are
// scalars per stream and per sublayer: they do not depend on the input.
//
// Top: the retention applied at each write. Middle: who reads which stream.
// Bottom: what is left of something written at the chosen sublayer.

import { d3, scaffold, svg, group, slider, note, fmt } from "../../olala/js/core.js";
import { DATA, NAME, HUE, STREAM, modelSwitch } from "./m5.js";

const W = 720;
const H = 540;
const L = 76;
const R = W - 16;

// One entry per write, in the order the model applies them.
function writes(d) {
  const out = [];
  for (const b of d.blocks) {
    out.push({ block: b.i, kind: b.mixer, read: b.mr, write: b.mw, keep: b.mk, short: null });
    if (b.ffn !== "none") out.push({ block: b.i, kind: b.ffn, read: b.fr, write: b.fw, keep: b.fk, short: b.sr || null });
  }
  return out;
}

const READERS = [
  { label: "GDP mixers", pick: (b) => (b.mixer === "gdp" ? b.mr : null) },
  { label: "sparse MQA", pick: (b) => (b.mixer === "mqa" ? b.mr : null) },
  { label: "shared experts", pick: (b) => (b.ffn === "moe" ? b.fr : null) },
  { label: "routed experts", pick: (b) => b.sr || null },
  { label: "dense FFN", pick: (b) => (b.ffn === "dense" ? b.fr : null) },
];

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const holder = d3.select(canvas).append("div").node();
  holder.style.maxWidth = "none";
  const state = { model: "flash", at: 1 };

  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => {
    state.model = v;
    state.at = 1;
    build();
  });
  const sliderBox = d3.select(g1).append("div").node();
  const legend = d3.select(g1).append("div").attr("class", "ol-legend").style("margin-top", "10px");
  STREAM.forEach((c, i) => legend.append("span").attr("class", c).html(`<span class="ol-key" style="background:var(--c)"></span>stream ${i}`));
  const g2 = group(panel, "mean read gate, by reader");
  const table = d3.select(g2).append("table").attr("class", "m5-table");
  const say = note(g2);

  let redraw = () => {};

  function build() {
    const d = DATA[state.model];
    const Wr = writes(d);
    const S = Wr.length;
    const cw = (R - L) / S;
    const xc = (j) => L + (j + 0.5) * cw;
    holder.innerHTML = "";
    const s = svg(holder, W, H, `${NAME[state.model]}: retention, reads and survival of the three residual streams across its ${S} sublayers`);
    s.style("min-width", "600px").style("max-width", "none");

    // ---- Panel A: retention at each write.
    const A = { t: 38, b: 138 };
    const yA = d3.scaleLinear([0.9, 0.97], [A.b, A.t]);
    s.append("text").attr("class", "ol-th").attr("x", 14).attr("y", 20).text("Retention applied at each write");
    const axA = s.append("g").attr("class", "ol-axis ol-axis--y");
    for (const t of [0.9, 0.92, 0.94, 0.96]) {
      axA.append("line").attr("x1", L).attr("x2", R).attr("y1", yA(t)).attr("y2", yA(t));
      axA.append("text").attr("x", L - 8).attr("y", yA(t) + 4).attr("text-anchor", "end").text(t.toFixed(2));
    }
    const lineA = d3.line().x((v, j) => xc(j)).y((v) => yA(v)).curve(d3.curveStepAfter);
    STREAM.forEach((c, i) => s.append("path").attr("class", `ol-line ${c}`).attr("stroke-width", 1.8).attr("d", lineA(Wr.map((w) => w.keep[i]))));

    // ---- Panel B: reads.
    const B0 = 186;
    s.append("text").attr("class", "ol-th").attr("x", 14).attr("y", B0 - 18).text("Who reads which stream");
    s.append("text").attr("class", "ol-t2").attr("x", R).attr("y", B0 - 18).attr("text-anchor", "end").text("darker = gate closer to 1");
    // Sublayer kinds.
    s.append("text").attr("class", "m5-small").attr("x", L - 8).attr("y", B0 + 7).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text("sublayer");
    s.append("g")
      .selectAll("rect")
      .data(Wr)
      .join("rect")
      .attr("class", (w) => `m5-plate ${HUE[w.kind]}`)
      .attr("x", (w, j) => L + j * cw + 0.5)
      .attr("y", B0)
      .attr("width", Math.max(1, cw - 1))
      .attr("height", 7);
    const rowY = (i) => B0 + 20 + i * 46;
    STREAM.forEach((c, i) => {
      const y = rowY(i);
      s.append("text").attr("x", L - 8).attr("y", y + 13).attr("text-anchor", "end").text(`stream ${i}`);
      s.append("text").attr("class", "m5-small").attr("x", L - 8).attr("y", y + 31).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text("routed");
      s.append("g")
        .selectAll("rect")
        .data(Wr)
        .join("rect")
        .attr("class", `m5-cell ${c}`)
        .attr("x", (w, j) => L + j * cw)
        .attr("y", y)
        .attr("width", cw + 0.3)
        .attr("height", 18)
        .attr("fill-opacity", (w) => w.read[i]);
      s.append("g")
        .selectAll("rect")
        .data(Wr.map((w, j) => ({ w, j })).filter((o) => o.w.short))
        .join("rect")
        .attr("class", `m5-cell ${c}`)
        .attr("x", (o) => L + o.j * cw)
        .attr("y", y + 22)
        .attr("width", cw + 0.3)
        .attr("height", 12)
        .attr("fill-opacity", (o) => o.w.short[i]);
      s.append("rect").attr("class", "m5-frame").attr("x", L).attr("y", y).attr("width", R - L).attr("height", 18);
      s.append("rect").attr("class", "m5-frame").attr("x", L).attr("y", y + 22).attr("width", R - L).attr("height", 12);
    });

    // ---- Panel C: survival.
    const C = { t: 392, b: 498 };
    const yC = d3.scaleLog([1e-4, 1], [C.b, C.t]).clamp(true);
    const titleC = s.append("text").attr("class", "ol-th").attr("x", 14).attr("y", C.t - 22);
    const axC = s.append("g").attr("class", "ol-axis ol-axis--y");
    for (const t of [1, 0.1, 0.01, 0.001, 0.0001]) {
      axC.append("line").attr("x1", L).attr("x2", R).attr("y1", yC(t)).attr("y2", yC(t));
      axC.append("text").attr("x", L - 8).attr("y", yC(t) + 4).attr("text-anchor", "end").text(t >= 0.01 ? fmt.pct(t) : `${t * 100}%`);
    }
    const axX = s.append("g").attr("class", "ol-axis");
    const step = S > 80 ? 10 : 8;
    for (let j = step; j <= S; j += step) axX.append("text").attr("x", xc(j - 1)).attr("y", C.b + 18).attr("text-anchor", "middle").text(j);
    s.append("text").attr("class", "ol-t2").attr("x", R).attr("y", H - 6).attr("text-anchor", "end").text("sublayer, in the order the model runs them");
    const curves = STREAM.map((c) => s.append("path").attr("class", `ol-line ${c}`).attr("stroke-width", 2.2));
    const marker = s.append("line").attr("class", "ol-ref").attr("y1", A.t - 6).attr("y2", C.b);
    const endLabel = s.append("text").attr("class", "ol-t2 m5-num").attr("x", R).attr("y", C.t - 22).attr("text-anchor", "end");

    // Click anywhere on the drawing to move the marker.
    s.append("rect")
      .attr("class", "ol-hit")
      .attr("x", L)
      .attr("y", A.t)
      .attr("width", R - L)
      .attr("height", C.b - A.t)
      .on("click", (evt) => {
        const [px] = d3.pointer(evt);
        ctl.set(Math.max(1, Math.min(S, Math.floor((px - L) / cw) + 1)), true);
      });

    sliderBox.innerHTML = "";
    const ctl = slider(sliderBox, { label: "something is written at sublayer", min: 1, max: S, step: 1, value: state.at, format: (v) => String(Math.round(v)), onInput: () => redraw() });
    redraw = () => {
      const at = Math.round(ctl.value);
      state.at = at;
      const j0 = at - 1;
      marker.attr("x1", xc(j0)).attr("x2", xc(j0));
      const left = [];
      STREAM.forEach((c, i) => {
        let v = 1;
        const pts = [[xc(j0), 1]];
        for (let j = j0 + 1; j < S; j++) {
          v *= Wr[j].keep[i];
          pts.push([xc(j), v]);
        }
        left[i] = v;
        curves[i].attr("d", d3.line().x((p) => p[0]).y((p) => yC(p[1]))(pts));
      });
      // What is left at the output, written beside the title: on the curves the three values sat on each other.
      const pc = (v) => (v >= 0.01 ? fmt.pct1(v) : `${(v * 100).toFixed(2)}%`);
      endLabel.text(null);
      if (at < S) {
        endLabel.append("tspan").text("left at the output: ");
        [0, 1, 2].forEach((i) => {
          endLabel.append("tspan").attr("class", STREAM[i]).attr("fill", "var(--c)").attr("font-weight", 600).text(`s${i} ${pc(left[i])}`);
          if (i < 2) endLabel.append("tspan").text(" · ");
        });
      }
      const w = Wr[j0];
      titleC.text(`What is left of a write made at sublayer ${at} (block ${w.block})`);
      const hi = left.indexOf(Math.max(...left));
      const lo = left.indexOf(Math.min(...left));
      const ratio = left[hi] / left[lo];
      say(
        `<p>By the output, stream ${hi} still holds ${ratio >= 1.5 ? `${ratio.toFixed(ratio >= 10 ? 0 : 1)} times more` : "about as much"} of this write ${ratio >= 1.5 ? `than stream ${lo}` : "as the others"}. A write keeps between ${fmt.pct(1 - d.cfg.forget)} and 100% of what a stream held, so everything fades unless it is written again; readers normalise what they take, so only the mix matters, not the scale.</p><p class="ol-src">Gates read from <code>${d.repo.split("/")[1]}</code>. This is the fixed part of the wiring: what the sublayers write into the streams depends on the input, the gates do not.</p>`
      );
    };
    redraw();

    // Reader table.
    const rows = READERS.map((r) => {
      const picks = d.blocks.map(r.pick).filter(Boolean);
      return { label: `${r.label} (${picks.length})`, v: [0, 1, 2].map((i) => d3.mean(picks, (p) => p[i])) };
    });
    rows.push({ label: "final readout", v: d.finalRead });
    table.html(
      `<thead><tr><th></th>${[0, 1, 2].map((i) => `<th>s${i}</th>`).join("")}</tr></thead><tbody>${rows
        .map((r) => `<tr><td>${r.label}</td>${r.v.map((v) => `<td>${v.toFixed(2)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`
    );
  }
  build();
}
