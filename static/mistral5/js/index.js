// Mounts every <figure data-m5="name"> on the page, lazily, the first time it
// approaches the viewport. One module per figure, loaded on demand. The loader
// is requested as index.js?v=…; the same version is passed on to each module.
const VERSION = new URL(import.meta.url).search;
const NAMES = ["arch", "gdn", "dsa", "latent", "stack", "budget", "gates", "streams", "delta", "product", "orbit", "horizons", "cache", "router", "block", "shortcut", "relu2", "frontier"];
const FIGURES = Object.fromEntries(NAMES.map((name) => [name, () => import(`./fig-${name}.js${VERSION}`)]));

async function mount(fig) {
  const stage = fig.querySelector(".ol-stage");
  const name = fig.dataset.m5;
  if (!stage || stage.dataset.mounted) return;
  stage.dataset.mounted = "1";
  try {
    if (!FIGURES[name]) throw new Error(`unknown figure "${name}"`);
    const mod = await FIGURES[name]();
    stage.classList.remove("is-loading");
    await mod.default(stage, { ...fig.dataset });
    scrollCue(stage);
  } catch (err) {
    stage.classList.remove("is-loading");
    stage.innerHTML = `<div class="ol-error">This interactive figure could not be loaded (${String(err.message || err)}). The surrounding text describes what it shows.</div>`;
    console.error("[m5]", name, err);
  }
}

// A drawing wider than its frame scrolls sideways. On a phone that leaves half
// of it out of sight with nothing to say so: this adds a line under the drawing,
// only while it overflows and until the reader has scrolled it.
function scrollCue(stage) {
  const canvas = stage.querySelector(".ol-canvas");
  if (!canvas) return;
  const cue = document.createElement("div");
  cue.className = "m5-scroll-cue";
  cue.textContent = "Swipe sideways to see the rest of the figure →";
  canvas.append(cue);
  let seen = false;
  const update = () => (cue.hidden = seen || canvas.scrollWidth <= canvas.clientWidth + 4);
  canvas.addEventListener("scroll", () => {
    if (canvas.scrollLeft > 24) seen = true;
    update();
  });
  new ResizeObserver(update).observe(canvas);
  update();
}

function init() {
  const figs = [...document.querySelectorAll("figure[data-m5]")];
  if (!("IntersectionObserver" in window)) return figs.forEach(mount);
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          io.unobserve(e.target);
          mount(e.target);
        }
      }
    },
    { rootMargin: "600px 0px" }
  );
  figs.forEach((f) => io.observe(f));
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
