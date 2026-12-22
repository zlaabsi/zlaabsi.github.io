// What one token's transition does to the space spanned by its three keys.
// 3D: three keys span three dimensions, and the question is whether the
// transition turns that space or only squeezes it. That is a statement about
// a solid, and it is seen by turning it: the unit sphere becomes an ellipsoid,
// and a point sent through the same transition again and again either slides
// straight towards the centre or spirals into it.
//
//   M = (I - b k3 k3^T)(I - b k2 k2^T)(I - b k1 k1^T),   x <- M x
//
// Keys are random unit vectors of R^3. Repeating one token's transition is a
// thought experiment: in the model every token brings new keys.

import { h, scaffold, group, segmented, slider, button, readout, note, rng, css } from "../../olala/js/core.js";
import { eig } from "./m5.js";

const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
const STEPS = 28;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
const apply = (M, x) => M.map((row) => dot(row, x));
const mul = (A, B) => A.map((row) => [0, 1, 2].map((c) => row[0] * B[0][c] + row[1] * B[1][c] + row[2] * B[2][c]));
const factor = (k, b) => [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) - b * k[i] * k[j]));

function token(seed, n, beta, overlap) {
  const r = rng(seed);
  const u = unit([r.normal(), r.normal(), r.normal()]);
  const keys = [0, 1, 2].map(() => {
    const g = unit([r.normal(), r.normal(), r.normal()]);
    return unit(g.map((x, i) => overlap * u[i] + Math.sqrt(1 - overlap * overlap) * x));
  });
  let M = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let j = 0; j < n; j++) M = mul(factor(keys[j], beta), M);
  const ev = eig(M);
  const complex = ev.find((e) => e[1] > 1e-9);
  const real = Math.max(0, ...ev.filter((e) => Math.abs(e[1]) <= 1e-9).map((e) => Math.abs(e[0])));
  const mod = complex ? Math.hypot(complex[0], complex[1]) : 0;
  const angle = complex ? Math.atan2(complex[1], complex[0]) : 0;
  // How visible the turn is: angle times size of the turning part, more if nothing real outlasts it.
  return { keys: keys.slice(0, n), M, ev, angle, mod, score: Math.min(angle, 1.2) * mod * (mod >= real ? 3 : 1) };
}

export default async function mount(root) {
  const { canvas, panel } = scaffold(root);
  const box = h("div", { class: "ol-three" });
  const labelLayer = h("div", {});
  const hint = h("div", { class: "ol-hint" }, "drag to rotate");
  box.append(labelLayer, hint);
  canvas.append(box);
  canvas.style.overflow = "hidden";
  const state = { seed: 1, n: 3 };

  const g1 = group(panel);
  segmented(g1, { label: "updates per token", options: [1, 2, 3].map((v) => ({ value: v, label: String(v) })), value: 3, onChange: (v) => ((state.n = +v), draw()) });
  const bS = slider(g1, { label: "update strength β", min: 0.05, max: 2, step: 0.01, value: 0.95, marks: [{ value: 1, label: "limit in Mistral 5", align: "left" }], onInput: draw });
  const oS = slider(g1, { label: "shared direction in the keys", min: 0, max: 0.95, step: 0.01, value: 0.6, onInput: draw });
  button(g1, "Another token", () => ((state.seed += 1), draw()));
  // Among the next 400 random tokens, the one whose turn is easiest to see.
  const strongest = () => {
    let best = 0;
    let at = 0;
    for (let k = 1; k <= 400; k++) {
      const sc = token(state.seed + k, state.n, bS.value, oS.value).score;
      if (sc > best) ((best = sc), (at = k));
    }
    if (at) state.seed += at;
  };
  button(g1, "Find a token that turns", () => (strongest(), (state.aim = true), draw()));
  const g2 = group(panel);
  const out = readout(g2, [
    { key: "ev", label: "eigenvalues of the transition" },
    { key: "turn", label: "turn per application" },
    { key: "neg", label: "sign flips" },
  ]);
  const say = note(g2);

  let T = null;
  let gl = null;
  try {
    T = await import(THREE_URL);
    gl = new T.WebGLRenderer({ antialias: true, alpha: true });
  } catch (err) {
    T = null;
  }
  if (!T) {
    box.innerHTML = `<div class="ol-error">This view needs WebGL, which this browser did not provide. The readout beside it still follows the controls.</div>`;
  }
  let scene, camera, dyn;
  let labels3d = [];
  const cam = { az: 0.7, el: 0.38, dist: 4.4 };
  if (T) {
    gl.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    box.prepend(gl.domElement);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(32, 4 / 3, 0.1, 50);
    scene.add(new T.AmbientLight(0xffffff, 1.5));
    const sun = new T.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2.5, 4, 3);
    scene.add(sun);
    dyn = new T.Group();
    scene.add(dyn);
    new ResizeObserver(render).observe(box);
    let drag = null;
    box.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY, az: cam.az, el: cam.el };
      box.setPointerCapture(e.pointerId);
      hint.hidden = true;
    });
    box.addEventListener("pointermove", (e) => {
      if (!drag) return;
      cam.az = drag.az - (e.clientX - drag.x) * 0.008;
      cam.el = Math.max(-1.2, Math.min(1.35, drag.el + (e.clientY - drag.y) * 0.008));
      render();
    });
    const end = () => (drag = null);
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
  }

  function render() {
    if (!T) return;
    const w = box.clientWidth;
    const hgt = box.clientHeight;
    if (!w || !hgt) return;
    gl.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.position.set(cam.dist * Math.cos(cam.el) * Math.sin(cam.az), cam.dist * Math.sin(cam.el), cam.dist * Math.cos(cam.el) * Math.cos(cam.az));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    gl.render(scene, camera);
    for (const l of labels3d) {
      const p = l.pos.clone().project(camera);
      l.el.style.left = `${((p.x + 1) / 2) * w + l.dx}px`;
      l.el.style.top = `${((1 - p.y) / 2) * hgt + l.dy}px`;
    }
  }
  const colour = (name) => new T.Color(css(root, name));
  const mat = (name, opts = {}) => new T.MeshPhongMaterial({ color: colour(name), shininess: 20, ...opts });
  const V3 = (v) => new T.Vector3(v[0], v[2], v[1]); // z up on screen
  function tag(pos, html, dx = 0, dy = 0) {
    const el = h("div", { class: "ol-label3d", html });
    labelLayer.append(el);
    labels3d.push({ pos, el, dx, dy });
  }
  function arrow3(to, name) {
    const len = to.length();
    const g = new T.Group();
    const cyl = new T.Mesh(new T.CylinderGeometry(0.016, 0.016, len - 0.1, 12), mat(name));
    cyl.position.y = (len - 0.1) / 2;
    const cone = new T.Mesh(new T.ConeGeometry(0.05, 0.1, 16), mat(name));
    cone.position.y = len - 0.05;
    g.add(cyl, cone);
    g.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), to.clone().normalize());
    dyn.add(g);
  }

  function draw() {
    const tk = token(state.seed, state.n, bS.value, oS.value);
    const turns = tk.angle > 1e-9;
    const flips = tk.ev.filter((e) => Math.abs(e[1]) <= 1e-9 && e[0] < -1e-9).length;
    const fmtEv = (e) => (Math.abs(e[1]) <= 1e-9 ? e[0].toFixed(2) : `${e[0].toFixed(2)} ${e[1] > 0 ? "+" : "−"} ${Math.abs(e[1]).toFixed(2)}i`);
    out({
      ev: tk.ev.map(fmtEv).join(", "),
      turn: turns ? `${((tk.angle * 180) / Math.PI).toFixed(1)}°` : "none",
      neg: flips ? `${flips} direction${flips > 1 ? "s" : ""}` : "none",
    });
    const why = turns
      ? `This transition has a complex pair of eigenvalues: every application turns the plane they span by ${((tk.angle * 180) / Math.PI).toFixed(0)}° while shrinking it, and the orange path spirals in.`
      : flips
        ? `An eigenvalue is negative: the path jumps from one side of the centre to the other at every application. A flip is not a turn.`
        : state.n < 3 && bS.value < 1
          ? `With ${state.n === 1 ? "one update" : "two updates"} and \\(\\beta < 1\\) all eigenvalues are real and positive, whatever the keys. The path slides towards the centre without turning, and the button finds nothing.`
          : `For this token all eigenvalues are real and positive: the path slides towards the centre without turning. The button looks through 400 random tokens for one that turns.`;
    say(`<p>${why}</p><p class="ol-src">Keys are random unit vectors in three dimensions, the smallest space that holds three of them. The grey sphere is the unit sphere, the shaded solid its image after one application. The line follows one point for ${STEPS} applications of the same transition; the small dots on the sphere are the same point rescaled to unit length at each step, so that its direction stays visible after it has shrunk.</p>`);
    if (!T) return;

    dyn.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    dyn.clear();
    labelLayer.innerHTML = "";
    labels3d = [];

    dyn.add(new T.Mesh(new T.SphereGeometry(1, 28, 18), new T.MeshBasicMaterial({ color: colour("--ol-muted"), wireframe: true, transparent: true, opacity: 0.16 })));
    const geo = new T.SphereGeometry(1, 48, 32);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const v = apply(tk.M, [pos.getX(i), pos.getZ(i), pos.getY(i)]);
      pos.setXYZ(i, v[0], v[2], v[1]);
    }
    geo.computeVertexNormals();
    dyn.add(new T.Mesh(geo, mat("--ol-mamba", { transparent: true, opacity: 0.3, side: T.DoubleSide, depthWrite: false })));
    tk.keys.forEach((k, j) => {
      arrow3(V3(k).multiplyScalar(1.18), "--ol-violet");
      tag(V3(k).multiplyScalar(1.3), `k<sub>${j + 1}</sub>`);
    });

    const hue = turns ? "--ol-attn" : flips ? "--ol-noise" : "--ol-mamba";
    let x = unit([0.55, -0.6, 0.58]);
    const pts = [V3(x)];
    for (let t = 0; t < STEPS; t++) {
      x = apply(tk.M, x);
      pts.push(V3(x));
    }
    dyn.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), new T.LineBasicMaterial({ color: colour(hue) })));
    pts.forEach((p, i) => {
      if (p.length() < 0.02) return;
      const m = new T.Mesh(new T.SphereGeometry(i ? 0.026 : 0.045, 14, 10), mat(hue));
      m.position.copy(p);
      dyn.add(m);
    });
    // The same iterates, rescaled to the sphere: the direction of the point at each step.
    pts.forEach((p, i) => {
      if (!i || p.length() < 1e-9) return;
      const m = new T.Mesh(new T.SphereGeometry(0.016, 10, 8), mat(hue, { transparent: true, opacity: 0.75 }));
      m.position.copy(p.clone().normalize());
      dyn.add(m);
    });
    tag(pts[0].clone().multiplyScalar(1.12), "start");
    // On a new token, look at the plane the point turns in from above it, a little off axis.
    if (state.aim) {
      state.aim = false;
      const a = pts[5].clone().normalize();
      const b = pts[7].clone().normalize();
      const nrm = a.clone().cross(b);
      if (turns && nrm.length() > 1e-4) {
        nrm.normalize();
        if (nrm.y < 0) nrm.negate();
        cam.el = Math.max(0.25, Math.min(1.2, Math.asin(nrm.y) - 0.28));
        cam.az = Math.atan2(nrm.x, nrm.z) + 0.3;
      }
    }
    render();
  }
  strongest();
  state.aim = true;
  draw();
}
