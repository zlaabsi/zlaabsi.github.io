// The wiring of the three residual streams, as a relief.
// 2.5D: the data has three axes of its own. The streams are three lanes, the
// sublayers follow each other along them, and every sublayer has one learned
// gate per lane. Height is the value of that gate, so the lane a sublayer
// leans on stands out as a ridge, and a lane that a kind of sublayer ignores
// stays flat. A heat strip shows the same numbers with shade, which the eye
// ranks poorly; here they are lengths.
//
//   write   x_s <- keep_s * x_s + write_s * update,   write_s = 2 * sigmoid(b_s)
//   read    sum_s sigmoid(a_s) * x_s
//   keep_s = 1 - 0.1 * sigmoid(-d_s)
//
// All values are read from the checkpoint by scripts/mistral5_weights.py.

import { d3, scaffold, svg, group, segmented, note, tip, isoProjector, fmt } from "../../olala/js/core.js";
import { DATA, NAME, HUE, STREAM, LABEL, modelSwitch } from "./m5.js";

const W = 760;
const H = 452;
const LANE = 70; // distance between two lanes
const BW = 22; // depth of a bar
const ZMAX = 48; // height of a gate equal to 1
const LEN = 590; // length of the lanes

const MODES = [
  { value: "write", label: "write" },
  { value: "read", label: "read" },
  { value: "routed", label: "routed" },
  { value: "forget", label: "forget" },
];
const WHAT = {
  write: "write gate",
  read: "read gate",
  routed: "read gate of the routed experts",
  forget: "share of the allowed forgetting",
};

// One entry per sublayer, in the order the model runs them.
function sublayers(d) {
  const out = [];
  for (const b of d.blocks) {
    out.push({ block: b.i, kind: b.mixer, read: b.mr, write: b.mw, keep: b.mk, short: null });
    if (b.ffn !== "none") out.push({ block: b.i, kind: b.ffn, read: b.fr, write: b.fw, keep: b.fk, short: b.sr || null });
  }
  return out;
}

export default function mount(root) {
  const { canvas, panel } = scaffold(root, { wide: true });
  const s = svg(canvas, W, H, "Relief of the learned gates of the three residual streams: one bar per sublayer and per stream");
  const scene = s.append("g");
  const iso = isoProjector({ ox: 190, oy: 104, angle: (22 * Math.PI) / 180 });
  const state = { model: "flash", mode: "write" };

  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), draw()));
  segmented(g1, { label: "height of a bar: write gate, read gate, read gate of the routed experts, or forgetting", options: MODES, value: state.mode, onChange: (v) => ((state.mode = v), draw()) });
  const legend = d3.select(g1).append("div").attr("class", "ol-legend").style("margin-top", "10px");
  STREAM.forEach((c, i) => legend.append("span").attr("class", c).html(`<span class="ol-key" style="background:var(--c)"></span>stream ${i}`));
  const g2 = group(panel);
  const title = d3.select(g2).append("div").attr("class", "ol-group-title");
  const table = d3.select(g2).append("table").attr("class", "m5-table");
  const say = note(g2);

  function draw() {
    const d = DATA[state.model];
    const Sub = sublayers(d);
    const S = Sub.length;
    const dx = LEN / S;
    const value = (w, i) => {
      if (state.mode === "write") return w.write[i] / 2;
      if (state.mode === "read") return w.read[i];
      if (state.mode === "routed") return w.short ? w.short[i] : null;
      return (1 - w.keep[i]) / d.cfg.forget;
    };
    const shown = (w, i) => {
      if (state.mode === "write") return w.write[i].toFixed(2);
      if (state.mode === "read") return w.read[i].toFixed(2);
      if (state.mode === "routed") return w.short[i].toFixed(2);
      return `keeps ${fmt.pct1(w.keep[i])}`;
    };
    scene.selectAll("*").remove();

    // Lanes, back to front, then their bars.
    for (let i = 0; i < 3; i++) {
      const y0 = i * LANE;
      const g = scene.append("g").attr("class", STREAM[i]);
      g.append("path")
        .attr("d", iso.path([[-6, y0 - 3, 0], [LEN + 6, y0 - 3, 0], [LEN + 6, y0 + BW + 3, 0], [-6, y0 + BW + 3, 0]]))
        .attr("class", "ol-fill")
        .attr("opacity", 0.1);
      Sub.forEach((w, j) => {
        const v = value(w, i);
        if (v === null) return;
        const b3 = iso.box(j * dx, y0, 0, dx - 1.3, BW, Math.max(0.6, ZMAX * v));
        const bar = g.append("g");
        bar.append("path").attr("d", b3.left).attr("class", "ol-fill").attr("opacity", 0.62).attr("stroke", "var(--ol-surface)").attr("stroke-width", 0.4);
        bar.append("path").attr("d", b3.right).attr("class", "ol-fill").attr("opacity", 0.8);
        bar.append("path").attr("d", b3.top).attr("class", "ol-fill").attr("stroke", "var(--ol-surface)").attr("stroke-width", 0.5);
        bar
          .on("pointermove", (ev) => tip.show(ev, `<b>Sublayer ${j + 1}</b> · block ${w.block}, ${LABEL[w.kind]}<br>stream ${i}: ${WHAT[state.mode]} ${shown(w, i)}`))
          .on("pointerleave", tip.hide);
      });
      // The lane's name sits just above its first bars, however tall they are in this view.
      const lead = ZMAX * Math.max(0, ...Sub.slice(0, 5).map((w) => value(w, i) || 0));
      const [lx, ly] = iso(-6, y0 + BW / 2, 0);
      scene.append("text").attr("class", "ol-halo").attr("x", lx - 2).attr("y", ly - lead - 12).attr("text-anchor", "middle").text(`stream ${i}`);
    }

    // What each sublayer is, on the ground in front of the lanes.
    const yk = 2 * LANE + BW + 12;
    Sub.forEach((w, j) => {
      scene
        .append("path")
        .attr("d", iso.path([[j * dx, yk, 0], [j * dx + dx - 1.3, yk, 0], [j * dx + dx - 1.3, yk + 9, 0], [j * dx, yk + 9, 0]]))
        .attr("class", `m5-plate ${HUE[w.kind]}`);
    });
    const step = S > 80 ? 20 : 15;
    for (const j of [1, ...d3.range(step, S + 1, step)]) {
      const [px, py] = iso((j - 0.5) * dx, yk + 9, 0);
      scene.append("text").attr("class", "m5-small m5-num").attr("x", px - 6).attr("y", py + 16).attr("text-anchor", "middle").attr("fill", "var(--ol-ink2)").text(j);
    }
    const [ex, ey] = iso(LEN, yk + 9, 0);
    scene.append("text").attr("class", "ol-t2").attr("x", ex - 6).attr("y", ey + 34).attr("text-anchor", "end").text("sublayer, in the order the model runs them");
    // Height scale, at the far end of the back lane.
    const [sx, sy] = iso(LEN + 6, -3, 0);
    scene.append("line").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1).attr("x1", sx + 12).attr("x2", sx + 12).attr("y1", sy).attr("y2", sy - ZMAX);
    for (const t of [0, 1]) {
      scene.append("line").attr("stroke", "var(--ol-ink2)").attr("x1", sx + 8).attr("x2", sx + 16).attr("y1", sy - ZMAX * t).attr("y2", sy - ZMAX * t);
    }
    const unit = { write: ["0", "2"], read: ["0", "1"], routed: ["0", "1"], forget: ["keeps all", "keeps 90%"] }[state.mode];
    // Right-aligned on the edge of the drawing: the longer labels would run past it if centred.
    scene.append("text").attr("class", "m5-small").attr("x", W - 8).attr("y", sy + 15).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text(unit[0]);
    scene.append("text").attr("class", "m5-small").attr("x", W - 8).attr("y", sy - ZMAX - 7).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text(unit[1]);
    scene.append("text").attr("class", "ol-th").attr("x", 14).attr("y", 24).text(`${NAME[state.model]}: ${WHAT[state.mode]}, per sublayer and per stream`);

    // Means by kind of sublayer.
    const kinds = state.mode === "routed" ? [["moe", "routed experts"]] : [["gdp", "GDP mixers"], ["mqa", "sparse MQA"], ["moe", state.mode === "read" ? "shared experts" : "latent MoE"], ["dense", "dense FFN"]];
    const raw = (w, i) => (state.mode === "write" ? w.write[i] : state.mode === "read" ? w.read[i] : state.mode === "routed" ? w.short[i] : w.keep[i]);
    const rows = kinds.map(([k, name]) => {
      const sel = Sub.filter((w) => w.kind === k && (state.mode !== "routed" || w.short));
      return `<tr><td>${name} (${sel.length})</td>${[0, 1, 2].map((i) => `<td>${d3.mean(sel, (w) => raw(w, i)).toFixed(state.mode === "forget" ? 3 : 2)}</td>`).join("")}</tr>`;
    });
    title.text(state.mode === "forget" ? "mean retention, by kind of sublayer" : `mean ${WHAT[state.mode]}, by kind of sublayer`);
    table.html(`<thead><tr><th></th>${[0, 1, 2].map((i) => `<th>s${i}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody>`);

    const slow = [0, 1, 2].reduce((a, i) => (d3.mean(Sub, (w) => w.keep[i]) > d3.mean(Sub, (w) => w.keep[a]) ? i : a), 0);
    const text = {
      write: `A write gate can go from 0 to 2. A flat stretch on a lane means that kind of sublayer hardly writes there. The gate multiplies an output whose own scale is free, so a low bar is a weak connection in the wiring, not proof of a small contribution.`,
      read: `Each sublayer mixes the three lanes with these gates before normalising. Ridges that alternate between two lanes show sublayers taking turns on them; stream ${slow} is the one most readers leave alone.`,
      routed: (() => {
        // The mean hides a switch: compare the last third of the routed reads with the rest.
        const R = Sub.filter((w) => w.short);
        const cut = Math.floor((2 * R.length) / 3);
        const m = (rows, i) => d3.mean(rows, (w) => w.short[i]).toFixed(2);
        const main = [0, 1, 2].filter((i) => i !== slow).reduce((a, i) => (d3.mean(R.slice(0, cut), (w) => w.short[i]) > d3.mean(R.slice(0, cut), (w) => w.short[a]) ? i : a));
        return `Only mixture-of-experts sublayers have this second read, taken at the start of their block. Through the first two thirds the routed experts read stream ${main} (${m(R.slice(0, cut), main)}) and little of stream ${slow}, the slow one (${m(R.slice(0, cut), slow)}). In the last third they switch: ${m(R.slice(cut), slow)} on stream ${slow}, ${m(R.slice(cut), main)} on stream ${main}.`;
      })(),
      forget: `Full height means the stream keeps 90% of its content at that write, the lowest the parametrisation allows. Stream ${slow} stays low: it forgets least.`,
    }[state.mode];
    say(`<p>${text}</p><p class="ol-src">${S} sublayers × 3 streams, from the gates of <code>${d.repo.split("/")[1]}</code>. Hover a bar for its value.</p>`);
  }
  draw();
}
