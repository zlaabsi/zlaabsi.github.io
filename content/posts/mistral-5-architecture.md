---
title: "Inside Mistral 5: three residual streams, a product of delta rules, and experts that do not wait"
date: 2026-12-22
draft: false
url: "/posts/mistral-5-architecture/"
author: "Zakaria Laabsi"
tags: ["llm-architecture", "linear-attention", "attention", "mixture-of-experts", "kv-cache", "llm-systems"]
categories: ["machine-learning"]
keywords: ["Mistral 5", "NemoChonk", "Gated DeltaProduct", "Gated DeltaNet", "sparse attention", "multi-query attention", "latent MoE", "shortcut MoE", "wide residual", "linear attention", "KV cache"]
description: "Mistral 5 Flash and Nano taken apart from their configuration, their reference code and their weights: three residual streams with learned gates, Gated DeltaProduct mixers, sparse multi-query attention, and a latent mixture of experts that runs beside the mixer. Interactive figures, with measurements read from the published checkpoints."
summary: "Mistral 5 Flash (422B parameters, 24B read per token) and Nano (95B, 7B) replace most attention layers with a recurrent memory updated three times per token, keep three residual streams instead of one, and start their experts before the mixer has finished. This post rebuilds each piece from the released configuration and code, and measures the learned gates and memory horizons directly in the weights."
thumbnail: "/images/mistral5/block.svg"
ShowToc: true
TocOpen: false
math: true
ShowReadingTime: true
ShowCodeCopyButtons: true
---

> [Mistral 5 Flash](https://huggingface.co/mistralai/NemoChonk-Flash-422B-A24B-Preview) and [Mistral 5 Nano](https://huggingface.co/mistralai/NemoChonk-Nano-95B-A7B-Preview) are two open-weight language models [released as previews on 17 December 2026](https://mistral.ai/news/mistral-5/), pretrained by Mistral together with NVIDIA's Nemotron team. There is no technical report yet. What exists is a configuration file per model, a [reference implementation](https://github.com/mistral/Mistral5-NemoChonk-Preview) in a fork of vLLM, and the weights. This post reads all three. Every number below is quoted from one of them or from the model cards, computed from the checkpoints by [a script in this site's repository](https://github.com/zlaabsi/zlaabsi.github.io/blob/main/scripts/mistral5_weights.py), or computed live in your browser from the formula next to it. Where I infer something that no source states, I say so.

Two earlier readings are worth having open next to this one: [Sebastian Raschka's architecture notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html), whose block diagrams four figures below are redrawn from, and [Elie Bakouch's analysis of the weights](https://x.com/eliebakouch/status/2133711562158317880). Where an observation is theirs I say so.

{{< m5 fig="arch" id="fig-arch" caption="The whole model, redrawn from [figures 1 and 2 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). In the middle the decoder from input to output, with the block that repeats 52 times in Flash and 40 in Nano: one of two mixers, then one of three feed-forward parts, each reading the three residual streams and writing back to them. The strip on the far left is the stack itself, block 1 at the bottom, with the mixer of each block in its left cell and the feed-forward part in its right cell. Choose a part in the panel, or click it in the drawing, to open its wiring and its numbers in the frame; the strip then lights the blocks that use it." >}}

The rest of this post takes that diagram apart, one part at a time, and then goes where a diagram cannot: into the weights. The figures are also collected, without the derivations, in the companion explorable: [Mistral 5, taken apart](/explorables/mistral5/).

## 1. The shape of the model

A block has a **mixer**, which moves information between token positions, and usually a **feed-forward** part, applied to each position on its own. Mistral 5 has two kinds of mixer and three kinds of feed-forward, and the configuration spells out the sequence as a string. For Flash it starts `M-M-M*EMEMEM*E…`, where `M` is a Gated DeltaProduct mixer, `*` a sparse attention mixer, `E` a mixture of experts and `-` a dense feed-forward layer.

{{< m5 fig="stack" id="fig-stack" caption="The decoder of both models as a tower, read from `hybrid_layer_pattern` in each `params.json`, block 1 at the bottom. A block is one plate in two parts, the mixer and then the feed-forward part, so a block without a feed-forward part is shorter. A gap precedes every attention block. On the left, one column per residual stream: the length of a bar is the read gate of that block's mixer on that stream, as measured in the weights. On the right, a lane that switches between what each block stores, what one token reads in it, and how long its recurrent heads remember. Click a block to print its own gates." >}}

| | Flash | Nano |
|---|---|---|
| Width of a residual stream | 5,632 | 3,072 |
| Blocks | 52 | 40 |
| Gated DeltaProduct mixers | 40, with 40 heads | 32, with 24 heads |
| Sparse attention mixers | 12, with 32 query heads | 8, with 16 query heads |
| Feed-forward: latent MoE / dense / none | 36 / 4 / 12 | 28 / 4 / 8 |
| Experts per MoE block | 512 routed, 10 per token, plus 1 shared | same |
| Expert width | 1,536 → 7,168 → 1,536 | 768 → 4,096 → 768 |
| Vocabulary, context | 262,144 tokens, 1,048,576 positions | same |
| Parameters stored / read per token | 422.2B / 24.3B | 95.2B / 6.8B |

Three regularities are visible in the figure. Attention is rare: one block in four in Flash, one in five through most of Nano, which is what the groups of the tower are. Each attention block is preceded by a recurrent block with no feed-forward part at all, twelve in Flash and eight in Nano: the notch at the top of every group. And the four dense feed-forward layers sit at the two ends, two after the embedding and two before the output; everything between is a mixture of experts.

The three columns on the left already show something the configuration does not say. Going up the tower of Flash, the mixers read stream 2 through the first half (a mean gate of 0.78, against 0.26 for stream 0), then share their reading between streams 0 and 2 in the second (0.45 and 0.44). Stream 1 stays almost bare throughout. Nano does the same with other streams: stream 1 first (0.77), stream 0 later (0.59), and stream 2 almost unread in the first half (0.03). Section 2 is about what those three streams are.

None of the layers has a positional encoding. The configuration sets `nope` for the trunk, for the attention indexer and for the draft head. Order has to come from the recurrent layers, which process tokens in sequence, and from the short causal convolution each of them starts with. That reading is mine; the sources only show the absence.

{{< m5 fig="budget" id="fig-budget" caption="Parameters by component, counted from the tensor shapes in the checkpoint headers. Each bar is scaled to its own total, printed on the right. Hover a segment for its size." >}}

The last row of the table comes from that count. I did not download the weights for it: a safetensors file begins with a header that lists every tensor with its shape, and the headers of the 17 files are about a megabyte each. Summing shapes gives 422.2B and 95.2B for the decoders, against 422.1B and 95.2B on the model cards, and 24.3B and 6.8B read per token, against 24.1B and 6.7B. The cards do not say what their per-token count leaves out, so the last figure of this post, which compares models on their makers' numbers, uses the cards' values. The vision encoder (1.7B in both) and the multi-token-prediction head (11.5B and 3.3B) are extra and are left out everywhere below.

The two bars of each model tell the story of the design. On disk the model is its routed experts, 96% of Flash. Per token, a block uses 10 experts of 512, and the Flash that actually runs is about a seventeenth of the one that is stored: 8.8B parameters of mixers and 10.8B of experts (7.9B in the ten routed experts of each block, 2.9B in the shared ones), the rest being routers, projections, the dense layers and the two vocabulary matrices.

## 2. Three residual streams

In a standard transformer every sublayer reads one vector per token, the residual stream, and adds its output back to it. Mistral 5 keeps three such vectors per token. At the input the token embedding is copied into all three. From then on each sublayer $\ell$ reads a mix of the streams and writes its output $u_\ell$ into each of them with its own strength, after letting each stream fade a little:

$$
\text{read:}\quad h_\ell = \mathrm{RMSNorm}\Big(\sum_{s=0}^{2} \sigma(a_{\ell,s})\, x_s\Big),
\qquad
\text{write:}\quad x_s \leftarrow \rho_{\ell,s}\, x_s + 2\,\sigma(b_{\ell,s})\, u_\ell ,
$$

$$
\rho_{\ell,s} = 1 - 0.1\,\sigma(-d_{\ell,s}) \in (0.9,\, 1).
$$

The gates $a$, $b$ and $d$ are three scalars per stream and per sublayer. They are parameters, not functions of the input: the wiring between sublayers and streams is the same for every token of every prompt. A read costs three multiplications before the normalisation that was needed anyway, and the reference implementation fuses a write, the next read and its RMSNorm into one kernel.

The retention $\rho$ is the unusual part. It is initialised at 0.999 and can go no lower than 0.9, so a stream may forget up to a tenth of its content at each write. Because the gates are a few hundred numbers, they can all be read from the checkpoint and laid out.

{{< m5 fig="gates" id="fig-gates" caption="The gates as a relief. The three streams are three lanes, the sublayers follow each other along them, and the height of a bar is the gate that sublayer has on that lane: its write gate, its read gate, the read gate of the routed experts, or how much it makes the stream forget. The coloured strip in front says what each sublayer is. Hover a bar for its value." >}}

Seen this way the wiring has a texture. In Flash the four dense layers write almost only to stream 1, with a mean gate of 0.94 against 0.02 and 0.10 on the other two. The recurrent mixers do the opposite and average above 1 on streams 0 and 2. The attention sublayers write faintly everywhere, with a mean gate of 0.15 on stream 0 and under 0.05 on the other two; Nano's do not share that restraint and average about 0.6 on each stream. A caution on the low gates of Flash: a write gate multiplies an output whose scale the layer is free to choose, so a low gate describes the wiring and does not measure how much attention contributes.

The next figure takes the same gates and follows what they do to a piece of content as it travels up the model.

{{< m5 fig="streams" id="fig-streams" caption="The same gates, followed through depth. Top: retention at each write. Middle: the read gate of each sublayer on each stream, with the routed experts on their own row. Bottom: the fraction left of something written at the chosen sublayer, if nothing rewrites it. Click in the drawing or use the slider to move the write." >}}

Three things stand out.

**Two streams sit on the floor.** In Flash, more than half of the writes on streams 0 and 2 apply a retention under 0.905, as low as the parametrisation allows. Training pushed them to forget as fast as it could. Something written there is down to half its weight about seven sublayers later. These are working memory.

**One stream is slower.** Stream 1 in Flash, stream 2 in Nano, holds its content longer, with a mean retention of 0.943 and 0.933. The difference compounds: across the whole depth, the slow stream of Flash keeps 0.45% of the embedding, twenty times more than stream 0. In Nano the ratio is five. That number is the product of the retentions alone, the share of the original copy still on the stream at the output. It is not the size of the stream, which every sublayer writes to on the way.

**The readers divide the streams among themselves.** In Flash the recurrent mixers read the slow stream with a mean gate of 0.13 and the attention mixers with 0.04; they work almost entirely from the two fast streams. The routed experts, which read through their own gates (section 5), are the exception, and their mean gate of 0.37 on the slow stream hides how. Through the first two thirds of Flash they read stream 0, with a gate of about 0.8, and hardly touch the slow stream (0.03, then 0.18). In the last third they switch to it almost entirely: 0.91, against 0.15 for stream 0. Nano makes the same switch onto its own slow stream, 0.89 in its last third. The relief above shows it in its third view, and the table next to this figure gives the means for Nano, where the final readout also draws on the slow stream.

I read this as a division between what a token *is* and what is currently being computed about it: the slow stream carries the former up to the experts of the last blocks, whose job is recall of learned facts about the token, while the mixers exchange short-lived intermediate results. That interpretation is not established by the gates alone. The gates say where a sublayer looks; what it finds there depends on the input.

## 3. The recurrent mixer: Gated DeltaProduct

Forty of Flash's 52 mixers keep no cache of past tokens. Each of their heads owns a matrix $S \in \mathbb{R}^{64 \times 128}$, the same size at token ten and at token one million, and uses it as an associative memory: writing a pair $(k, v)$ should make $Sk$ return $v$.

### 3.1 From the delta rule to three updates

The simplest write is to add the outer product $v k^\top$. The delta rule does better by first removing whatever the memory already returned for that key:

$$
S \leftarrow S\,(I - \beta\, k k^\top) + \beta\, v k^\top .
$$

This is one gradient step of size $\beta$ on $\tfrac12\lVert Sk - v\rVert^2$, with $k$ of unit length. Gated DeltaNet,[^gdn] used in Qwen3-Next, adds a decay $\alpha_t \in (0,1)$ that shrinks the whole memory before each write. Gated DeltaProduct[^dp] applies the delta rule several times per token, each time with its own key, value and step size. Mistral 5 uses three. For token $t$, in the order of the reference code:

$$
\begin{aligned}
S &\leftarrow \alpha_t\, S, \qquad \alpha_t = \exp\!\big(-e^{A}\,\mathrm{softplus}(w_\alpha^\top x_t + c)\big),\\
S &\leftarrow S\,(I - \beta_{t,j}\, k_{t,j} k_{t,j}^\top) + \beta_{t,j}\, v_{t,j} k_{t,j}^\top \quad \text{for } j = 1, 2, 3, \qquad \beta_{t,j} = \sigma(w_{\beta,j}^\top x_t),\\
o_t &= S\, q_t .
\end{aligned}
$$

One linear layer produces the query, the three keys, the three values and an output gate from the normalised input; a second, small one produces the decay and the three step sizes per head. Queries and keys are normalised to unit length. Before entering the recurrence, $q$, $k$ and $v$ pass through a causal depthwise convolution over the last four tokens, followed by a SiLU. After it, the output is multiplied by $\mathrm{SiLU}$ of the gate, normalised per head, and projected back to the stream. The order of those last two steps is the reverse of Qwen3-Next's, which normalises before the gate.

{{< m5 fig="gdn" id="fig-gdn" caption="Gated DeltaNet and Gated DeltaProduct side by side, redrawn from [figure 4 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). Data enters at the bottom. The two layers differ in the number of delta-rule updates per token and in the order of the output gate and the normalisation." >}}

{{< m5 fig="delta" id="fig-delta" caption="One token of one head, on a toy memory of 6 × 12. Bottom left: the old memory after its decay. Above it, the three updates, each a rank-one sheet. Bottom right: their sum, the memory the next token will find. The read-back errors say how well each key returns its value once the token is done." >}}

There are two ways to read the same update. As a sum, each update adds a rank-one sheet $\beta\,(v - Sk)\,k^\top$: the part of the value that the memory does not yet return, filed under its key. That is the figure. As a product, the memory after token $t$ is the previous memory multiplied by $\alpha_t$ and by three matrices $I - \beta k k^\top$, which is where the name comes from, and what the next section looks at.

### 3.2 Why three and not two

The step size is a sigmoid, so $\beta < 1$. That choice has a consequence that fixes the number of updates.

A factor $I - \beta k k^\top$ with $\beta \in (0,1)$ is symmetric and positive definite: it leaves every direction alone except $k$, which it shrinks by $1 - \beta$. The product of two such matrices $A B$ is similar to $A^{1/2} B A^{1/2}$, which is again symmetric positive definite, so its eigenvalues are real and positive. Whatever the keys, two updates can shrink and shear the memory but cannot rotate it. With three factors that argument is gone, and the product can have a pair of complex eigenvalues: a rotation.

Rotations matter because the transition is how a recurrent memory tracks state. Counting modulo a number, following a permutation or keeping a bracket depth all require the state to cycle, which a transition with real positive eigenvalues cannot do. The DeltaProduct paper gets its rotations from products of reflections, with step sizes up to 2, and there two updates are already enough: two reflections make a rotation. Mistral 5 keeps the step under 1, where no factor is a reflection and no eigenvalue ever changes sign, and takes the smallest number of updates at which rotations exist at all.

{{< m5 fig="product" id="fig-product" caption="Eigenvalues of the per-token transition, inside the span of the keys, for 800 random tokens. Blue points are real, orange points belong to a complex pair. Change the number of updates, the range of the step size and how much the keys of one token resemble each other." >}}

The figure computes those eigenvalues exactly. With one or two updates and $\beta < 1$, no point ever leaves the real axis between 0 and 1. With three, a small share of the tokens rotate, between 1% and 2% at the default setting and more as the three keys of a token share a direction. With keys drawn independently it is closer to one token in a thousand. With $\beta$ up to 2, half the single updates already flip a sign.

The same fact can be seen as geometry. Three keys span a three-dimensional space, and in that space the transition is a solid deformation that can be turned in the hand.

{{< m5 fig="orbit" id="fig-orbit" caption="One token's transition in the space of its three keys, in 3D. The grey sphere is the unit sphere and the shaded solid is its image. The path follows one point through repeated applications of the same transition: a straight slide when the eigenvalues are real and positive, a spiral when two of them are complex, a zigzag through the centre when one is negative. Drag to turn the scene." >}}

The observation that three is the minimum under a capped step is Elie Bakouch's. The two-factor argument above is the reason for it. Three updates also write three key–value pairs per token instead of one, which is the more mundane benefit.

### 3.3 What the heads learned

The decay of a head depends on the input through $w_\alpha^\top x_t$, but each head also has a resting rate, set by its two scalars $A$ and $c$. With the input term at zero the memory halves every $\ln 2 \,/\, \big(e^{A}\,\mathrm{softplus}(c)\big)$ tokens.

{{< m5 fig="horizons" id="fig-horizons" caption="By layer: the resting half-life of every Gated DeltaProduct head, one column of dots per layer, with the median of each layer in black and the other model's medians dashed; click the plot to pick a layer and read its own numbers. All heads: the share of heads that remember longer than a given number of tokens, for both models. Conv taps: where the width-4 filter in front of the query, the three keys and the three values puts its weight." >}}

The median over Flash's 1,600 heads is 15.1 tokens and only 1.8% of them rest above a thousand tokens. Nano's 768 heads have a median of 33.1 tokens and 10.3% above a thousand. Elie Bakouch's reading of that gap, which I find plausible and cannot test from the weights, is that Nano compensates for having fewer attention layers. The second view of the figure shows that the difference is not confined to a few heads: three quarters of Flash's heads rest above the four tokens of the convolution window, against 89% of Nano's, and 1.1% against 4.3% rest beyond the 2,048 tokens one attention query can read.

Every layer mixes speeds. One head in nine in Flash forgets within two tokens, inside the reach of its own convolution, and behaves like a local filter. At the other end a handful of heads have a resting half-life longer than the context window, which means they only forget when the input tells them to.

The convolution view answers a smaller question: which of the last four tokens do $q$, $k$ and $v$ look at? The query keeps 68% of its filter weight on the current token in Flash and 80% in Nano. Keys and values spread over the current and the previous token, and from the first update to the third they shift a few points towards the current one. In Nano the previous token weighs more than the current one in both.

## 4. The attention mixer: sparse and multi-query

A fixed-size memory degrades once it holds more pairs than it has room for. For exact recall of one distant token there is still nothing like attention, and Mistral 5 keeps twelve attention blocks in Flash and eight in Nano. Three choices make them cheap.

**One key and one value per token.** Multi-query attention[^mqa] shares a single key head and a single value head among all query heads. Flash has 32 query heads of 256 dimensions; each token contributes one key and one value of 256 numbers per layer, whatever the number of heads.

**A budget of 2,048 tokens per query.** Each attention layer has an *indexer*, a much smaller attention with 8 heads of 128 dimensions (4 in Nano), that scores every cached token for the current query. The 2,048 best are kept and the 32 real heads attend only to those, each with its own weights. The mechanism is DeepSeek's sparse attention. At a full context of 1,048,576 tokens a query reads 0.2% of the positions.

{{< m5 fig="dsa" id="fig-dsa" caption="Sparse multi-query attention on eight tokens, redrawn from [figure 3 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html) and made adjustable. Left: every query head shares one key and one value head. Middle: the indexer's mask, one row per reader. Right: the cached pairs the current token reads, the same for all its heads. Move the current token and the number of positions kept, or click a row of the mask." >}}

**FP8 in the cache.** By default keys and values are stored as 8-bit floats with one scale per 128 values: 528 bytes per token and per layer, plus 132 bytes for the indexer's key.

{{< m5 fig="cache" id="fig-cache" caption="Memory kept for one sequence as the context grows. Orange: the cache of the attention and indexer layers. Blue: the recurrent states, which do not grow. Black: their sum. Dashed: a counterfactual in which every block is an attention layer with the number of KV heads set by the slider. Under the chart, the row one token occupies in one attention layer, drawn to scale for the precision chosen." >}}

At one million tokens the whole of Flash's per-sequence memory is 8.36 GB, and Nano's 5.56 GB. Eleven such sequences of Flash fit in 100 GB of cache memory, and seventeen of Nano. At the other end of the scale, under about 6,600 tokens, the 40 recurrent states of Flash, 52 MB together, weigh more than its attention cache. The dashed line is not a real model. It shows the order of magnitude this design avoids: with 8 KV heads of 128 dimensions in every block, kept in BF16, the same context would need 223 GB.

One detail of the configuration deserves a sentence. In Mistral Large 4, the previous model, several attention layers shared one indexer and one cache, as Elie Bakouch describes it. Here the `sharing` field gives every attention layer its own, and he measured the effect: the directions the indexer reads and the directions the attention reads are aligned again, at the level of DeepSeek V3.2, where in Large 4 they had drifted apart. I did not reproduce that measurement, which needs the full projection matrices.

## 5. The feed-forward path: experts that start early

### 5.1 A latent mixture of experts

In 36 of Flash's blocks the feed-forward part has two branches whose outputs are added.

The **shared expert** is an ordinary feed-forward layer at full width, 5,632 → 7,168 → 5,632, applied to every token.

The **routed experts** work in a narrower space. The input is projected down to 1,536 dimensions, ten experts of 512 are applied there, each 1,536 → 7,168 → 1,536, their outputs are summed with the router's weights, normalised, and projected back up to 5,632. An expert is $2 \times 1{,}536 \times 7{,}168 = 22.0$M parameters, a quarter of what it would cost at full width, and that factor is what lets a block hold 512 of them.

The router is one linear layer of 512 outputs. With $z_i$ its logit for expert $i$ and $b_i$ a learned load-balancing bias,

$$
\mathcal{T} = \operatorname{top-10}_i\,(z_i + b_i), \qquad
w_i = 3.16\;\frac{\sigma(z_i)}{\sum_{j \in \mathcal{T}} \sigma(z_j)} \quad (i \in \mathcal{T}).
$$

{{< m5 fig="router" id="fig-router" caption="The router on toy logits. One token: the ten experts it selects rise from the floor of 512, their height the routing weight; gold tiles are those the bias brought in. Load over 1,000 tokens: every tile rises by how often it is used, in units of a fair share, and the button replays the learning of the bias from zero. On the left, what the routed path reads and its projection down; on the right, the shared expert and the projection back up." >}}

The bias decides which experts are selected and plays no part in their weights. The constant is $\sqrt{10}$ to two decimals. The two models differ in one line: Flash adds the bias to the logit, as written above, and Nano adds it to $\sigma(z_i)$. The learned biases reflect the difference in scale, with a standard deviation of 0.56 across experts in Flash and 0.06 in Nano.

What the bias is for shows in the second view of the figure. A router left to itself concentrates: in the toy, where each expert has a fixed popularity, the busiest one receives about twenty times its fair share and more than a hundred of the 512 are never selected, which in training means never updated. Nudging each bias towards a fair share levels the floor within forty steps. The toy is not the model, and the rule that produced the checkpoint's biases is not published. But its learned biases come out with a spread of 0.94 on the logit and 0.20 on the score, the same order as the measured 0.56 and 0.06 and with the same gap between the two spaces.

### 5.2 The shortcut

In an ordinary block the feed-forward part reads what the mixer has just written. Here only the shared expert does. The router and the routed experts read the streams as they were at the *start* of the block, through their own read gates and their own normalisation. Nothing they compute depends on the mixer.

{{< m5 fig="latent" id="fig-latent" caption="A latent mixture of experts as in Nemotron 3 Super, and Mistral 5's, redrawn from [figure 5 of Sebastian Raschka's notes](https://sebastianraschka.com/blog/2026/mistral-5-architecture-notes.html). The parts are the same. What moves is the wire that feeds the routed path: from after the mixer to before it." >}}

That is the wiring as designed. The next figure is the wiring as learned, read from the weights of one block at a time.

{{< m5 fig="block" id="fig-block" caption="One block in relief, with the wiring it learned. The three streams are lanes on the ground and time runs along them. A ribbon from a lane to a unit is a read, a ribbon back is a write, and its width is the gate measured in the weights for the block chosen with the slider. The height of a unit is the number of parameters one token reads in it. A gate close to zero is drawn as a hairline. The green row in front is the routed path: its ribbon leaves the lanes before the mixer has written anything." >}}

The figure is drawn from the checkpoint, block by block, and moving the slider shows how far the wiring is from uniform. Across the 36 mixture-of-experts blocks of Flash, the routed experts read stream 0 most in 18, stream 1 in 11 and stream 2 in 7. The eleven are not scattered: ten of them are among the last twelve. In 20 of the 36 blocks, the stream the experts read most is not the one the mixer of the same block reads most: the two paths of a block often work from different material.

{{< m5 fig="shortcut" id="fig-shortcut" caption="What the shortcut buys. The critical path of a block for the durations set by the sliders, when the experts wait for the mixer and when they run beside it." >}}

This is a hardware decision written into the architecture. The routed experts are the expensive, memory-bound part of a block: ten gathers into a table of 512 matrices stored in 4 bits per weight. If they need nothing from the mixer they can run beside it. The reference implementation does exactly that. Its notes say the routed experts depend only on the block input, "so they can start before the mixer": a fork launches them on a second CUDA stream and a join, after the shared expert, waits for them. For large batches that stream is given a reserved share of the GPU's cores, so that the mixer and the experts do not queue behind each other.

The price is in what the experts can know. A routed expert in block $n$ never sees what the mixer of block $n$ found; it sees it one block later. The gates suggest the model arranged itself accordingly. The experts do not simply read what the mixer of their block reads, and in the last third of both models they read almost only the slow stream, the one the mixers barely touch and the one that has forgotten least by then.

### 5.3 The activation

Every feed-forward path, dense, shared or routed, uses the same nonlinearity:

$$
f(x) = \max\!\big(0,\; c \tanh(x / c)\big)^2, \qquad c = 16 .
$$

{{< m5 fig="relu2" id="fig-relu2" caption="The clamped squared ReLU and the plain one, and under them the slope of the clamped one. Move the clamp scale and the input." >}}

Near zero this is a squared ReLU. The $\tanh$ bounds the output at $c^2 = 256$, which keeps a quadratic activation from producing values that an 8-bit or 4-bit format cannot represent; that motivation is my inference from the quantised formats used around it. A bounded activation can saturate. The lower strip of the figure shows what that costs: the slope peaks at $x \approx 0.66\,c$, about 10.5 here, and returns to zero on both sides, so a unit pushed far past the ceiling receives as little gradient as one stuck below zero. Elie Bakouch reports a few dead units in the first layers.

## 6. Size against score

The architecture is built to store a lot and read little. How far that goes is easier to see against other models than in isolation.

{{< m5 fig="frontier" id="fig-frontier" caption="Artificial Analysis Intelligence Index against parameter count, for Mistral 5 and the models its two cards compare it with. Switch the horizontal axis between parameters stored and parameters read per token." >}}

Two cautions come with this figure. It shows one composite index on one date, taken from the model cards. And on the agentic coding index the comparison with DeepSeek is harder to read: as Sebastian Raschka notes, the benchmark set differs and DeepSeek ran out of context in a large share of one benchmark's attempts. His notes also have the one measurement of a local run I know of, Nano at about 22 tokens per second on a DGX Spark.

## 7. What this post does not establish

- **Behaviour.** Gates, decay rates and filters are the fixed part of the model. They show where a sublayer can look and how long a head remembers by default. They do not show what the model does on a given text, which would take activations, and so running it.
- **Why these choices.** There is no report with ablations. When I say a component exists *for* something, the reference code or the configuration states it, or I flag it as a reading.
- **Training.** The model cards give a list: pretrained from scratch with a two-phase curriculum, the Muon optimizer with AdamW for the router, MXFP8 precision, on NVIDIA's DSX AI Factory platform, with Megatron according to the Nano card. Nothing more is public.
- **Whose architecture it is.** Raschka observes that the design resembles Nemotron 3.5 Super VL, which is consistent with a joint pretraining. The differences he lists, three delta-rule updates where Nemotron uses Mamba-2, multi-query attention where it uses grouped queries, and the shortcut, are the subject of sections 3 to 5.

Both models are previews. If a report appears, the first thing I would look for is the ablation behind the three streams: what a single stream of three times the width would have cost, and what it would have lost.

## Glossary

{{< glossary "mistral5" >}}

[^gdn]: Songlin Yang, Jan Kautz and Ali Hatamizadeh, *Gated Delta Networks: Improving Mamba2 with Delta Rule*, [arXiv:2412.06464](https://arxiv.org/abs/2412.06464).
[^dp]: Julien Siems and co-authors, *DeltaProduct: Improving State-Tracking in Linear RNNs via Householder Products*, [arXiv:2502.10297](https://arxiv.org/abs/2502.10297).
[^mqa]: Noam Shazeer, *Fast Transformer Decoding: One Write-Head is All You Need*, [arXiv:1911.02150](https://arxiv.org/abs/1911.02150).
