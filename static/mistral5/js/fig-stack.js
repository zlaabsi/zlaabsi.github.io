// The decoder, block by block, read from `hybrid_layer_pattern` in params.json.
// 2.5D: a tower, because depth is a real axis of the model. Three decisions
// make it readable at 52 blocks:
//   - a block is one plate in two parts side by side, the mixer and then the
//     feed-forward part, so a block with no feed-forward part is shorter and
//     the tower shows it as a notch;
//   - blocks are grouped by attention cycle: a small gap precedes every
//     attention block, which is how the configuration string is built;
//   - the tower stands on the embedding and carries the output layer.
// On the left, three columns for the three residual streams: one bar per block,
// its length the read gate of that block's mixer on that stream, measured in
// the checkpoint. On the right, a lane read at the height of each block.
// Clicking a block pins it and prints its own gates, parameters and horizon.

import { d3, scaffold, svg, group, segmented, readout, note, tip, isoProjector, fmt } from "../../olala/js/core.js";
import { DATA, NAME, HUE, STREAM, LABEL, modelSwitch, blockParams, quantile, billions } from "./m5.js";

const W = 760;
const PL = 7.5; // thickness of a plate
const PITCH = 9; // plate and the gap above it
const GROUP = 5; // extra gap before an attention block
const XM = 100; // the mixer takes the plate from 0 to XM, the feed-forward part from XM to FW
const FW = 150;
const FD = 90;
const TOP = 64;
const OX = 204;
const COL = [34, 60, 86]; // left edge of the three stream columns
const COLW = 22;
const X0 = 392;
const X1 = 742;

const LANES = [
  { value: "stored", label: "stored" },
  { value: "active", label: "per token" },
  { value: "horizon", label: "horizon" },
];

export default function mount(root) {
  const { canvas, panel } = scaffold(root, { wide: true });
  const holder = d3.select(canvas).append("div").node();
  holder.style.maxWidth = "none";

  const g1 = group(panel);
  const state = { model: "flash", lane: "stored", pick: 4 };
  modelSwitch(g1, state.model, (v) => ((state.model = v), (state.pick = 4), draw()));
  segmented(g1, { label: "lane on the right: parameters stored, read per token, or memory horizon", options: LANES, value: state.lane, onChange: (v) => ((state.lane = v), draw()) });
  const legend = d3.select(g1).append("div").attr("class", "ol-legend").style("margin-top", "10px");
  for (const k of ["gdp", "mqa", "moe", "dense"]) {
    legend.append("span").attr("class", HUE[k]).html(`<span class="ol-key" style="background:var(--c)"></span>${LABEL[k]}`);
  }
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "blocks", label: "blocks: GDP / sparse MQA mixers" },
    { key: "ffn", label: "latent MoE / dense / none" },
    { key: "stored", label: "parameters stored" },
    { key: "active", label: "read per token" },
  ]);
  const g3 = group(panel);
  const pickTitle = d3.select(g3).append("div").attr("class", "ol-group-title");
  const pickTable = d3.select(g3).append("table").attr("class", "m5-table");
  const say = note(g3);

  function draw() {
    const d = DATA[state.model];
    const B = d.blocks;
    const N = B.length;
    // Height of each block: a gap opens before every attention block.
    const z = [];
    let acc = 0;
    for (const b of B) {
      if (b.mixer === "mqa") acc += GROUP;
      z.push(acc);
      acc += PITCH;
    }
    const towerH = acc;
    const oy = TOP + towerH + 20;
    const H = oy + (FW + FD) / 2 + 70; // room under the base for its two-line label
    holder.innerHTML = "";
    const s = svg(holder, W, H, `${NAME[state.model]}: a tower of its ${N} decoder blocks grouped by attention cycle, three columns of read gates on its left and one measured quantity per block on its right`);
    s.style("min-width", "600px").style("max-width", "none");
    const iso = isoProjector({ ox: OX, oy });
    const zOf = (b) => z[b.i - 1];
    const rowY = (b) => iso(FW, 0, zOf(b) + PL / 2)[1];
    const leftY = (b) => iso(0, FD, zOf(b) + PL / 2)[1];
    const cx = iso(FW / 2, FD / 2, 0)[0];

    // Opaque faces in three tones of the block's hue. Transparent faces let the
    // plates behind show through and turned the tower into a blur.
    const face = (g, b3, cls) => {
      const gg = g.append("g").attr("class", cls);
      gg.append("path").attr("d", b3.left).attr("class", "m5-left");
      gg.append("path").attr("d", b3.right).attr("class", "m5-right");
      gg.append("path").attr("d", b3.top).attr("class", "m5-top");
    };

    // The base: the embedding table the tower stands on.
    face(s.append("g"), iso.box(-7, -7, -15, FW + 14, FD + 14, 10), "c-muted");
    s.append("text").attr("x", cx).attr("y", H - 30).attr("text-anchor", "middle").text(`token embedding, ${fmt.int(d.cfg.vocab)} × ${fmt.int(d.cfg.dim)}`);
    s.append("text").attr("class", "ol-t2").attr("x", cx).attr("y", H - 13).attr("text-anchor", "middle").text("copied into the three streams");

    // The tower, bottom to top. Each block: the mixer part, then the feed-forward part beside it.
    const gTower = s.append("g");
    const outlines = [];
    for (const b of B) {
      const z0 = zOf(b);
      const g = gTower.append("g");
      const end = b.ffn === "none" ? XM : FW;
      face(g, iso.box(0, 0, z0, XM, FD, PL), HUE[b.mixer]);
      if (b.ffn !== "none") face(g, iso.box(XM, 0, z0, FW - XM, FD, PL), HUE[b.ffn]);
      outlines.push(
        g
          .append("path")
          .attr("d", iso.path([[0, FD, z0], [end, FD, z0], [end, 0, z0], [end, 0, z0 + PL], [end, FD, z0 + PL], [0, FD, z0 + PL]]))
          .attr("fill", "transparent")
          .attr("stroke", "var(--ol-ink)")
          .attr("stroke-width", 0)
          .attr("stroke-linejoin", "round")
          .style("cursor", "pointer")
      );
    }
    // The cap: final read, normalisation and the output matrix.
    face(s.append("g"), iso.box(0, 0, towerH + 3, FW, FD, 8), "c-muted");
    s.append("text").attr("x", cx).attr("y", 26).attr("text-anchor", "middle").text(`final read, RMSNorm, ${fmt.int(d.cfg.vocab)} logits`);

    // The three streams: a column each, one bar per block.
    const colTop = leftY(B[N - 1]) - 8;
    const colBottom = leftY(B[0]) + 8;
    s.append("text").attr("class", "ol-th").attr("x", COL[0]).attr("y", colTop - 40).text("mixer reads");
    STREAM.forEach((c, i) => {
      const g = s.append("g").attr("class", c);
      g.append("line").attr("class", "m5-stroke").attr("stroke-width", 1).attr("stroke-opacity", 0.5).attr("x1", COL[i]).attr("x2", COL[i]).attr("y1", colBottom).attr("y2", colTop);
      g.append("path").attr("class", "ol-fill").attr("opacity", 0.75).attr("d", `M${COL[i]},${colTop - 7}l-3.5,7h7z`);
      g.selectAll("rect")
        .data(B)
        .join("rect")
        .attr("class", "ol-fill")
        .attr("x", COL[i])
        .attr("y", (b) => leftY(b) - 2.75)
        .attr("height", 5.5)
        .attr("width", (b) => Math.max(0.8, COLW * b.mr[i]))
        .on("pointermove", (evt, b) => tip.show(evt, `<b>Block ${b.i}</b> · ${LABEL[b.mixer]}<br>reads stream ${i} with a gate of ${b.mr[i].toFixed(2)}`))
        .on("pointerleave", tip.hide);
      s.append("text").attr("class", "ol-t2").attr("x", COL[i] + COLW / 2).attr("y", colTop - 18).attr("text-anchor", "middle").text(`s${i}`);
    });

    // Lane scale and header.
    const per = B.map((b) => blockParams(d, b));
    let x, ticks, tickFmt, title;
    if (state.lane === "horizon") {
      x = d3.scaleLog([0.5, 20000], [X0, X1]).clamp(true);
      ticks = [1, 10, 100, 1000, 10000];
      tickFmt = (v) => fmt.int(v);
      title = "resting half-life of the GDP heads, tokens";
    } else {
      const key = state.lane === "stored" ? "ffnStored" : "ffnActive";
      x = d3.scaleLinear([0, d3.max(per, (p) => p.mixer + p[key])], [X0, X1 - 14]).nice(4);
      ticks = x.ticks(4);
      tickFmt = (v) => (v === 0 ? "0" : `${d3.format("~g")(v / 1e9)}B`);
      title = state.lane === "stored" ? "parameters stored in the block" : "parameters one token reads in the block";
    }
    const laneTop = rowY(B[N - 1]) - 10;
    const laneBottom = rowY(B[0]) + 8;
    s.append("text").attr("class", "ol-th").attr("x", X0).attr("y", laneTop - 30).text(title);
    const ax = s.append("g").attr("class", "ol-axis");
    for (const t of ticks) {
      ax.append("line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", laneTop).attr("y2", laneBottom).attr("stroke", "var(--ol-grid)");
      ax.append("text").attr("x", x(t)).attr("y", laneTop - 8).attr("text-anchor", "middle").text(tickFmt(t));
    }

    const rows = s
      .append("g")
      .selectAll("g")
      .data(B)
      .join("g")
      .attr("class", "m5-row")
      .style("cursor", "pointer")
      .attr("transform", (b) => `translate(0,${rowY(b)})`);
    rows.append("rect").attr("class", "m5-band").attr("x", X0 - 34).attr("y", -PITCH / 2).attr("width", X1 - X0 + 40).attr("height", PITCH);
    // The numbered rows are the first of each group: the attention blocks, plus both ends.
    rows
      .filter((b) => b.i === 1 || b.i === N || b.mixer === "mqa")
      .append("text")
      .attr("class", "m5-small m5-num")
      .attr("x", X0 - 12)
      .attr("y", 3.5)
      .attr("text-anchor", "end")
      .attr("fill", "var(--ol-ink2)")
      .text((b) => b.i);
    if (state.lane === "horizon") {
      const gdp = rows.filter((b) => b.mixer === "gdp");
      gdp
        .append("line")
        .attr("class", `m5-stroke ${HUE.gdp}`)
        .attr("stroke-width", 2)
        .attr("stroke-opacity", 0.4)
        .attr("x1", (b) => x(quantile(b.half, 0.25)))
        .attr("x2", (b) => x(quantile(b.half, 0.75)));
      gdp.append("circle").attr("class", `m5-plate ${HUE.gdp}`).attr("cx", (b) => x(quantile(b.half, 0.5))).attr("r", 2.8);
      rows
        .filter((b) => b.mixer === "mqa")
        .append("line")
        .attr("class", `m5-stroke ${HUE.mqa}`)
        .attr("stroke-width", 1.4)
        .attr("stroke-dasharray", "2 3")
        .attr("x1", X0)
        .attr("x2", X1);
    } else {
      const key = state.lane === "stored" ? "ffnStored" : "ffnActive";
      rows
        .append("rect")
        .attr("class", (b) => `m5-plate ${HUE[b.mixer]}`)
        .attr("x", X0)
        .attr("y", -2.75)
        .attr("height", 5.5)
        .attr("width", (b) => x(per[b.i - 1].mixer) - X0);
      rows
        .filter((b) => b.ffn !== "none")
        .append("rect")
        .attr("class", (b) => `m5-plate ${HUE[b.ffn]}`)
        .attr("x", (b) => x(per[b.i - 1].mixer))
        .attr("y", -2.75)
        .attr("height", 5.5)
        .attr("width", (b) => x(per[b.i - 1].mixer + per[b.i - 1][key]) - x(per[b.i - 1].mixer));
    }

    // Hover shows a block, click pins it.
    const mark = (i) => {
      outlines.forEach((o, j) => o.attr("stroke-width", j === i - 1 ? 1.8 : 0));
      outlines[i - 1].raise();
      rows.classed("is-on", (r) => r.i === i);
    };
    function pin(i) {
      state.pick = i;
      mark(i);
      const b = B[i - 1];
      const p = per[i - 1];
      pickTitle.text(`Block ${i}: ${LABEL[b.mixer]}, ${LABEL[b.ffn]}`);
      const line = (name, v, digits = 2) => (v ? `<tr><td>${name}</td>${v.map((u) => `<td>${u.toFixed(digits)}</td>`).join("")}</tr>` : "");
      pickTable.html(
        `<thead><tr><th></th><th>s0</th><th>s1</th><th>s2</th></tr></thead><tbody>${line("mixer reads", b.mr)}${line("mixer writes", b.mw)}${line("retention at that write", b.mk, 3)}${line("routed experts read", b.sr)}${line(b.ffn === "moe" ? "shared expert reads" : "feed-forward reads", b.fr)}${line("feed-forward writes", b.fw)}</tbody>`
      );
      const horizon = b.half
        ? `Its ${d.cfg.gdpHeads} heads rest at a median half-life of ${quantile(b.half, 0.5).toFixed(1)} tokens, from ${b.half[0].toFixed(1)} to ${b.half[b.half.length - 1] > 1e5 ? "more than 100,000" : fmt.int(Math.round(b.half[b.half.length - 1]))}.`
        : `Its ${d.cfg.qHeads} query heads attend to at most ${fmt.int(d.cfg.topk)} cached tokens, chosen by the block's own indexer.`;
      say(
        `<p>${horizon} The block stores ${billions(p.mixer + p.ffnStored)} parameters and one token reads ${billions(p.mixer + p.ffnActive)} of them.</p><p class="ol-src">Gates of block ${i} read from <code>${d.repo.split("/")[1]}</code>: reads are \\(\\sigma(a)\\) between 0 and 1, writes \\(2\\sigma(b)\\) between 0 and 2, retention between 0.9 and 1. Click another plate or row to inspect it.</p>`
      );
    }
    const hover = (evt, b) => {
      mark(b.i);
      const p = per[b.i - 1];
      tip.show(evt, `<b>Block ${b.i}</b> · ${LABEL[b.mixer]}, ${LABEL[b.ffn]}<br>stored ${billions(p.mixer + p.ffnStored)} · read per token ${billions(p.mixer + p.ffnActive)}<div class="ol-tip-sub">click to inspect its gates</div>`);
    };
    const leave = () => {
      mark(state.pick);
      tip.hide();
    };
    outlines.forEach((o, j) => o.on("pointermove", (evt) => hover(evt, B[j])).on("pointerleave", leave).on("click", () => pin(j + 1)));
    rows.on("pointermove", hover).on("pointerleave", leave).on("click", (evt, b) => pin(b.i));

    const count = (f) => B.filter(f).length;
    out({
      blocks: `${N}: ${count((b) => b.mixer === "gdp")} / ${count((b) => b.mixer === "mqa")}`,
      ffn: `${count((b) => b.ffn === "moe")} / ${count((b) => b.ffn === "dense")} / ${count((b) => b.ffn === "none")}`,
      stored: billions(d.trunk),
      active: billions(d.active),
    });
    pin(Math.min(state.pick, N));
  }
  draw();
}
