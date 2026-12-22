// The router of a latent mixture of experts, and what its bias is for.
// 2.5D: the 512 experts of a block are a floor plan. In the first view the ten
// that one token selects rise out of it, their height the routing weight. In
// the second view every tile rises by how often it is used over a thousand
// tokens: an unbalanced router shows as a few towers over an empty floor, and
// learning the bias flattens it. Height is the quantity in both views.
//
//   selected = top-10 of (z_i + b_i)           bias on the logit (Flash)
//           or top-10 of (sigmoid(z_i) + b_i)   bias on the score (Nano)
//   weight_i = 3.16 * sigmoid(z_i) / sum of sigmoid(z_j) over the selected
//
// The logits are a toy: each expert has a fixed popularity plus noise per
// token. The bias is learned here with the simplest rule that balances load,
//   b_i <- b_i + eta * (fair share - share_i) / fair share,
// in the space the model's configuration names. The configuration calls it a
// load-balancing bias; the rule Mistral trained it with is not published.
// The measured spread of the real biases is printed next to the toy's.

import { d3, scaffold, svg, group, segmented, button, checkbox, readout, note, isoProjector, rng, sigmoid, tip, fmt } from "../../olala/js/core.js";
import { DATA, NAME, modelSwitch } from "./m5.js";

const NX = 32;
const NY = 16;
const C = 9; // tile pitch
const FX = NX * C;
const FY = NY * C;
const T = 1000; // tokens in the load view
const STEPS = 40;

// Popularity of each expert, noise per token, and the two quantities the
// selection can be made on. Built once per bias space.
function world(n, seed) {
  const r = rng(seed);
  const z = new Float32Array(T * n);
  const sc = new Float32Array(T * n);
  const mu = Float32Array.from({ length: n }, () => 0.9 * r.normal());
  for (let t = 0; t < T; t++)
    for (let i = 0; i < n; i++) {
      const v = mu[i] + 1.2 * r.normal() - 2.2;
      z[t * n + i] = v;
      sc[t * n + i] = sigmoid(v);
    }
  return { z, sc };
}

// The k experts with the largest key for token t.
function select(w, t, n, k, bias, onLogit) {
  const base = onLogit ? w.z : w.sc;
  const top = new Int32Array(k);
  const key = new Float32Array(k);
  let low = 0;
  for (let i = 0; i < n; i++) {
    const v = base[t * n + i] + (bias ? bias[i] : 0);
    if (i < k) {
      top[i] = i;
      key[i] = v;
      if (i === k - 1) for (let j = 1; j < k; j++) if (key[j] < key[low]) low = j;
    } else if (v > key[low]) {
      top[low] = i;
      key[low] = v;
      low = 0;
      for (let j = 1; j < k; j++) if (key[j] < key[low]) low = j;
    }
  }
  return top;
}

function shares(w, n, k, bias, onLogit) {
  const u = new Float32Array(n);
  for (let t = 0; t < T; t++) for (const i of select(w, t, n, k, bias, onLogit)) u[i] += 1;
  for (let i = 0; i < n; i++) u[i] /= T * k;
  return u;
}

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 760;
  const H = 548;
  const s = svg(canvas, W, H, "Floor plan of the 512 routed experts of one block: the ten selected for a token, or the load of every expert over a thousand tokens");
  const scene = s.append("g");
  const iso = isoProjector({ ox: 300, oy: 196 });
  const state = { model: "flash", view: "token", token: 0, run: 0 };
  const sim = {}; // per model: world, learned bias, history of the learning

  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), start()));
  segmented(g1, {
    label: "view",
    options: [
      { value: "token", label: "one token" },
      { value: "load", label: "load over 1,000" },
    ],
    value: state.view,
    onChange: (v) => ((state.view = v), draw()),
  });
  const useBias = checkbox(g1, { label: "apply the load-balancing bias", value: true, onChange: draw });
  button(g1, "Route another token", () => {
    state.token = (state.token + 1) % T;
    state.view = "token";
    viewSeg();
    draw();
  });
  button(g1, "Watch the bias being learned", () => learn(true));
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "a", label: "" },
    { key: "b", label: "" },
    { key: "c", label: "" },
    { key: "sd", label: "spread of the bias: this toy / the checkpoint" },
  ]);
  const labelOf = Object.fromEntries([...g2.querySelectorAll("dt")].map((dt, i) => [["a", "b", "c", "sd"][i], dt]));
  const say = note(g2);

  const cfgOf = () => DATA[state.model].cfg;
  const measured = () => d3.mean(DATA[state.model].blocks.filter((b) => b.rb), (b) => b.rb[5]);

  function faces(g, b3, cls, op = [0.55, 0.75, 1]) {
    const gg = g.append("g").attr("class", cls);
    gg.append("path").attr("d", b3.left).attr("class", "ol-fill").attr("opacity", op[0]);
    gg.append("path").attr("d", b3.right).attr("class", "ol-fill").attr("opacity", op[1]);
    gg.append("path").attr("d", b3.top).attr("class", "ol-fill").attr("opacity", op[2]);
    return gg;
  }
  function label(pt, dx, dy, lines, anchor = "start") {
    const [px, py] = iso(...pt);
    const t = scene.append("text").attr("text-anchor", anchor).attr("x", px + dx).attr("y", py + dy);
    lines.forEach((ln, i) => t.append("tspan").attr("x", px + dx).attr("dy", i ? 16 : 0).attr("class", i ? "ol-t2" : "ol-th").text(ln));
    scene.append("line").attr("stroke", "var(--ol-muted)").attr("stroke-width", 0.8).attr("x1", px).attr("y1", py).attr("x2", px + dx + (anchor === "end" ? 6 : -6)).attr("y2", py + dy - 4);
  }

  // Learn the bias from zero. Animated, it redraws the load at every step.
  async function learn(animated) {
    const run = ++state.run;
    const cfg = cfgOf();
    const m = sim[state.model];
    const onLogit = cfg.biasSpace === "logit";
    const eta = onLogit ? 0.25 : 0.02;
    const fair = 1 / cfg.experts;
    m.bias = new Float32Array(cfg.experts);
    m.step = 0;
    state.anim = animated;
    if (animated) {
      state.view = "load";
      viewSeg();
    }
    for (let it = 0; it < STEPS; it++) {
      const u = shares(m.w, cfg.experts, cfg.expertsPerTok, m.bias, onLogit);
      for (let i = 0; i < cfg.experts; i++) m.bias[i] += (eta * (fair - u[i])) / fair;
      m.step = it + 1;
      if (animated) {
        draw();
        await new Promise((r) => requestAnimationFrame(r));
        if (run !== state.run) return; // a newer run took over
      }
    }
    state.anim = false;
    m.free = shares(m.w, cfg.experts, cfg.expertsPerTok, null, onLogit);
    draw();
  }
  const viewSeg = () => {
    for (const b of g1.querySelectorAll(".ol-seg")[1].querySelectorAll("button")) {
      const on = b.dataset.value === state.view;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-checked", on);
    }
  };

  function start() {
    const cfg = cfgOf();
    if (!sim[state.model]) sim[state.model] = { w: world(cfg.experts, state.model === "flash" ? 5 : 6) };
    if (!sim[state.model].bias) learn(false);
    else draw();
  }

  function draw() {
    const d = DATA[state.model];
    const cfg = d.cfg;
    const n = cfg.experts;
    const k = cfg.expertsPerTok;
    const m = sim[state.model];
    if (!m || !m.bias) return;
    const onLogit = cfg.biasSpace === "logit";
    const biasOn = useBias.value || state.anim;
    const bias = biasOn ? m.bias : null;
    const fair = 1 / n;
    scene.selectAll("*").remove();

    const lat = (FY * cfg.latent) / cfg.dim;
    faces(scene, iso.box(-70, 0, 0, 10, FY, 4), "c-muted");
    faces(scene, iso.box(-38, 0, 0, 10, lat, 4), "c-moe");
    const tiles = d3.range(n).map((i) => ({ i, gx: i % NX, gy: Math.floor(i / NX) })).sort((a, b) => a.gx + a.gy - (b.gx + b.gy));
    const flat = (g, b3) => g.append("path").attr("d", b3.top).attr("fill", "var(--ol-grid)").attr("stroke", "var(--ol-rule)").attr("stroke-width", 0.5);

    let topTile = null;
    if (state.view === "token") {
      const t = state.token;
      const order = [...select(m.w, t, n, k, bias, onLogit)];
      const plain = [...select(m.w, t, n, k, null, onLogit)];
      const chosen = new Set(order);
      const tot = d3.sum(order, (i) => m.w.sc[t * n + i]);
      const weight = (i) => (cfg.routedScale * m.w.sc[t * n + i]) / tot;
      const height = (i) => 12 + 150 * Math.min(1, weight(i) / cfg.routedScale / 0.35);
      for (const tl of tiles) {
        const on = chosen.has(tl.i);
        const b3 = iso.box(tl.gx * C, tl.gy * C, 0, C - 2, C - 2, on ? height(tl.i) : 1.2);
        const g = scene.append("g");
        if (on) faces(g, b3, plain.includes(tl.i) ? "c-moe" : "c-geo", [0.6, 0.8, 1]);
        else flat(g, b3);
        g.append("path")
          .attr("d", b3.top)
          .attr("class", "ol-hit")
          .on("pointermove", (ev) =>
            tip.show(ev, `<b>Expert ${tl.i + 1} of ${n}</b><br>logit ${m.w.z[t * n + tl.i].toFixed(2)} · bias ${m.bias[tl.i] >= 0 ? "+" : ""}${m.bias[tl.i].toFixed(2)}<br>${on ? `selected, weight ${weight(tl.i).toFixed(3)}${plain.includes(tl.i) ? "" : ", brought in by the bias"}` : "not selected for this token"}`)
          )
          .on("pointerleave", tip.hide);
      }
      const best = order.reduce((a, b) => (weight(a) > weight(b) ? a : b));
      topTile = { i: best, z: height(best), text: weight(best).toFixed(2) };
      const moved = order.filter((i) => !plain.includes(i)).length;
      labelOf.a.textContent = "of the ten, brought in by the bias";
      labelOf.b.textContent = "largest weight";
      labelOf.c.textContent = "sum of the ten weights";
      out({ a: biasOn ? `${moved} of ${k}` : "bias off", b: weight(best).toFixed(3), c: d3.sum(order, weight).toFixed(2) });
      say(
        `<p>The bias decides who stands up; gold tiles are the experts it brought in for this token. The weights come only from the sigmoid scores of the ten selected, rescaled to sum to ${cfg.routedScale}, which is \\(\\sqrt{10}\\) to two decimals.</p><p>${
          onLogit
            ? "Added to the logit, a bias shifts an expert by the same amount wherever its logit sits."
            : "Added to the score, a bias \\(b\\) is worth \\(b / \\sigma'(z)\\) in logit units: at least four times \\(b\\), and more for experts far from the middle of the sigmoid."
        }</p><p class="ol-src">Toy logits, real routing rule of ${NAME[state.model]}. The other view shows why a bias is needed at all.</p>`
      );
    } else {
      const u = bias ? shares(m.w, n, k, bias, onLogit) : m.free || shares(m.w, n, k, null, onLogit);
      const height = (i) => 1.2 + 18 * Math.min(6, u[i] / fair); // capped so that the tallest stay clear of the labels
      for (const tl of tiles) {
        const b3 = iso.box(tl.gx * C, tl.gy * C, 0, C - 2, C - 2, height(tl.i));
        const g = scene.append("g");
        if (u[tl.i] === 0) flat(g, b3);
        else faces(g, b3, u[tl.i] > 2 * fair ? "c-attn" : "c-moe", [0.6, 0.8, 1]);
        g.append("path")
          .attr("d", b3.top)
          .attr("class", "ol-hit")
          .on("pointermove", (ev) => tip.show(ev, `<b>Expert ${tl.i + 1} of ${n}</b><br>${u[tl.i] === 0 ? "never selected" : `${(u[tl.i] / fair).toFixed(2)} times its fair share`}<br>bias ${m.bias[tl.i] >= 0 ? "+" : ""}${m.bias[tl.i].toFixed(2)}`))
          .on("pointerleave", tip.hide);
      }
      const hot = u.indexOf(Math.max(...u));
      topTile = { i: hot, z: height(hot), text: `${(u[hot] / fair).toFixed(1)}×` };
      const idle = u.filter((v) => v === 0).length;
      labelOf.a.textContent = "busiest expert, against a fair share";
      labelOf.b.textContent = "experts never selected";
      labelOf.c.textContent = "learning steps done";
      out({ a: `${(u[hot] / fair).toFixed(1)}×`, b: `${idle} of ${n}`, c: biasOn ? `${m.step} of ${STEPS}` : "bias off" });
      say(
        `<p>Height is how often an expert is selected over ${fmt.int(T)} tokens, in units of a fair share, ${k} in ${n}. Orange tiles take more than twice theirs. ${
          biasOn
            ? "With the bias learned, the floor is level: every expert is used, and none much more than another."
            : "Without the bias a few popular experts take most of the traffic and many are never trained."
        }</p><p class="ol-src">Each toy expert has a fixed popularity plus noise per token. The bias is learned by nudging each expert towards its fair share, ${STEPS} steps from zero; the rule behind the checkpoint's biases is not published.</p>`
      );
    }

    // On the right: the shared expert, then the way back to full width.
    faces(scene, iso.box(FX + 20, 0, 0, 24, FY / 2, 30), "c-moe", [0.3, 0.42, 0.55]);
    faces(scene, iso.box(FX + 64, 0, 0, 10, lat, 4), "c-moe");
    faces(scene, iso.box(FX + 96, 0, 0, 10, FY, 4), "c-muted");
    label([-65, FY * 0.5, 4], -6, 58, ["shortcut read", `${fmt.int(cfg.dim)} numbers`], "end");
    label([-33, 0, 4], -74, -62, ["down-projection", `${fmt.int(cfg.dim)} → ${fmt.int(cfg.latent)}`], "end");
    label([FX * 0.3, FY, 0], -30, 70, [`${n} routed experts`, `each ${fmt.int(cfg.latent)} → ${fmt.int(cfg.expertFfn)} → ${fmt.int(cfg.latent)}`], "end");
    label([FX + 32, 0, 30], 30, -70, ["shared expert", `full width, ${fmt.int(cfg.dim)},`, "reads after the mixer"], "start");
    label([FX + 69, lat, 4], 44, 22, ["up-projection", `${fmt.int(cfg.latent)} → ${fmt.int(cfg.dim)}`], "start");
    label([FX + 101, FY, 4], 14, 34, ["sum of both branches,", "written to the streams"], "start");
    const [bx, by] = iso((topTile.i % NX) * C + 3.5, Math.floor(topTile.i / NX) * C + 3.5, topTile.z);
    scene.append("text").attr("class", "ol-halo m5-num").attr("x", bx).attr("y", by - 8).attr("text-anchor", "middle").attr("font-weight", 600).text(topTile.text);
    scene
      .append("text")
      .attr("class", "ol-t2")
      .attr("x", 14)
      .attr("y", 24)
      .text(state.view === "token" ? `top ${k} of ${n} by ${onLogit ? "logit + bias" : "score + bias"}, height = weight` : `share of ${fmt.int(T)} tokens each expert receives, height = load`);
    out({ sd: `${d3.deviation(m.bias).toFixed(2)} / ${measured().toFixed(2)}` });
  }
  start();
}
