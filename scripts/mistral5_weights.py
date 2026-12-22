#!/usr/bin/env python3
"""Measurements for the Mistral 5 article, read from the published checkpoints.

Nothing large is downloaded. The script reads the safetensors headers of
mistralai/NemoChonk-{Nano-95B-A7B,Flash-422B-A24B}-Preview with HTTP range
requests (every tensor's name, dtype and shape), then fetches only the small
tensors the figures need: the wide-residual gates, the Gated DeltaProduct decay
parameters and convolution filters, and the router biases. About 30 MB in all.

    python3 scripts/mistral5_weights.py [--cache DIR]

Writes static/mistral5/js/data.js.
"""
import argparse, collections, json, math, os, re, struct
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from huggingface_hub import get_session, hf_hub_download, hf_hub_url
from huggingface_hub.utils import build_hf_headers

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPOS = {
    "nano": "mistralai/NemoChonk-Nano-95B-A7B-Preview",
    "flash": "mistralai/NemoChonk-Flash-422B-A24B-Preview",
}
DTYPES = {"F32": np.float32, "BF16": np.uint16, "U8": np.uint8}
CACHE = None
_session, _auth = get_session(), build_hf_headers()


def fetch(repo, fname, start, end):
    headers = dict(_auth, Range=f"bytes={start}-{end}")
    r = _session.get(hf_hub_url(repo, fname), headers=headers, timeout=120, follow_redirects=True)
    r.raise_for_status()
    return r.content


def load_json(model, fname):
    path = os.path.join(CACHE, model, fname)
    if not os.path.exists(path):
        hf_hub_download(REPOS[model], fname, local_dir=os.path.join(CACHE, model))
    return json.load(open(path))


def header(model, fname):
    path = os.path.join(CACHE, model, fname + ".header.json")
    if os.path.exists(path):
        return json.load(open(path))
    n = struct.unpack("<Q", fetch(REPOS[model], fname, 0, 7))[0]
    h = json.loads(fetch(REPOS[model], fname, 8, 8 + n - 1))
    h["__data_start__"] = 8 + n
    json.dump(h, open(path, "w"))
    return h


class Checkpoint:
    def __init__(self, model):
        self.model = model
        self.params = load_json(model, "params.json")
        self.where = load_json(model, "consolidated.safetensors.index.json")["weight_map"]
        self.headers = {f: header(model, f) for f in sorted(set(self.where.values()))}

    def meta(self):
        for h in self.headers.values():
            for name, m in h.items():
                if not name.startswith("__"):
                    yield name, m

    def tensor(self, name):
        fname = self.where[name]
        h = self.headers[fname]
        m = h[name]
        path = os.path.join(CACHE, self.model, "t", name + ".bin")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if os.path.exists(path):
            raw = open(path, "rb").read()
        else:
            s, e = m["data_offsets"]
            raw = fetch(REPOS[self.model], fname, h["__data_start__"] + s, h["__data_start__"] + e - 1)
            open(path, "wb").write(raw)
        a = np.frombuffer(raw, dtype=DTYPES[m["dtype"]])
        if m["dtype"] == "BF16":  # bfloat16 is the top half of a float32
            a = (a.astype(np.uint32) << 16).view(np.float32)
        return a.reshape(m["shape"]).astype(np.float64)


def blocks_of(pattern):
    """M = Gated DeltaProduct, * = sparse MQA, E = latent MoE, - = dense FFN."""
    out, i = [], 0
    while i < len(pattern):
        b = {"mixer": {"M": "gdp", "*": "mqa"}[pattern[i]], "s": i, "ffn": "none"}
        if i + 1 < len(pattern) and pattern[i + 1] in "E-":
            b["ffn"] = "moe" if pattern[i + 1] == "E" else "dense"
            # MoE tensors are stored under the mixer's sublayer index, dense FFNs under their own.
            b["fs"] = i if b["ffn"] == "moe" else i + 1
            i += 1
        i += 1
        out.append(b)
    return out


def component(name):
    if "qscale" in name or name.endswith("weight_scale"):
        return None  # quantisation scales, not parameters
    if name.startswith(("vision_", "patch_merger", "pre_mm")):
        return "vision"
    if name.startswith("mtp_"):
        return "mtp"
    if name == "tok_embeddings.weight":
        return "embedding"
    if name == "output.weight":
        return "unembedding"
    for key, comp in ((".experts.", "routed"), (".shared_experts.", "shared"), (".ffn.ffn.", "dense"),
                      (".gate.", "router"), ("routed_expert_down", "latent"), ("routed_expert_up", "latent"),
                      (".attention.indexer.", "indexer"), (".attention.", "mixer")):
        if key in name:
            return comp
    return "gates"


sigmoid = lambda x: 1 / (1 + np.exp(-x))
softplus = lambda x: np.log1p(np.exp(x))
r4 = lambda a: [round(float(v), 4) for v in np.asarray(a).ravel()]


def measure(model):
    ck = Checkpoint(model)
    P = ck.params
    blocks = blocks_of(P["hybrid_layer_pattern"])
    by_sub = {b["s"]: b for b in blocks}
    by_sub.update({b["fs"]: b for b in blocks if "fs" in b})

    # Parameter budget, from tensor shapes alone.
    total = collections.Counter()
    for b in blocks:
        b["n"] = collections.Counter()
    for name, m in ck.meta():
        comp = component(name)
        if comp is None:
            continue
        n = int(np.prod(m["shape"])) if m["shape"] else 1
        if m["dtype"] == "U8":
            n *= 2  # MXFP4 packs two 4-bit weights per byte
        mm = re.match(r"layers\.(\d+)\.", name)
        if mm and comp == "mixer":
            comp = by_sub[int(mm.group(1))]["mixer"]
        total[comp] += n
        if mm:
            by_sub[int(mm.group(1))]["n"][comp] += n
    n_moe = sum(b["ffn"] == "moe" for b in blocks)
    expert = total["routed"] / n_moe / P["moe"]["num_experts"]
    trunk = sum(v for k, v in total.items() if k not in ("vision", "mtp"))
    active = trunk - total["routed"] + n_moe * P["moe"]["num_experts_per_tok"] * expert

    # Small tensors.
    names = ["wide_residual_readout.read_logit"]
    for b in blocks:
        s = b["s"]
        names += [f"layers.{s}.attention_connection.{k}" for k in ("reader.read_logit", "writer.write_logit", "writer.discount.retention_logit")]
        if "fs" in b:
            names += [f"layers.{b['fs']}.ffn_connection.{k}" for k in ("reader.read_logit", "writer.write_logit", "writer.discount.retention_logit")]
        if b["ffn"] == "moe":
            names += [f"layers.{s}.shortcut_moe_reader.read_logit", f"layers.{s}.router_biases"]
        if b["mixer"] == "gdp":
            names += [f"layers.{s}.attention.{k}" for k in ("decay.A_log", "decay.dt_bias", "q_conv1d.weight", "k_conv1d.weight", "v_conv1d.weight")]
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(ck.tensor, names))

    forget = P["residual"]["wide_residual"]["retention"]["max_forget"]
    read = lambda n: r4(sigmoid(ck.tensor(n)))
    write = lambda n: r4(2 * sigmoid(ck.tensor(n)))
    keep = lambda n: r4(1 - forget * sigmoid(-ck.tensor(n)))
    G = P["gdp"]
    H, nh, kd, vd = G["n_qk_heads"], G["num_householder"], G["qk_head_dim"], G["v_head_dim"]
    taps = lambda w: r4(np.abs(w).sum(0) / np.abs(w).sum())  # share of absolute weight per tap, oldest first

    out = []
    for i, b in enumerate(blocks):
        s = b["s"]
        rec = {"i": i + 1, "mixer": b["mixer"], "ffn": b["ffn"], "n": {k: int(v) for k, v in b["n"].items()}}
        c = f"layers.{s}.attention_connection."
        rec["mr"], rec["mw"], rec["mk"] = read(c + "reader.read_logit"), write(c + "writer.write_logit"), keep(c + "writer.discount.retention_logit")
        if "fs" in b:
            c = f"layers.{b['fs']}.ffn_connection."
            rec["fr"], rec["fw"], rec["fk"] = read(c + "reader.read_logit"), write(c + "writer.write_logit"), keep(c + "writer.discount.retention_logit")
        if b["ffn"] == "moe":
            rec["sr"] = read(f"layers.{s}.shortcut_moe_reader.read_logit")
            rb = ck.tensor(f"layers.{s}.router_biases")
            rec["rb"] = r4([rb.min(), np.quantile(rb, 0.25), np.median(rb), np.quantile(rb, 0.75), rb.max(), rb.std()])
        if b["mixer"] == "gdp":
            a = f"layers.{s}.attention."
            # Per-token log decay is -exp(A_log) * softplus(w_decay.x + dt_bias).
            # With the input term at zero this is the head's resting rate.
            rate = np.exp(ck.tensor(a + "decay.A_log")) * softplus(ck.tensor(a + "decay.dt_bias"))
            rec["half"] = [round(float(v), 2) for v in np.sort(math.log(2) / rate)]
            rec["cq"] = taps(ck.tensor(a + "q_conv1d.weight"))
            rec["ck"] = [taps(w) for w in ck.tensor(a + "k_conv1d.weight").reshape(H, nh, kd, -1).transpose(1, 0, 2, 3).reshape(nh, -1, G["conv_kernel_size"])]
            rec["cv"] = [taps(w) for w in ck.tensor(a + "v_conv1d.weight").reshape(H, nh, vd, -1).transpose(1, 0, 2, 3).reshape(nh, -1, G["conv_kernel_size"])]
        out.append(rec)

    M, D = P["moe"], P["dsa"]
    return {
        "repo": REPOS[model],
        "pattern": P["hybrid_layer_pattern"],
        "cfg": {
            "dim": P["dim"], "ffn": P["hidden_dim"], "vocab": P["vocab_size"], "ctx": P["max_position_embeddings"],
            "streams": P["residual"]["wide_residual"]["num_residuals"], "forget": forget,
            "qHeads": P["n_heads"], "kvHeads": P["n_kv_heads"], "headDim": P["head_dim"],
            "topk": D["topk"], "ixHeads": D["n_heads"], "ixDim": D["head_dim"],
            "gdpHeads": H, "gdpKey": kd, "gdpVal": vd, "householder": nh, "conv": G["conv_kernel_size"],
            "experts": M["num_experts"], "expertsPerTok": M["num_experts_per_tok"], "latent": M["expert_latent_dim"],
            "expertFfn": M["expert_hidden_dim"], "routedScale": M["routed_scale"], "biasSpace": M["router_bias_space"],
            "clamp": P["squared_relu_tanh_clamp_scale"],
        },
        "budget": {k: int(v) for k, v in total.items()},
        "trunk": int(trunk), "active": int(round(active)), "expert": int(round(expert)),
        "finalRead": read("wide_residual_readout.read_logit"),
        "blocks": out,
    }


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default=os.path.expanduser("~/.cache/mistral5-weights"))
    CACHE = ap.parse_args().cache
    data = {m: measure(m) for m in REPOS}
    for m, d in data.items():
        print(f"{m}: {len(d['blocks'])} blocks, trunk {d['trunk'] / 1e9:.2f}B, active {d['active'] / 1e9:.2f}B, one expert {d['expert'] / 1e6:.2f}M")
    dest = os.path.join(ROOT, "static", "mistral5", "js", "data.js")
    with open(dest, "w") as f:
        f.write("// Generated by scripts/mistral5_weights.py from the published checkpoints. Do not edit.\n")
        f.write("export default " + json.dumps(data, separators=(",", ":")) + ";\n")
    print("wrote", dest, os.path.getsize(dest), "bytes")
