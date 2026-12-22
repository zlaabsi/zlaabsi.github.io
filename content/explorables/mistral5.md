---
title: "Mistral 5, taken apart"
date: 2026-12-22
draft: false
description: "Eighteen interactive figures on the architecture of Mistral 5 Flash and Nano: three residual streams with learned gates, Gated DeltaProduct mixers, sparse multi-query attention and a latent mixture of experts that runs beside the mixer. Wiring diagrams are flat; what was measured in the published weights is drawn in relief."
math: true
thumbnail: "/images/mistral5/block.svg"
companion:
  title: "Inside Mistral 5: three residual streams, a product of delta rules, and experts that do not wait"
  url: "/posts/mistral-5-architecture/"
links:
  - title: "Mistral 5 Flash on Hugging Face"
    url: "https://huggingface.co/mistralai/NemoChonk-Flash-422B-A24B-Preview"
  - title: "Mistral 5 Nano on Hugging Face"
    url: "https://huggingface.co/mistralai/NemoChonk-Nano-95B-A7B-Preview"
  - title: "Reference implementation"
    url: "https://github.com/mistral/Mistral5-NemoChonk-Preview"
---

## The whole model

The decoder from input to output, with every part that can be opened. A wiring diagram, so it is flat.

{{< m5 fig="arch" id="fig-arch" caption="The whole model, redrawn from [figures 1 and 2 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). In the middle the decoder from input to output, with the block that repeats 52 times in Flash and 40 in Nano: one of two mixers, then one of three feed-forward parts, each reading the three residual streams and writing back to them. The strip on the far left is the stack itself, block 1 at the bottom, with the mixer of each block in its left cell and the feed-forward part in its right cell. Choose a part in the panel, or click it in the drawing, to open its wiring and its numbers in the frame; the strip then lights the blocks that use it." >}}

## The stack

Fifty-two blocks in Flash and forty in Nano, in the order the configuration gives. Depth is a real axis of the model and several measurements are per block, so this one is a tower.

{{< m5 fig="stack" id="fig-stack" caption="The decoder of both models as a tower, read from `hybrid_layer_pattern` in each `params.json`, block 1 at the bottom. A block is one plate in two parts, the mixer and then the feed-forward part, so a block without a feed-forward part is shorter. A gap precedes every attention block. On the left, one column per residual stream: the length of a bar is the read gate of that block's mixer on that stream, as measured in the weights. On the right, a lane that switches between what each block stores, what one token reads in it, and how long its recurrent heads remember. Click a block to print its own gates." >}}

Where the parameters are, on disk and for one token.

{{< m5 fig="budget" id="fig-budget" caption="Parameters by component, counted from the tensor shapes in the checkpoint headers. Each bar is scaled to its own total, printed on the right. Hover a segment for its size." >}}

## Three residual streams

Every sublayer reads a gated mix of three streams and writes back to each with its own gate, after each stream has faded a little. The gates are fixed numbers in the checkpoint, a few hundred in all: here they are, first as a relief, then followed through depth.

{{< m5 fig="gates" id="fig-gates" caption="The gates as a relief. The three streams are three lanes, the sublayers follow each other along them, and the height of a bar is the gate that sublayer has on that lane: its write gate, its read gate, the read gate of the routed experts, or how much it makes the stream forget. The coloured strip in front says what each sublayer is. Hover a bar for its value." >}}

{{< m5 fig="streams" id="fig-streams" caption="The same gates, followed through depth. Top: retention at each write. Middle: the read gate of each sublayer on each stream, with the routed experts on their own row. Bottom: the fraction left of something written at the chosen sublayer, if nothing rewrites it. Click in the drawing or use the slider to move the write." >}}

## The recurrent mixer

Most mixers keep a matrix of fixed size per head and write to it with the delta rule. The older layer of the same family writes once per token; this one writes three times.

{{< m5 fig="gdn" id="fig-gdn" caption="Gated DeltaNet and Gated DeltaProduct side by side, redrawn from [figure 4 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). Data enters at the bottom. The two layers differ in the number of delta-rule updates per token and in the order of the output gate and the normalisation." >}}

One token of one head: the decayed memory, the three rank-one updates, and what the next token finds.

{{< m5 fig="delta" id="fig-delta" caption="One token of one head, on a toy memory of 6 × 12. Bottom left: the old memory after its decay. Above it, the three updates, each a rank-one sheet. Bottom right: their sum, the memory the next token will find. The read-back errors say how well each key returns its value once the token is done." >}}

Why three. With a step size under one, the transition of one or two updates has real positive eigenvalues and cannot rotate the memory; three can.

{{< m5 fig="product" id="fig-product" caption="Eigenvalues of the per-token transition, inside the span of the keys, for 800 random tokens. Blue points are real, orange points belong to a complex pair. Change the number of updates, the range of the step size and how much the keys of one token resemble each other." >}}

The same transition as a solid that can be turned in the hand.

{{< m5 fig="orbit" id="fig-orbit" caption="One token's transition in the space of its three keys, in 3D. The grey sphere is the unit sphere and the shaded solid is its image. The path follows one point through repeated applications of the same transition: a straight slide when the eigenvalues are real and positive, a spiral when two of them are complex, a zigzag through the centre when one is negative. Drag to turn the scene." >}}

How long each head remembers when the input says nothing, and where the short convolution in front of it looks.

{{< m5 fig="horizons" id="fig-horizons" caption="By layer: the resting half-life of every Gated DeltaProduct head, one column of dots per layer, with the median of each layer in black and the other model's medians dashed; click the plot to pick a layer and read its own numbers. All heads: the share of heads that remember longer than a given number of tokens, for both models. Conv taps: where the width-4 filter in front of the query, the three keys and the three values puts its weight." >}}

## Sparse attention

One block in four or five is attention, with one key and one value per token shared by all query heads, and an indexer that picks the positions a query may read.

{{< m5 fig="dsa" id="fig-dsa" caption="Sparse multi-query attention on eight tokens, redrawn from [figure 3 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html) and made adjustable. Left: every query head shares one key and one value head. Middle: the indexer's mask, one row per reader. Right: the cached pairs the current token reads, the same for all its heads. Move the current token and the number of positions kept, or click a row of the mask." >}}

What that costs in memory as the context grows, against a model made only of attention.

{{< m5 fig="cache" id="fig-cache" caption="Memory kept for one sequence as the context grows. Orange: the cache of the attention and indexer layers. Blue: the recurrent states, which do not grow. Black: their sum. Dashed: a counterfactual in which every block is an attention layer with the number of KV heads set by the slider. Under the chart, the row one token occupies in one attention layer, drawn to scale for the precision chosen." >}}

## The experts

A router picks ten experts of 512 for each token, and a learned bias keeps the load even.

{{< m5 fig="router" id="fig-router" caption="The router on toy logits. One token: the ten experts it selects rise from the floor of 512, their height the routing weight; gold tiles are those the bias brought in. Load over 1,000 tokens: every tile rises by how often it is used, in units of a fair share, and the button replays the learning of the bias from zero. On the left, what the routed path reads and its projection down; on the right, the shared expert and the projection back up." >}}

The routed experts work in a narrower space, and in Mistral 5 they are fed from before the mixer.

{{< m5 fig="latent" id="fig-latent" caption="A latent mixture of experts as in Nemotron 3 Super, and Mistral 5's, redrawn from [figure 5 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). The parts are the same. What moves is the wire that feeds the routed path: from after the mixer to before it." >}}

That wiring as the weights learned it, one block at a time.

{{< m5 fig="block" id="fig-block" caption="One block in relief, with the wiring it learned. The three streams are lanes on the ground and time runs along them. A ribbon from a lane to a unit is a read, a ribbon back is a write, and its width is the gate measured in the weights for the block chosen with the slider. The height of a unit is the number of parameters one token reads in it. A gate close to zero is drawn as a hairline. The green row in front is the routed path: its ribbon leaves the lanes before the mixer has written anything." >}}

What the early start is worth on the critical path of a block.

{{< m5 fig="shortcut" id="fig-shortcut" caption="What the shortcut buys. The critical path of a block for the durations set by the sliders, when the experts wait for the mixer and when they run beside it." >}}

The activation every feed-forward path uses.

{{< m5 fig="relu2" id="fig-relu2" caption="The clamped squared ReLU and the plain one, and under them the slope of the clamped one. Move the clamp scale and the input." >}}

## Size against score

{{< m5 fig="frontier" id="fig-frontier" caption="Artificial Analysis Intelligence Index against parameter count, for Mistral 5 and the models its two cards compare it with. Switch the horizontal axis between parameters stored and parameters read per token." >}}
