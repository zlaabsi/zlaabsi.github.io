// A latent mixture of experts with and without the shortcut.
// 2D: the comparison is between two wirings, and the only thing that moves is
// where the routed path takes its input. Redrawn from figure 5 of Sebastian
// Raschka's "Mistral 5 Architecture Notes"; the Nemotron 3 Super numbers are
// the ones printed in that figure, the Mistral 5 numbers come from params.json.

import { d3, scaffold, svg, group, note, fmt } from "../../olala/js/core.js";
import { DATA, NAME, modelSwitch } from "./m5.js";
import { moe } from "./wiring.js";

export default function mount(root) {
  const { canvas, panel } = scaffold(root);
  const W = 820;
  const H = 440;
  const s = svg(canvas, W, H, "A latent mixture of experts whose two paths follow the mixer, and Mistral 5's, whose routed path starts from the block input");
  const scene = s.append("g");
  const state = { model: "flash" };
  const g1 = group(panel);
  modelSwitch(g1, state.model, (v) => ((state.model = v), draw()));
  const say = note(group(panel));

  function draw() {
    const c = DATA[state.model].cfg;
    scene.selectAll("*").remove();
    const head = (x, title, sub) => {
      scene.append("text").attr("class", "ol-th").attr("x", x).attr("y", 26).attr("text-anchor", "middle").text(title);
      scene.append("text").attr("class", "ol-t2").attr("x", x).attr("y", 45).attr("text-anchor", "middle").text(sub);
    };
    head(214, "Latent MoE, Nemotron 3 Super", "both expert paths wait for the mixer");
    moe(scene, 0, 78, { shortcut: false, mixer: "Mamba-2 or GQA", k: 22, n: 512, dim: "4,096", latent: "1,024", norm: false });
    scene.append("line").attr("x1", W / 2).attr("x2", W / 2).attr("y1", 20).attr("y2", H - 16).attr("stroke", "var(--ol-rule)");
    head(630, `Shortcut latent MoE, ${NAME[state.model].replace("Mistral 5 ", "")}`, "the routed experts can run beside the mixer");
    moe(scene, 416, 78, { shortcut: true, k: c.expertsPerTok, n: c.experts, dim: fmt.int(c.dim), latent: fmt.int(c.latent) });
    say(
      `<p>On the left, the mixer comes first and both branches read what it wrote. On the right, the routed branch is fed from the block input, so its ${c.expertsPerTok} experts need nothing the mixer computes. Only the shared expert still follows the mixer.</p><p>Mistral 5 also selects fewer experts, ${c.expertsPerTok} of ${fmt.int(c.experts)} against 22 of 512, and normalises the routed sum before projecting it back up.</p><p class="ol-src">Redrawn from figure 5 of Sebastian Raschka's notes; the Nemotron 3 Super figures are his. Mistral 5's come from <code>params.json</code>: <code>expert_latent_dim ${c.latent}</code>, <code>num_experts_per_tok ${c.expertsPerTok}</code>, <code>shortcut_moe_pos1 true</code>.</p>`
    );
  }
  draw();
}
