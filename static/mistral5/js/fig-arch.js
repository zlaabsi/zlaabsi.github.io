// The whole model, and the inside of each of its parts.
// 2D: this is a wiring diagram, and a wiring diagram is read flat.
// Left to right:
//   - a map of the blocks, one cell pair per block in the order of
//     `hybrid_layer_pattern`, aligned on the repeated block: the blocks that use
//     the part selected are lit;
//   - the decoder from input to output. The three residual streams are a bus
//     that every sublayer reads and writes; a block has one of two mixers and
//     one of three feed-forward parts;
//   - a frame with the wiring of the part selected, and its numbers beside it.
// The drawing carries no controls. The model and the part to open are chosen
// in the panel, as in the other figures; clicking a part of the drawing does the same,
// pointing at a part previews it on the map, and pointing at a block of the map
// outlines the two parts that block uses. On a narrow screen the frame is its
// own drawing under the model, so
// nothing is left off to the side.
// Redrawn from figures 1 and 2 of Sebastian Raschka's "Mistral 5 Architecture
// Notes"; every number comes from params.json and the checkpoint headers of the
// model chosen.

import { d3, scaffold, svg, arrow, group, note, tip, fmt, segmented } from "../../olala/js/core.js";
import { DATA, NAME, HUE, STREAM, LABEL, modelSwitch, billions } from "./m5.js";
import { node, wire, up, gdp, mqa, moe } from "./wiring.js";

const W = 760;
const H = 604;
const BY0 = 172; // the repeated block, top
const BY1 = 506; // and bottom
const BUS = [58, 65, 72]; // the three streams
const BX1 = 286; // right edge of the block
const BR = 98; // bracket of a group of parts
const PX0 = 108; // parts of a block
const PX1 = 278;
const CX = 165; // axis of the nodes outside the block
const FRAME = { x0: 312, x1: 748, y0: 54, y1: 590 };
const FX = (FRAME.x0 + FRAME.x1) / 2;
// Narrow screens: the frame in a drawing of its own, a little tighter.
const NARROW = { x0: 319, x1: 741, w: 426 };
const ORDER = ["gdp", "mqa", "moe", "dense", "none", "streams", "io"];
const CHIP = { gdp: "GDP", mqa: "MQA", moe: "MoE", dense: "dense", none: "no FFN", streams: "streams", io: "in / out" };
// A link to a section of the article: on the page itself when the section is there, to the article otherwise (the explorable).
const sec = (id, label) => `<a href="${document.getElementById(id) ? "" : "/posts/mistral-5-architecture/"}#${id}">${label}</a>`;

const TITLE = {
  gdp: "Inside a Gated DeltaProduct layer",
  mqa: "Inside a sparse multi-query attention layer",
  moe: "Inside a shortcut latent MoE layer",
  dense: "Inside a dense feed-forward layer",
  none: "A block with no feed-forward part",
  streams: "Reading and writing the three streams",
  io: "Into the model and out of it",
};
const NOTE = {
  gdp: `The recurrent mixer. A projection gives the query, three keys, three values and a gate; a short causal convolution mixes each with its neighbours; the delta rule writes the three pairs into the head's memory and reads it once; the read is gated, normalised and projected back. ${sec("3-the-recurrent-mixer-gated-deltaproduct", "Section 3")} takes it apart.`,
  mqa: `The attention mixer. All query heads share one key and one value per cached token, and an indexer picks the positions a query may read. ${sec("4-the-attention-mixer-sparse-and-multi-query", "Section 4")} has the mechanism and what it costs in memory.`,
  moe: `The feed-forward part of most blocks. The routed path is fed from the block input, before the mixer; the shared expert follows the mixer. Their outputs are summed and written to the streams. ${sec("5-the-feed-forward-path-experts-that-start-early", "Section 5")} follows the path.`,
  dense: "An ordinary feed-forward layer at four times the width, used only in the first two and the last two blocks.",
  none: "These blocks have a mixer and nothing after it. Each one is the block just before an attention block, as the map on the left shows.",
  streams: `Every sublayer reads a gated sum of the three streams and writes its output back into all three, each with its own gate, after each stream has been multiplied by a retention a little under 1. The gates are learned scalars, the same for every token. ${sec("2-three-residual-streams", "Section 2")} measures them.`,
  io: "The embedding is copied into the three streams. At the other end one more gated read, a normalisation and a linear layer give the logits. The two vocabulary matrices are not tied, and there is no positional encoding anywhere.",
};

export default function mount(root) {
  const { canvas, panel } = scaffold(root, { wide: true });
  const s = svg(canvas, W, H, "The Mistral 5 decoder from input to output with a map of its blocks, and the wiring of the selected part in a frame");
  // Narrow screens only: the frame in a drawing of its own, under the model.
  const s2 = svg(canvas, NARROW.w, FRAME.y1 - 8, "The wiring of the selected part of the model");
  const gModel = s.append("g");
  const gDetail = s.append("g");
  const state = { model: "flash", pick: "gdp", hover: null };
  let stacked = false; // the frame under the model, on a narrow screen
  let gMap = null;
  let fade = true;

  // The controls are in the panel, as in every other figure of the post.
  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), (fade = true), draw()));
  const parts = segmented(g1, { label: "part", options: ORDER.map((id) => ({ value: id, label: CHIP[id] })), value: state.pick, onChange: (v) => pick(v) });
  // Left and right arrows walk the parts from the chooser.
  parts.el.addEventListener("keydown", (evt) => {
    if (evt.key !== "ArrowRight" && evt.key !== "ArrowLeft") return;
    evt.preventDefault();
    const n = ORDER.length;
    const id = ORDER[(ORDER.indexOf(state.pick) + (evt.key === "ArrowRight" ? 1 : -1) + n) % n];
    pick(id);
    parts.el.querySelector(`[data-value="${id}"]`)?.focus();
  });
  const g2 = group(panel);
  const title = d3.select(g2).append("div").attr("class", "ol-group-title").attr("aria-live", "polite");
  const say = note(g2);

  // A line of text whose numbers stand out: plain strings and {n: "40"} runs.
  function spec(g, x, y, parts, anchor = "start") {
    const t = g.append("text").attr("x", x).attr("y", y).attr("text-anchor", anchor);
    for (const p of parts) {
      if (typeof p === "string") t.append("tspan").text(p);
      else t.append("tspan").attr("class", "m5-num m5-accent").text(p.n);
    }
    return t;
  }
  const N_ = (v) => ({ n: typeof v === "number" ? fmt.int(v) : String(v) });

  function pick(id, fromModel = false) {
    if (id === state.pick) return;
    state.pick = id;
    state.hover = null;
    fade = true;
    parts.set(id, false);
    draw();
    // Under the model, the frame may be below the fold: bring it in.
    if (stacked && fromModel) {
      const r = s2.node().getBoundingClientRect();
      if (r.top > window.innerHeight - 220 || r.top < 0) {
        const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: window.scrollY + r.top - 96, behavior: calm ? "auto" : "smooth" });
      }
    }
  }
  function preview(id) {
    if (state.hover === id) return;
    state.hover = id;
    drawMap(DATA[state.model]);
  }
  // A part of the drawing that opens its wiring when clicked. No glyph is added to it.
  function pickable(g, id) {
    return g
      .attr("class", `m5-pickable${state.pick === id ? " is-on" : ""}`)
      .attr("data-pick", id)
      .on("click", () => pick(id, true))
      .on("pointerenter", (evt) => evt.pointerType === "mouse" && preview(id))
      .on("pointerleave", () => preview(null));
  }
  let lead = false; // one dotted lead per drawing
  function leadFrom(id, x, y) {
    if (state.pick !== id || lead || stacked) return;
    lead = true;
    gModel.append("line").attr("class", "ol-ref").attr("x1", x + 3).attr("x2", FRAME.x0).attr("y1", y).attr("y2", Math.max(FRAME.y0 + 20, Math.min(FRAME.y1 - 20, y)));
  }

  function model(d) {
    const c = d.cfg;
    const B = d.blocks;
    const N = B.length;
    const count = (f) => B.filter(f).length;
    gModel.selectAll("*").remove();
    lead = false;

    // Header.
    gModel.append("text").attr("class", "ol-th").attr("x", 14).attr("y", 20).text(NAME[state.model]);
    spec(gModel, 14, 38, [N_(billions(d.trunk)), " stored, ", N_(billions(d.active)), " read per token"]).attr("class", "ol-t2");

    // Outside the block, top.
    spec(gModel, CX, 64, ["vocabulary of ", N_(c.vocab)], "middle");
    up(gModel, CX, 80, 70);
    pickable(node(gModel, CX, 96, 232, 32, "linear output layer", "ol-box", {}, true), "io");
    leadFrom("io", CX + 116, 96);
    up(gModel, CX, 126, 113);
    pickable(node(gModel, CX, 142, 232, 32, "final read, RMSNorm", "ol-box", {}, true), "io");

    // The repeated block and, through it, the three streams.
    gModel.append("rect").attr("class", "m5-blockframe").attr("x", 44).attr("y", BY0).attr("width", BX1 - 44).attr("height", BY1 - BY0).attr("rx", 14);
    const bus = gModel.append("g").attr("class", "m5-pickable").on("click", () => pick("streams", true));
    BUS.forEach((x, i) => {
      bus.append("line").attr("class", `m5-stroke ${STREAM[i]}`).attr("stroke-width", 2.4).attr("x1", x).attr("x2", x).attr("y1", 522).attr("y2", 165);
      bus.append("path").attr("class", `ol-fill ${STREAM[i]}`).attr("d", `M${x},158l-3.2,8h6.4z`); // the streams run upward
    });
    bus.append("rect").attr("class", "ol-hit").attr("x", 52).attr("y", 158).attr("width", 26).attr("height", 364);
    wire(gModel, [[BUS[2], 196], [PX0, 196]], "var(--ol-muted)", 1);
    pickable(node(gModel, (PX0 + PX1) / 2, 196, PX1 - PX0, 28, "3 residual streams", "ol-box", {}, true), "streams");
    leadFrom("streams", PX1, 196);

    // One part of a block: its name, and how many blocks use it.
    const part = (id, y, label, cls, n) => {
      const g = gModel.append("g");
      g.append("rect").attr("class", cls).attr("x", PX0).attr("y", y - 14).attr("width", PX1 - PX0).attr("height", 28).attr("rx", 6);
      g.append("text").attr("x", PX0 + 10).attr("y", y + 4.5).text(label);
      g.append("text").attr("class", "m5-small m5-num").attr("x", PX1 - 9).attr("y", y + 4).attr("text-anchor", "end").attr("fill", "var(--ol-ink2)").text(n);
      pickable(g, id);
      leadFrom(id, PX1, y);
    };
    // Each group reads the streams and writes back to them.
    // A bracket takes the whole group: whichever part a block has, it reads
    // the streams (lower arrow) and writes back to them (upper arrow).
    const io = (y0, y1) => {
      gModel.append("path").attr("d", `M${BR + 5},${y0}H${BR}V${y1}H${BR + 5}`).attr("fill", "none").attr("stroke", "var(--ol-ink2)").attr("stroke-width", 1.2);
      const h = (y1 - y0) / 4;
      arrow(gModel, BUS[2] + 2, y1 - h, BR - 2, y1 - h, "", { head: 6, width: 1.4 });
      arrow(gModel, BR - 1, y0 + h, BUS[2] + 4, y0 + h, "", { head: 6, width: 1.4 });
    };
    gModel.append("text").attr("class", "ol-t2").attr("x", PX0).attr("y", 232).text("feed-forward, one of");
    part("moe", 254, "latent MoE", "ol-soft c-moe", count((b) => b.ffn === "moe"));
    part("dense", 286, "dense FFN", "ol-soft c-violet", count((b) => b.ffn === "dense"));
    part("none", 318, "no feed-forward", "m5-none", count((b) => b.ffn === "none"));
    io(240, 332);
    gModel.append("text").attr("class", "ol-t2").attr("x", PX0).attr("y", 370).text("mixer, one of");
    part("gdp", 392, "Gated DeltaProduct", "ol-soft c-mamba", count((b) => b.mixer === "gdp"));
    part("mqa", 424, "sparse MQA", "ol-soft c-attn", count((b) => b.mixer === "mqa"));
    io(378, 438);
    gModel.append("text").attr("class", "ol-t2").attr("x", PX0).attr("y", 458).text("→ reads the three streams");
    gModel.append("text").attr("class", "ol-t2").attr("x", PX0).attr("y", 473).text("← writes to all three");
    gModel.append("text").attr("class", "m5-accent").attr("x", PX0).attr("y", 492).text(`${N} ×`);
    gModel.append("text").attr("class", "ol-t2").attr("x", PX1).attr("y", 492).attr("text-anchor", "end").text("one block");

    // Outside the block, bottom.
    pickable(node(gModel, CX, 538, 232, 32, `token embeddings (${fmt.int(c.dim)})`, "ol-box", {}, true), "io");
    up(gModel, CX, 578, 555);
    gModel.append("text").attr("class", "ol-t2").attr("x", CX).attr("y", 594).attr("text-anchor", "middle").text("tokenized text");

    gMap = gModel.append("g");
    drawMap(d);
    const N1 = B.length;
    gModel.append("text").attr("class", "m5-small m5-num").attr("x", 25).attr("y", BY0 - 7).attr("text-anchor", "middle").attr("fill", "var(--ol-ink2)").text(N1);
    gModel.append("text").attr("class", "m5-small m5-num").attr("x", 25).attr("y", BY1 + 14).attr("text-anchor", "middle").attr("fill", "var(--ol-ink2)").text(1);
    gModel.append("text").attr("class", "m5-small").attr("x", 25).attr("y", BY1 + 28).attr("text-anchor", "middle").attr("fill", "var(--ol-ink2)").text("block");
  }

  // The map of the blocks, block 1 at the bottom, aligned on the repeated block.
  // It lights the blocks that use the part pointed at, or else the part selected.
  function drawMap(d) {
    const B = d.blocks;
    const pitch = (BY1 - BY0) / B.length;
    const p = state.hover || state.pick;
    const on = (b) => {
      if (p === "gdp" || p === "mqa") return { mixer: b.mixer === p, ffn: false };
      if (p === "moe" || p === "dense") return { mixer: false, ffn: b.ffn === p };
      if (p === "none") return { mixer: false, ffn: b.ffn === "none" };
      return { mixer: true, ffn: true };
    };
    gMap.selectAll("*").remove();
    const hint = (b, yes) => gModel.selectAll(`[data-pick="${b.mixer}"], [data-pick="${b.ffn}"]`).classed("is-hint", yes);
    for (const b of B) {
      const y = BY1 - b.i * pitch;
      const lit = on(b);
      gMap.append("rect").attr("class", `m5-plate ${HUE[b.mixer]}`).attr("x", 14).attr("y", y + 0.5).attr("width", 10).attr("height", pitch - 1).attr("opacity", lit.mixer ? 1 : 0.22);
      if (b.ffn === "none") {
        if (p === "none") gMap.append("rect").attr("x", 26.5).attr("y", y + 1).attr("width", 9).attr("height", pitch - 2).attr("fill", "none").attr("stroke", "var(--ol-ink)").attr("stroke-width", 1.2);
      } else gMap.append("rect").attr("class", `m5-plate ${HUE[b.ffn]}`).attr("x", 26).attr("y", y + 0.5).attr("width", 10).attr("height", pitch - 1).attr("opacity", lit.ffn ? 1 : 0.22);
      gMap
        .append("rect")
        .attr("class", "ol-hit m5-maprow")
        .attr("x", 12)
        .attr("y", y)
        .attr("width", 26)
        .attr("height", pitch)
        .on("pointermove", (evt) => tip.show(evt, `<b>Block ${b.i}</b><br>${LABEL[b.mixer]}, ${LABEL[b.ffn]}<div class="ol-tip-sub">click to open its mixer</div>`))
        .on("pointerenter", (evt) => evt.pointerType === "mouse" && hint(b, true))
        .on("pointerleave", () => (tip.hide(), hint(b, false)))
        .on("click", () => (tip.hide(), pick(b.mixer, true)));
    }
  }

  // ---- what is drawn in the frame
  function dGdp(g, d) {
    const c = d.cfg;
    gdp(g, 308, 150, { updates: c.householder, normAfterGate: true });
    const x = 604;
    [[N_(c.gdpHeads), " heads"], ["keys of ", N_(c.gdpKey)], ["values of ", N_(c.gdpVal)], [N_(c.householder), " updates per token"], ["conv over ", N_(c.conv), " tokens"], ["memory ", N_(`${c.gdpVal} × ${c.gdpKey}`)]].forEach((p, i) => spec(g, x, 206 + i * 26, p));
    g.append("text").attr("class", "ol-t2").attr("x", x).attr("y", 178).text("per layer");
  }
  function dMqa(g, d) {
    const c = d.cfg;
    // The wiring at one and a half times its size, with each head named beside it.
    const K = 1.5;
    const y0 = 116;
    mqa(g, FX - 125 * K, y0, { heads: c.qHeads, k: K });
    const xl = FX + 17 * K + 12;
    spec(g, xl, y0 + 20 * K + 4, [N_(c.kvHeads), " value head of ", N_(c.headDim)]);
    spec(g, xl, y0 + 80 * K + 4, [N_(c.kvHeads), " key head of ", N_(c.headDim)]);
    spec(g, FX, y0 + 310, [N_(c.qHeads), " query heads of ", N_(c.headDim), ", all reading that one key and value"], "middle");
    spec(g, FX, 464, ["an indexer of ", N_(c.ixHeads), " heads of ", N_(c.ixDim), " picks the positions"], "middle");
    spec(g, FX, 490, ["a query reads up to ", N_(c.topk), " of them"], "middle");
    spec(g, FX, 516, ["no positional encoding"], "middle");
  }
  function dMoe(g, d) {
    const c = d.cfg;
    moe(g, FX - 200, 118, { shortcut: true, k: c.expertsPerTok, n: c.experts, dim: fmt.int(c.dim), latent: fmt.int(c.latent) });
    spec(g, FX, 500, [N_(c.experts), " routed experts of hidden width ", N_(c.expertFfn), ", ", N_(c.expertsPerTok), " read per token"], "middle");
    spec(g, FX, 526, ["a shared expert at full width, always on"], "middle");
    spec(g, FX, 552, [`sigmoid router, bias on the ${c.biasSpace} · clamped squared ReLU, c = `, N_(c.clamp)], "middle");
  }
  function dDense(g, d) {
    const c = d.cfg;
    up(g, FX, 450, 408);
    node(g, FX, 390, 240, 34, `linear ${fmt.int(c.dim)} → ${fmt.int(c.ffn)}`);
    up(g, FX, 372, 318);
    node(g, FX, 298, 240, 38, `clamped squared ReLU, c = ${c.clamp}`, "ol-soft c-violet");
    up(g, FX, 278, 224);
    node(g, FX, 206, 240, 34, `linear ${fmt.int(c.ffn)} → ${fmt.int(c.dim)}`);
    up(g, FX, 188, 146);
    g.append("text").attr("class", "ol-t2").attr("x", FX).attr("y", 468).attr("text-anchor", "middle").text("read of the streams, after the mixer has written");
    g.append("text").attr("class", "ol-t2").attr("x", FX).attr("y", 136).attr("text-anchor", "middle").text("written to the streams");
    spec(g, FX, 526, ["in blocks ", N_(d.blocks.filter((b) => b.ffn === "dense").map((b) => b.i).join(", "))], "middle");
  }
  function dNone(g, d) {
    up(g, FX, 430, 388);
    node(g, FX, 364, 230, 46, ["mixer", "Gated DeltaProduct"], "ol-soft c-mamba");
    up(g, FX, 340, 268);
    g.append("rect").attr("class", "m5-none").attr("x", FX - 115).attr("y", 214).attr("width", 230).attr("height", 46).attr("rx", 6);
    g.append("text").attr("class", "ol-t2").attr("x", FX).attr("y", 242).attr("text-anchor", "middle").text("nothing here");
    up(g, FX, 214, 172);
    g.append("text").attr("class", "ol-t2").attr("x", FX).attr("y", 448).attr("text-anchor", "middle").text("read of the streams");
    g.append("text").attr("class", "ol-t2").attr("x", FX).attr("y", 162).attr("text-anchor", "middle").text("on to the next block, an attention block");
    spec(g, FX, 526, ["in blocks ", N_(d.blocks.filter((b) => b.ffn === "none").map((b) => b.i).join(", "))], "middle");
  }
  function dStreams(g, d) {
    const c = d.cfg;
    const ys = [150, 172, 194];
    const x0 = 356;
    const x1 = 726;
    const hue = ["violet", "geo", "noise"];
    ys.forEach((y, i) => {
      g.append("line").attr("class", `m5-stroke ${STREAM[i]}`).attr("stroke-width", 4).attr("stroke-linecap", "round").attr("x1", x0).attr("x2", x1 - 10).attr("y1", y).attr("y2", y);
      g.append("path").attr("class", `ol-fill ${STREAM[i]}`).attr("d", `M${x1},${y}l-12,-6v12z`);
      g.append("text").attr("class", "ol-t2").attr("x", x0 - 8).attr("y", y + 4).attr("text-anchor", "end").text(`s${i}`);
    });
    const rx = 432;
    ys.forEach((y, i) => {
      wire(g, [[rx - 14 + i * 14, y], [rx - 14 + i * 14, 281]], `var(--ol-${hue[i]})`, 2);
      g.append("circle").attr("cx", rx - 14 + i * 14).attr("cy", y).attr("r", 3.2).attr("class", `ol-fill ${STREAM[i]}`);
    });
    node(g, rx, 298, 150, 34, "weighted sum");
    arrow(g, rx, 315, rx, 345, "", { head: 7 });
    node(g, rx, 363, 150, 34, "RMSNorm", "ol-soft c-noise");
    arrow(g, rx, 380, rx, 410, "", { head: 7 });
    node(g, rx, 428, 150, 34, "the sublayer", "ol-soft c-mamba");
    g.append("text").attr("class", "ol-t2").attr("x", rx + 28).attr("y", 238).text("read gates σ(a)");
    const wx = 628;
    wire(g, [[rx + 75, 428], [wx, 428], [wx, ys[0]]]);
    ys.forEach((y) => g.append("circle").attr("cx", wx).attr("cy", y).attr("r", 3.2).attr("fill", "var(--ol-ink2)"));
    arrow(g, wx, ys[2] + 34, wx, ys[2] + 6, "", { head: 7 });
    ["write gates 2σ(b)", "after each stream", "is multiplied by ρ"].forEach((ln, i) => g.append("text").attr("class", "ol-t2").attr("x", wx + 12).attr("y", 300 + i * 18).text(ln));
    g.append("text").attr("class", "ol-t2").attr("x", (x0 + x1) / 2).attr("y", 118).attr("text-anchor", "middle").text("the three streams, from one sublayer to the next →");
    spec(g, FX, 500, [N_(c.streams), " streams of width ", N_(c.dim), ", gates fixed after training"], "middle");
    spec(g, FX, 526, ["read gates in (0, ", N_(1), "), write gates in (0, ", N_(2), ")"], "middle");
    spec(g, FX, 552, ["retention ρ between ", N_(1 - c.forget), " and ", N_(1)], "middle");
  }
  function dIo(g, d) {
    const c = d.cfg;
    const xa = FX - 110;
    const xb = FX + 110;
    g.append("text").attr("x", xa).attr("y", 110).attr("text-anchor", "middle").attr("font-weight", 600).text("in");
    g.append("text").attr("x", xb).attr("y", 110).attr("text-anchor", "middle").attr("font-weight", 600).text("out");
    g.append("text").attr("class", "ol-t2").attr("x", xa).attr("y", 470).attr("text-anchor", "middle").text("token id");
    up(g, xa, 452, 418);
    node(g, xa, 396, 190, 44, ["embedding table", `${fmt.int(c.vocab)} × ${fmt.int(c.dim)}`]);
    up(g, xa, 374, 320);
    node(g, xa, 298, 190, 44, ["copied three times", "one copy per stream"]);
    up(g, xa, 276, 232);
    g.append("text").attr("class", "ol-t2").attr("x", xa).attr("y", 222).attr("text-anchor", "middle").text("first block");
    g.append("text").attr("class", "ol-t2").attr("x", xb).attr("y", 470).attr("text-anchor", "middle").text("last block");
    up(g, xb, 452, 418);
    node(g, xb, 396, 190, 44, ["final read", "of the three streams"]);
    up(g, xb, 374, 318);
    node(g, xb, 300, 190, 34, "RMSNorm", "ol-soft c-noise");
    up(g, xb, 283, 249);
    node(g, xb, 226, 190, 44, ["linear", `${fmt.int(c.dim)} × ${fmt.int(c.vocab)}`]);
    up(g, xb, 204, 160);
    g.append("text").attr("class", "ol-t2").attr("x", xb).attr("y", 150).attr("text-anchor", "middle").text("logits");
    spec(g, FX, 526, ["context of ", N_(c.ctx), " positions, no positional encoding"], "middle");
    spec(g, FX, 552, ["the two vocabulary matrices are separate"], "middle");
  }
  const DETAIL = { gdp: dGdp, mqa: dMqa, moe: dMoe, dense: dDense, none: dNone, streams: dStreams, io: dIo };

  // Side by side when there is room for it. Otherwise the model alone in the
  // first drawing, then the frame in a drawing of its own.
  function layout() {
    stacked = canvas.clientWidth - 28 < 600;
    if (stacked) {
      s.attr("viewBox", `6 0 288 ${H}`).attr("width", 288).attr("height", H).style("min-width", "0");
      s2.style("display", null).style("min-width", "0").attr("viewBox", `${NARROW.x0 - 2} 16 ${NARROW.w} ${FRAME.y1 - 8}`);
      s2.node().append(gDetail.node());
    } else {
      s.attr("viewBox", `0 0 ${W} ${H}`).attr("width", W).attr("height", H).style("min-width", null);
      s2.style("display", "none");
      s.node().append(gDetail.node());
    }
  }

  function draw() {
    const d = DATA[state.model];
    layout();
    model(d);
    const F = stacked ? NARROW : FRAME;
    gDetail.selectAll("*").remove();
    gDetail.append("rect").attr("class", "m5-frame-dash").attr("x", F.x0).attr("y", FRAME.y0).attr("width", F.x1 - F.x0).attr("height", FRAME.y1 - FRAME.y0).attr("rx", 16);
    const head = gDetail.append("text").attr("class", "ol-th").attr("x", F.x0 + 8).attr("y", 38).text(TITLE[state.pick]);
    if (stacked) head.attr("font-size", 19).attr("x", F.x0 + 2); // that drawing is shown at about 0.75 of its size
    const body = gDetail.append("g").attr("class", fade ? "m5-fade" : null);
    fade = false;
    DETAIL[state.pick](body, d);
    title.text(`${TITLE[state.pick]} · ${NAME[state.model].replace("Mistral 5 ", "")}`);
    say(`<p>${NOTE[state.pick]}</p><p class="ol-src">Redrawn from figures 1 and 2 of Sebastian Raschka's notes. Numbers from <code>params.json</code> and the checkpoint headers of ${NAME[state.model]}; the vision encoder and the multi-token-prediction head are not drawn.</p>`);
  }
  draw();
  // Redraw when the width crosses from one layout to the other.
  new ResizeObserver(() => canvas.clientWidth - 28 < 600 !== stacked && draw()).observe(canvas);
}
