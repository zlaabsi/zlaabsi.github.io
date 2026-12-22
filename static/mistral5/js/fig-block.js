// Anatomy of one block, with the wiring it actually learned.
// 2.5D: the three residual streams are lanes on the ground, time runs along
// them, and the units of the block stand in two rows in front of the lanes:
// the mixer and the shared expert, then the routed experts behind their router.
// Two quantities are drawn, both read from the checkpoint for the block chosen:
//   - a ribbon from a lane to a unit is a read, from a unit to a lane a write,
//     and its width is the learned gate on that stream;
//   - the height of a unit is the number of parameters one token reads in it.
// The ribbon that leaves the lanes first and goes to the router is the
// shortcut: the routed experts read the streams before the mixer has written.

import { d3, scaffold, svg, group, slider, note, tip, isoProjector } from "../../olala/js/core.js";
import { DATA, NAME, HUE, STREAM, LABEL, modelSwitch, billions } from "./m5.js";

const W = 760;
const H = 492;
const LW = 18; // lane width
const LY = 24; // lane pitch
const SLOT = 18; // width reserved to one stream in a port
// The lanes are the spine. The mixer and the shared expert stand behind them,
// the routed path in front, far enough for its ribbons to stay in view.
const FAR = [-120, -70];
const NEAR = [176, 226];
const PORT = { short: -40, read1: 30, write1: 228, read2: 300, write2: 470 };

export default function mount(root) {
  const { canvas, panel } = scaffold(root, { wide: true });
  const s = svg(canvas, W, H, "One block in relief: three stream lanes, the mixer, the shared expert and the routed experts, joined by ribbons whose width is the learned gate");
  const scene = s.append("g");
  const over = s.append("g"); // title and scale mark, not moved with the scene
  const iso = isoProjector({ ox: 226, oy: 132, s: 0.85 });
  const state = { model: "flash", block: 5 };

  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => {
    state.model = v;
    rebuild();
  });
  const sliderBox = d3.select(g1).append("div").node();
  const band = d3.select(g1).append("div").attr("class", "m5-blockband").attr("aria-hidden", "true");
  const bandKey = d3.select(g1).append("div").attr("class", "ol-legend");
  [["gdp", "GDP"], ["mqa", "attention"], ["moe", "MoE"], ["dense", "dense"]].forEach(([k, name]) => bandKey.append("span").attr("class", HUE[k]).html(`<span class="ol-key" style="background:var(--c)"></span>${name}`));
  const g2 = group(panel);
  const title = d3.select(g2).append("div").attr("class", "ol-group-title");
  const table = d3.select(g2).append("table").attr("class", "m5-table");
  const say = note(g2);
  let ctl;

  const quad = (pts) => iso.path(pts.map(([x, y]) => [x, y, 0]));
  function box(x0, x1, y0, y1, hgt, cls, tint) {
    const b3 = iso.box(x0, y0, 0, x1 - x0, y1 - y0, hgt);
    const g = scene.append("g").attr("class", cls);
    g.append("path").attr("d", b3.left).attr("class", "ol-fill").attr("opacity", tint ? 0.3 : 0.55);
    g.append("path").attr("d", b3.right).attr("class", "ol-fill").attr("opacity", tint ? 0.42 : 0.75);
    g.append("path").attr("d", b3.top).attr("class", "ol-fill").attr("opacity", tint ? 0.55 : 1).attr("stroke", "var(--ol-surface)").attr("stroke-width", 0.6);
    return g;
  }
  // A read (lane to unit) or a write (unit to lane) on stream i, of width set by
  // the gate. `far` says on which side of the lanes the unit stands.
  function ribbon(i, port, far, gate, max, toUnit, what, key) {
    const xc = port + i * SLOT + SLOT / 2;
    const f = Math.min(1, gate / max);
    const closed = f < 0.04; // a gate that lets nothing through: a hairline, no arrowhead
    const w = closed ? 0.8 : 1.5 + 12.5 * f;
    const yLane = far ? i * LY : i * LY + LW;
    const yUnit = far ? FAR[1] : NEAR[0];
    const out = far ? -1 : 1; // direction from the lane to the unit
    const g = scene.append("g").attr("class", `${STREAM[i]} m5-ribbon`).attr("data-g", key);
    g.append("path").attr("d", quad([[xc - w / 2, yLane], [xc + w / 2, yLane], [xc + w / 2, yUnit], [xc - w / 2, yUnit]])).attr("class", "ol-fill").attr("opacity", closed ? 0.3 : 0.45 + 0.5 * f);
    if (!closed) {
      // Arrowhead where it stays visible: at the unit on the far side, near the lane on the near side.
      const yTip = toUnit ? (far ? yUnit : yLane + out * 34) : yLane;
      const back = toUnit ? -out : out;
      const a = 2 + 2.5 * f;
      g.append("path").attr("d", quad([[xc - w / 2 - a, yTip + back * (6 + 5 * f)], [xc + w / 2 + a, yTip + back * (6 + 5 * f)], [xc, yTip]])).attr("class", "ol-fill");
    }
    g.append("path")
      .attr("d", quad([[xc - 8, yLane], [xc + 8, yLane], [xc + 8, yUnit], [xc - 8, yUnit]]))
      .attr("class", "ol-hit")
      .on("pointermove", (ev) => (tip.show(ev, `<b>${what}</b><br>stream ${i}: gate ${gate.toFixed(2)}${max === 2 ? " of 2" : ""}`), link(key, true)))
      .on("pointerleave", () => (tip.hide(), link(key, false)));
  }
  // 8: a row of the table and its three ribbons light together.
  function link(key, on) {
    s.classed("m5-linked", on);
    scene.selectAll(".m5-ribbon").classed("is-hot", function () { return on && this.getAttribute("data-g") === key; });
    table.selectAll("tr[data-g]").classed("is-hot", function () { return on && this.getAttribute("data-g") === key; });
  }
  function caption(x, y, text, cls = "ol-t2") {
    const [px, py] = iso(x, y, 0);
    return scene.append("text").attr("class", `${cls} ol-halo`).attr("x", px).attr("y", py + 4).attr("text-anchor", "middle").text(text);
  }
  // A two-line label. Above its point (dy < 0) the last line sits at dy;
  // below it (dy > 0) the first line does, and the rest follow downwards.
  function unitLabel(x, y, z, lines, dx = 0, dy = -10, anchor = "middle") {
    const [px, py] = iso(x, y, z);
    const y0 = dy < 0 ? py + dy - (lines.length - 1) * 15 : py + dy;
    const t = scene.append("text").attr("class", "ol-halo").attr("text-anchor", anchor).attr("x", px + dx).attr("y", y0);
    lines.forEach((ln, k) => t.append("tspan").attr("x", px + dx).attr("dy", k ? 15 : 0).attr("class", k ? "ol-t2" : "ol-th").text(ln));
  }

  function draw() {
    const d = DATA[state.model];
    const b = d.blocks[Math.round(ctl.value) - 1];
    state.block = b.i;
    const n = b.n;
    const P = {
      mixer: (n.gdp || 0) + (n.mqa || 0) + (n.indexer || 0),
      shared: n.shared || n.dense || 0,
      routed: n.routed ? d.cfg.expertsPerTok * d.expert : 0,
      router: (n.router || 0) + (n.latent || 0) / 2,
      up: (n.latent || 0) / 2,
    };
    const top = d3.max(d.blocks, (q) => Math.max((q.n.gdp || 0) + (q.n.mqa || 0) + (q.n.indexer || 0), q.n.shared || q.n.dense || 0, q.n.routed ? d.cfg.expertsPerTok * d.expert : 0));
    const hgt = (p) => 4 + 24 * (p / top);
    const moe = b.ffn === "moe";
    scene.selectAll("*").remove();
    scene.attr("transform", null);
    over.selectAll("*").remove();

    // Ground: lanes, then every ribbon.
    STREAM.forEach((c, i) => {
      scene.append("path").attr("d", quad([[-64, i * LY], [566, i * LY], [566, i * LY + LW], [-64, i * LY + LW]])).attr("class", `ol-fill ${c}`).attr("opacity", 0.28);
      scene.append("path").attr("d", quad([[566, i * LY - 3], [580, i * LY + LW / 2], [566, i * LY + LW + 3]])).attr("class", `ol-fill ${c}`).attr("opacity", 0.5);
      const [px, py] = iso(-64, i * LY + LW / 2, 0);
      scene.append("text").attr("class", "m5-small").attr("x", px - 8).attr("y", py + 4).attr("text-anchor", "end").text(`stream ${i}`);
    });
    {
      const [px, py] = iso(580, LY + LW / 2, 0);
      scene.append("text").attr("class", "ol-t2").attr("x", px + 10).attr("y", py + 10).text("time");
    }
    const strip = (x0, x1, y0, y1, cls) => scene.append("path").attr("d", quad([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])).attr("class", `ol-fill ${cls}`).attr("opacity", 0.35);
    const ffnCls = moe ? "c-moe" : "c-violet";
    const mid = (r) => (r[0] + r[1]) / 2;

    // Far side first: it is behind everything else.
    for (let i = 0; i < 3; i++) {
      ribbon(i, PORT.read1, true, b.mr[i], 1, true, "Mixer reads", "mr");
      ribbon(i, PORT.write1, true, b.mw[i], 2, false, "Mixer writes", "mw");
      if (b.ffn !== "none") {
        ribbon(i, PORT.read2, true, b.fr[i], 1, true, moe ? "Shared expert reads, after the mixer has written" : "Dense feed-forward reads", "fr");
        ribbon(i, PORT.write2, true, b.fw[i], 2, false, moe ? "The two branches write their sum" : "Dense feed-forward writes", "fw");
      }
    }
    caption(PORT.read1 + 27, -36, "mixer reads");
    caption(PORT.write1 + 27, -36, "mixer writes");
    if (b.ffn !== "none") {
      caption(PORT.read2 + 27, -36, moe ? "shared reads" : "dense reads");
      caption(PORT.write2 + 27, -36, moe ? "sum written" : "dense writes");
      strip(360, 464, mid(FAR) - 7, mid(FAR) + 7, ffnCls);
    }
    box(24, 286, FAR[0], FAR[1], hgt(P.mixer), HUE[b.mixer]);
    if (b.ffn !== "none") {
      box(296, 360, FAR[0], FAR[1], hgt(P.shared), ffnCls, moe);
      box(464, 530, FAR[0], FAR[1], 3, ffnCls, true);
    }
    unitLabel(150, FAR[0], hgt(P.mixer), [b.mixer === "gdp" ? "Gated DeltaProduct mixer" : "sparse MQA mixer", `${billions(P.mixer)} read per token`], 10, -10, "start");
    if (b.ffn !== "none") {
      unitLabel(328, FAR[0], hgt(P.shared), [moe ? "shared expert" : "dense feed-forward", `${billions(P.shared)} read per token`], 22, -12, "start");
      unitLabel(530, mid(FAR), 3, moe ? ["sum of the", "two paths"] : ["output"], 8, 2, "start");
    }

    // Near side: the routed path.
    if (moe) {
      for (let i = 0; i < 3; i++) {
        ribbon(i, PORT.short, false, b.sr[i], 1, true, "Routed experts read, before the mixer writes", "sr");
        ribbon(i, PORT.write2, false, b.fw[i], 2, false, "The two branches write their sum", "fw");
      }
      caption(PORT.short + 27, 124, "shortcut read").attr("fill", "var(--ol-moe)").attr("font-weight", 600);
      strip(20, 40, mid(NEAR) - 7, mid(NEAR) + 7, "c-moe");
      strip(360, 380, mid(NEAR) - 7, mid(NEAR) + 7, "c-moe");
      strip(450, 464, mid(NEAR) - 7, mid(NEAR) + 7, "c-moe");
      box(-46, 20, NEAR[0], NEAR[1], hgt(P.router), "c-moe", true);
      box(40, 360, NEAR[0], NEAR[1], hgt(P.routed), "c-moe");
      box(380, 450, NEAR[0], NEAR[1], hgt(P.up), "c-moe", true);
      box(464, 530, NEAR[0], NEAR[1], 3, "c-moe", true);
      // Right-aligned on its point: the base of the box rises to the left, so the text stays under it.
      unitLabel(200, NEAR[1], 0, [`${d.cfg.expertsPerTok} of ${d.cfg.experts} routed experts`, `${billions(P.routed)} read per token`], 0, 24, "end");
      unitLabel(-46, NEAR[1], 0, ["router", "and down-projection"], -12, 46, "start");
      unitLabel(415, NEAR[1], 0, ["RMSNorm", "and up-projection"], -4, 28, "end");
    } else {
      unitLabel(200, mid(NEAR), 0, [b.ffn === "none" ? "no feed-forward part in this block" : "no routed experts in this block"], 0, 0);
    }
    over.append("text").attr("class", "ol-th").attr("x", 14).attr("y", 24).text(`${NAME[state.model]}, block ${b.i}: ${LABEL[b.mixer]}, ${LABEL[b.ffn]}`);
    // Centre what was drawn in the room under the title.
    const bb = scene.node().getBBox();
    const k = Math.min(1, (W - 24) / bb.width, (H - 70) / bb.height); // never wider than the drawing
    scene.attr("transform", `translate(${(W - bb.width * k) / 2 - bb.x * k},${36 + (H - 62 - bb.height * k) / 2 - bb.y * k}) scale(${k})`);
    // Scale of the heights: what 100M parameters read per token stand for.
    const unit = iso(0, 0, 0)[1] - iso(0, 0, 24 * (1e8 / top))[1];
    const mark = over.append("g").attr("transform", `translate(20,${H - 16})`);
    mark.append("path").attr("d", `M-3,0H3M0,0V${-unit}M-3,${-unit}H3`).attr("fill", "none").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1.2);
    mark.append("text").attr("class", "m5-small").attr("x", 9).attr("y", -unit / 2 + 3.5).text("height of 100M read per token");

    // The same gates as numbers.
    const row = (name, v, key) => (v ? `<tr data-g="${key}"><td>${name}</td>${v.map((u) => `<td>${u.toFixed(2)}</td>`).join("")}</tr>` : "");
    title.text("gates of this block");
    table.html(`<thead><tr><th></th><th>s0</th><th>s1</th><th>s2</th></tr></thead><tbody>${row("routed experts read", b.sr, "sr")}${row("mixer reads", b.mr, "mr")}${row("mixer writes", b.mw, "mw")}${row(moe ? "shared expert reads" : "feed-forward reads", b.fr, "fr")}${row(moe ? "sum written" : "feed-forward writes", b.fw, "fw")}</tbody>`);
    table.selectAll("tr[data-g]").on("pointerenter", function () { link(this.getAttribute("data-g"), true); }).on("pointerleave", function () { link(this.getAttribute("data-g"), false); });
    band.selectAll("span").classed("is-on", (q) => q.i === b.i);
    const arg = (v) => v.indexOf(Math.max(...v));
    let text;
    if (moe) {
      const a = arg(b.sr);
      const m = arg(b.mr);
      text = `The routed experts take their input mostly from stream ${a} (gate ${b.sr[a].toFixed(2)}), ${a === m ? "the stream the mixer also reads most" : `while the mixer reads stream ${m} most (${b.mr[m].toFixed(2)})`}. Whatever the mixer writes, they do not see it: their ribbon leaves the lanes first. One token reads ${billions(P.routed)} in the ten experts, against ${billions(P.mixer)} in the mixer and ${billions(P.shared)} in the shared expert.`;
    } else if (b.ffn === "dense") {
      text = `A block at one end of the model: no router and no shortcut, a dense feed-forward layer of ${billions(P.shared)} that reads after the mixer has written, the conventional order.`;
    } else {
      text = `This block has a mixer and nothing else. In both models it is always the block just before an attention block.`;
    }
    say(`<p>${text}</p><p class="ol-src">Ribbon width is the learned gate (reads go up to 1, writes up to 2); unit height is the parameters one token reads there, on the scale marked at the bottom left, common to all blocks of ${NAME[state.model]}. A gate under 0.04 of its range is drawn as a hairline. Point at a ribbon or at a row of the table to see which is which.</p>`);
  }

  function rebuild() {
    const N = DATA[state.model].blocks.length;
    sliderBox.innerHTML = "";
    ctl = slider(sliderBox, { label: "block", min: 1, max: N, step: 1, value: Math.min(state.block, N), format: (v) => String(Math.round(v)), onInput: draw });
    // One cell per block under the slider: its mixer above, its feed-forward part below.
    band.selectAll("*").remove();
    band.selectAll("span").data(DATA[state.model].blocks).join("span").html((q) => `<i class="${HUE[q.mixer]}"></i><i class="${q.ffn === "none" ? "" : HUE[q.ffn]}"></i>`);
    draw();
  }
  rebuild();
}
