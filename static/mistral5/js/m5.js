// Shared pieces of the Mistral 5 figures: the measured data, the two models,
// and the hue each component keeps in every figure.
import DATA from "./data.js";
import { segmented } from "../../olala/js/core.js";

export { DATA };

export const MODELS = [
  { value: "flash", label: "Flash 422B" },
  { value: "nano", label: "Nano 95B" },
];
export const NAME = { flash: "Mistral 5 Flash", nano: "Mistral 5 Nano" };

// One hue per component, everywhere.
export const HUE = {
  gdp: "c-mamba", // Gated DeltaProduct mixer
  mqa: "c-attn", // sparse multi-query attention
  moe: "c-moe", // latent mixture of experts
  dense: "c-violet", // dense feed-forward
};
// The three residual streams have their own hues, used only in the stream figure.
export const STREAM = ["c-violet", "c-geo", "c-noise"];

export const LABEL = { gdp: "Gated DeltaProduct", mqa: "sparse MQA", moe: "latent MoE", dense: "dense FFN", none: "no feed-forward" };

export function modelSwitch(parent, value, onChange) {
  return segmented(parent, { label: "model", options: MODELS, value, onChange });
}

// Parameters a block stores, and the ones one token reads.
export function blockParams(d, b) {
  const n = b.n;
  const mixer = (n.gdp || 0) + (n.mqa || 0) + (n.indexer || 0);
  const ffnStored = (n.routed || 0) + (n.shared || 0) + (n.dense || 0) + (n.router || 0) + (n.latent || 0);
  const ffnActive = (n.shared || 0) + (n.dense || 0) + (n.router || 0) + (n.latent || 0) + (n.routed ? d.cfg.expertsPerTok * d.expert : 0);
  return { mixer, ffnStored, ffnActive };
}

export const quantile = (sorted, q) => {
  const p = (sorted.length - 1) * q;
  const i = Math.floor(p);
  return sorted[i] + (sorted[Math.min(i + 1, sorted.length - 1)] - sorted[i]) * (p - i);
};

export const billions = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e11 ? 1 : 2)}B` : `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`);

// Eigenvalues of a real n x n matrix, n <= 3, as [re, im] pairs.
export function eig(C) {
  const n = C.length;
  if (n === 1) return [[C[0][0], 0]];
  if (n === 2) {
    const tr = C[0][0] + C[1][1];
    const det = C[0][0] * C[1][1] - C[0][1] * C[1][0];
    const disc = (tr * tr) / 4 - det;
    if (disc >= 0) return [[tr / 2 + Math.sqrt(disc), 0], [tr / 2 - Math.sqrt(disc), 0]];
    return [[tr / 2, Math.sqrt(-disc)], [tr / 2, -Math.sqrt(-disc)]];
  }
  const [[a, b, c], [d, e, f], [g, h, i]] = C;
  const tr = a + e + i;
  const m2 = a * e - b * d + a * i - c * g + e * i - f * h;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  // x^3 - tr x^2 + m2 x - det = 0, with x = t + tr / 3.
  const p = m2 - (tr * tr) / 3;
  const q = (-2 * tr * tr * tr) / 27 + (tr * m2) / 3 - det;
  const disc = (q * q) / 4 + (p * p * p) / 27;
  const sh = tr / 3;
  if (disc > 1e-18) {
    const s = Math.sqrt(disc);
    const u = Math.cbrt(-q / 2 + s);
    const v = Math.cbrt(-q / 2 - s);
    return [[u + v + sh, 0], [-(u + v) / 2 + sh, (Math.sqrt(3) / 2) * (u - v)], [-(u + v) / 2 + sh, -(Math.sqrt(3) / 2) * (u - v)]];
  }
  if (Math.abs(p) < 1e-14) return [[sh, 0], [sh, 0], [sh, 0]];
  const rr = 2 * Math.sqrt(-p / 3);
  const phi = Math.acos(Math.max(-1, Math.min(1, (3 * q) / (p * rr))));
  return [0, 1, 2].map((k) => [rr * Math.cos((phi - 2 * Math.PI * k) / 3) + sh, 0]);
}
