// Glossary, three ways, from the one list that is in the page (#glossary-list,
// written by the glossary shortcode from data/glossary/<name>.yaml).
//
// 1. The terms of the list are marked in the prose, at their first occurrence
//    in each numbered section (in the whole article for the everyday ones). A
//    marked term (a.gl) shows its definition in a small card when it is pointed
//    at, focused or tapped. A tap or a click pins the card.
// 2. On a wide screen, the article has a column in its left margin that lists
//    the definitions of the marked terms currently on screen, in reading
//    order: the reader does not have to ask.
// 3. Without JavaScript none of this runs, and the Glossary section at the end
//    of the article still holds every definition.

(function () {
  var list = document.getElementById("glossary-list");
  var content = document.querySelector(".post-content");
  if (!list || !content) return;

  /* ---------- marking the terms in the prose ---------- */

  // Text is marked in paragraphs, list items, quotes and table cells; never in
  // headings, links, code, formulas, figures, footnotes or the glossary itself.
  var SKIP = "a, code, pre, h1, h2, h3, h4, h5, h6, figure, figcaption, script, style, mjx-container, .footnotes, .gl-fold, .toc, svg, button";
  var terms = [].map.call(list.querySelectorAll("dt[id]"), function (dt) {
    var patterns = JSON.parse(dt.getAttribute("data-patterns") || "[]");
    return {
      id: dt.id.replace(/^gl-/, ""),
      once: dt.getAttribute("data-once") === "1",
      // Whole words only: "gate" is not marked inside "gated".
      rx: new RegExp("(?<![\\w-])(?:" + patterns.join("|") + ")(?![\\w-])", "g"),
    };
  });

  function markAll() {
    var seenArticle = new Set();
    var seenSection = new Set();
    var walker = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    var texts = [];
    var node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 1) {
        if (node.tagName === "H2") texts.push(null); // a new section starts here
        continue;
      }
      var parent = node.parentElement;
      if (!parent || parent.closest(SKIP) || !parent.closest("p, li, blockquote, td")) continue;
      if (!node.nodeValue.trim() || node.nodeValue.indexOf("$") >= 0) continue; // untypeset math is left alone
      texts.push(node);
    }
    texts.forEach(function (text) {
      if (text === null) return seenSection.clear();
      var value = text.nodeValue;
      var pos = 0;
      var parts = [];
      for (;;) {
        var best = null;
        terms.forEach(function (t) {
          if ((t.once ? seenArticle : seenSection).has(t.id)) return;
          t.rx.lastIndex = pos;
          var m = t.rx.exec(value);
          // The earliest match wins, and the longest of two that start together.
          if (m && (!best || m.index < best.m.index || (m.index === best.m.index && m[0].length > best.m[0].length))) best = { t: t, m: m };
        });
        if (!best) break;
        (best.t.once ? seenArticle : seenSection).add(best.t.id);
        if (best.m.index > pos) parts.push(document.createTextNode(value.slice(pos, best.m.index)));
        var a = document.createElement("a");
        a.className = "gl";
        a.href = "#gl-" + best.t.id;
        a.dataset.gl = best.t.id;
        a.textContent = best.m[0];
        parts.push(a);
        pos = best.m.index + best.m[0].length;
      }
      if (!parts.length) return;
      if (pos < value.length) parts.push(document.createTextNode(value.slice(pos)));
      var frag = document.createDocumentFragment();
      parts.forEach(function (p) { frag.appendChild(p); });
      text.parentNode.replaceChild(frag, text);
    });
  }

  // Formulas are typeset in the page by MathJax: wait for it, so that no term is marked inside one.
  var typeset = window.MathJax && window.MathJax.startup && window.MathJax.startup.promise;
  if (typeset && typeset.then) typeset.then(start, start);
  else start();

  function start() {
  markAll();
  var marks = [].slice.call(content.querySelectorAll("a.gl[data-gl]"));
  if (!marks.length) return;

  var defs = {};
  [].forEach.call(list.querySelectorAll("dt[id]"), function (dt) {
    var dd = dt.nextElementSibling;
    if (dd) defs[dt.id.replace(/^gl-/, "")] = { term: dt.textContent, text: dd.textContent };
  });

  /* ---------- the folded section ---------- */

  // The Glossary section is folded by default. A link to it, or to one of its
  // entries, opens it first, so that the target exists on the page.
  var fold = document.getElementById("glossary-fold");
  function openForHash() {
    var h = location.hash;
    if (!fold || !(h === "#glossary" || h.indexOf("#gl-") === 0)) return;
    fold.open = true;
    var target = document.getElementById(h.slice(1));
    if (target) target.scrollIntoView({ block: "start" });
  }
  window.addEventListener("hashchange", openForHash);
  openForHash();

  /* ---------- the card ---------- */

  var card = document.createElement("div");
  card.className = "gl-pop";
  card.setAttribute("role", "tooltip");
  card.id = "gl-pop";
  card.hidden = true;
  document.body.appendChild(card);
  var shown = null;
  var pinned = false;

  function place(a) {
    var r = a.getBoundingClientRect();
    var w = Math.min(340, document.documentElement.clientWidth - 24);
    card.style.width = w + "px";
    var left = Math.max(12, Math.min(r.left, document.documentElement.clientWidth - w - 12));
    card.style.left = left + window.scrollX + "px";
    card.style.top = "0px";
    var h = card.offsetHeight;
    var below = r.bottom + 8 + h < window.innerHeight;
    card.style.top = (below ? r.bottom + 8 : Math.max(8, r.top - h - 8)) + window.scrollY + "px";
  }

  function show(a, pin) {
    var d = defs[a.dataset.gl];
    if (!d) return;
    if (shown && shown !== a) shown.removeAttribute("aria-describedby");
    shown = a;
    pinned = !!pin;
    card.innerHTML = "";
    var b = document.createElement("b");
    b.textContent = d.term;
    var p = document.createElement("span");
    p.textContent = d.text;
    card.appendChild(b);
    card.appendChild(p);
    card.hidden = false;
    card.classList.toggle("is-pinned", pinned);
    a.setAttribute("aria-describedby", "gl-pop");
    place(a);
  }

  function hide() {
    if (shown) shown.removeAttribute("aria-describedby");
    shown = null;
    pinned = false;
    card.hidden = true;
  }

  marks.forEach(function (a) {
    a.addEventListener("pointerenter", function (ev) {
      if (ev.pointerType === "mouse" && !pinned) show(a, false);
    });
    a.addEventListener("pointerleave", function (ev) {
      if (ev.pointerType === "mouse" && !pinned) hide();
    });
    a.addEventListener("focus", function () {
      if (!pinned) show(a, false);
    });
    a.addEventListener("blur", function () {
      if (!pinned) hide();
    });
    // A click does not leave the sentence: it pins the card, or lets go of it.
    a.addEventListener("click", function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
      ev.preventDefault();
      if (pinned && shown === a) hide();
      else show(a, true);
    });
  });
  document.addEventListener("click", function (ev) {
    if (pinned && !card.contains(ev.target) && !(ev.target.closest && ev.target.closest("a.gl"))) hide();
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape" && shown) hide();
  });
  window.addEventListener("resize", hide);

  /* ---------- the margin column ---------- */

  if (!("IntersectionObserver" in window)) return;
  // The column is the first thing in the article, so that it can follow the reader all the way down.
  var column = document.createElement("aside");
  column.className = "gl-margin";
  column.setAttribute("aria-hidden", "true");
  column.innerHTML = '<div class="gl-margin-title">Terms on screen</div><dl></dl>';
  content.insertBefore(column, content.firstChild);
  var box = column.querySelector("dl");
  var wide = window.matchMedia("(min-width: 1280px)");
  var visible = new Set();
  var current = "";
  var MAX = 5;

  function render() {
    if (!wide.matches) return;
    // Reading order, each term once, the first few only.
    var ids = [];
    marks.forEach(function (a) {
      if (visible.has(a) && ids.indexOf(a.dataset.gl) < 0 && ids.length < MAX) ids.push(a.dataset.gl);
    });
    // Between two passages with marked terms, the last definitions stay.
    if (!ids.length) return;
    var key = ids.join(",");
    if (key === current) return;
    current = key;
    box.innerHTML = "";
    ids.forEach(function (id) {
      var d = defs[id];
      if (!d) return;
      var dt = document.createElement("dt");
      dt.textContent = d.term;
      var dd = document.createElement("dd");
      dd.textContent = d.text;
      box.appendChild(dt);
      box.appendChild(dd);
    });
    // Never cut a definition in half: drop the last entries until what is left fits.
    while (column.scrollHeight > column.clientHeight + 1 && box.children.length > 2) {
      box.removeChild(box.lastChild);
      box.removeChild(box.lastChild);
    }
    column.classList.add("is-on");
  }

  // A term counts as on screen while it is in the upper two thirds of the window.
  var io = new IntersectionObserver(
    function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      });
      render();
    },
    { rootMargin: "-8% 0px -30% 0px" }
  );
  marks.forEach(function (a) {
    if (a.closest(".post-content")) io.observe(a);
  });
  // Next to the open Glossary section the column would only repeat it.
  new IntersectionObserver(function (entries) {
    column.classList.toggle("is-away", entries[0].isIntersecting);
  }).observe(fold || list);
  wide.addEventListener("change", render);
  }
})();
