// A search engine for the site that needs no model: an inverted index over the
// full text of every passage, ranked with BM25 over three fields (passage,
// section title, page title), then adjusted for how many of the query's words a
// passage has and how close together they are. Words are matched by stem;
// a word the site never uses is tried as a prefix, then as a typo; acronyms and
// their expansions come from the glossaries. Pure functions, no dependency: the
// same file runs in the browser and in Node.

const STOP = new Set('a an and are as at be by do does for from how in is it its of on or that the this to was what when where which who why will with'.split(' '));
const K1 = 1.4;
const FIELDS = { body: { w: 1, b: 0.75 }, section: { w: 3.2, b: 0.3 }, page: { w: 1.1, b: 0.3 } };
// Sections that are lists of everything (a glossary, the references) match many queries without being the place to read.
const LIST_SECTION = /^(?:glossary|references|sources|configuration at a glance)$/i;

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Light stemming: plurals and the commonest verb and noun endings. Enough for
// "streams" to find "stream" and "quantized" to find "quantization".
export function stem(word) {
  let w = word;
  if (w.length > 5) w = w.replace(/(?:i[sz]ations?|i[sz]ing|i[sz]ed|i[sz]ers?|i[sz]es?)$/, 'iz');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ll|ss|ff)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  const out = [];
  for (const word of normalize(text).split(' ')) if (word) out.push(stem(word));
  return out;
}

// docs: [{ id, sectionId, pageId, text, sectionTitle, pageTitle }]
// synonyms: [["moe", "mixture of experts"], ...] — groups of phrases that mean the same.
export function buildIndex(docs, synonyms = []) {
  const postings = new Map(); // stem -> Map(docIndex -> { body, section, page })
  const lengths = { body: [], section: [], page: [] };
  const positions = []; // per doc: Map(stem -> [positions in body])
  docs.forEach((doc, d) => {
    const fields = { body: tokenize(doc.text), section: tokenize(doc.sectionTitle), page: tokenize(doc.pageTitle) };
    const pos = new Map();
    for (const field of Object.keys(fields)) {
      lengths[field].push(fields[field].length);
      fields[field].forEach((term, i) => {
        let byDoc = postings.get(term);
        if (!byDoc) postings.set(term, (byDoc = new Map()));
        let tf = byDoc.get(d);
        if (!tf) byDoc.set(d, (tf = { body: 0, section: 0, page: 0 }));
        tf[field] += 1;
        if (field === 'body') {
          if (!pos.has(term)) pos.set(term, []);
          pos.get(term).push(i);
        }
      });
    }
    positions.push(pos);
  });
  const avg = {};
  for (const field of Object.keys(lengths)) avg[field] = lengths[field].reduce((a, b) => a + b, 0) / Math.max(1, docs.length) || 1;
  return { docs, postings, lengths, avg, positions, vocab: [...postings.keys()], synonyms: synonyms.map((group) => group.map((phrase) => tokenize(phrase))) };
}

function editDistanceWithin(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev[j - 1]); // a swap of neighbours, approximately
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

// What a word of the query stands for in the index: itself, or else the words
// it is a prefix of, or else the words one or two typos away. Each with a weight.
function expand(index, raw, isLast) {
  const term = stem(raw);
  const out = new Map();
  if (index.postings.has(term)) out.set(term, 1);
  if ((!out.size || isLast) && raw.length >= 3) {
    for (const v of index.vocab) if (v !== term && v.startsWith(raw) && v.length <= raw.length + 6) out.set(v, Math.max(out.get(v) || 0, out.size && out.has(term) ? 0.35 : 0.7));
  }
  if (!out.size && raw.length >= 4) {
    const max = raw.length >= 8 ? 2 : 1;
    for (const v of index.vocab) if (v[0] === term[0] && editDistanceWithin(term, v, max)) out.set(v, 0.65);
  }
  if (!out.size) {
    // "mamba3" is written "Mamba-3" in the text.
    const parts = raw.split(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).map(stem).filter((p) => index.postings.has(p));
    parts.forEach((p) => out.set(p, 0.9));
  }
  return out;
}

export function parseQuery(index, query) {
  const words = normalize(query).split(' ').filter(Boolean);
  const kept = words.filter((w) => !STOP.has(w));
  const used = kept.length ? kept : words;
  const groups = used.map((raw, i) => ({ raw, terms: expand(index, raw, i === used.length - 1) }));
  // An acronym in the query also looks for its expansion, and the other way round.
  const stems = used.map(stem);
  const text = ` ${stems.join(' ')} `;
  for (const group of index.synonyms) {
    const present = group.filter((phrase) => phrase.length && text.includes(` ${phrase.join(' ')} `));
    if (!present.length) continue;
    for (const phrase of group) {
      if (present.includes(phrase)) continue;
      const anchor = groups.find((g) => present.some((p) => p.includes(stem(g.raw))));
      if (!anchor) continue;
      for (const term of phrase) if (index.postings.has(term) && !anchor.terms.has(term)) anchor.terms.set(term, 0.45 / phrase.length + 0.2);
    }
  }
  return groups.filter((g) => g.terms.size);
}

export function search(index, query, { limit = 8 } = {}) {
  const groups = parseQuery(index, query);
  if (!groups.length) return [];
  const N = index.docs.length;
  const scores = new Map(); // doc -> { score, matched:Set(groupIndex), terms:Set }
  groups.forEach((group, g) => {
    // One query word, however many index words stand for it: the best of them counts per passage.
    const perDoc = new Map();
    for (const [term, weight] of group.terms) {
      const byDoc = index.postings.get(term);
      const idf = Math.log(1 + (N - byDoc.size + 0.5) / (byDoc.size + 0.5));
      for (const [d, tf] of byDoc) {
        let f = 0;
        for (const field of Object.keys(FIELDS)) {
          if (!tf[field]) continue;
          const { w, b } = FIELDS[field];
          f += (w * tf[field]) / (1 - b + (b * index.lengths[field][d]) / index.avg[field]);
        }
        const s = weight * idf * ((f * (K1 + 1)) / (f + K1));
        const cur = perDoc.get(d);
        if (!cur || s > cur.s) perDoc.set(d, { s, term });
      }
    }
    for (const [d, { s, term }] of perDoc) {
      let e = scores.get(d);
      if (!e) scores.set(d, (e = { score: 0, matched: new Set(), terms: [] }));
      e.score += s;
      e.matched.add(g);
      e.terms.push(term);
    }
  });

  const hits = [];
  for (const [d, e] of scores) {
    // A passage with all the words of the query beats one that repeats a single word.
    let score = e.score * (e.matched.size / groups.length) ** 1.6;
    // Words close together, in the passage itself, count for more.
    if (e.terms.length > 1) {
      const lists = e.terms.map((t) => index.positions[d].get(t)).filter(Boolean);
      if (lists.length > 1) {
        const span = smallestWindow(lists);
        score *= 1 + 0.6 * Math.min(1, lists.length / span);
      }
    }
    if (LIST_SECTION.test(index.docs[d].sectionTitle || '')) score *= 0.55;
    hits.push({ doc: index.docs[d], d, score, terms: e.terms, coverage: e.matched.size / groups.length });
  }
  hits.sort((a, b) => b.score - a.score);

  // By section: its best passage, plus a share of the others.
  const bySection = new Map();
  for (const hit of hits) {
    let s = bySection.get(hit.doc.sectionId);
    if (!s) bySection.set(hit.doc.sectionId, (s = { sectionId: hit.doc.sectionId, pageId: hit.doc.pageId, score: 0, coverage: 0, hits: [] }));
    s.coverage = Math.max(s.coverage, hit.coverage);
    s.score += s.hits.length ? 0.25 * hit.score : hit.score;
    if (s.hits.length < 3) s.hits.push(hit);
  }
  return [...bySection.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

// Whether a query is worth a search by meaning on top of the search by words.
// A few known words that one passage holds together are an exact request: the
// words are the answer. A sentence, a word the site never uses, or words no
// passage has together are a description of something: meaning can help.
export function needsMeaning(index, query, results) {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return false;
  if (!results.length) return true;
  if (words.length >= 4) return true;
  const content = words.filter((w) => !STOP.has(w));
  if (content.some((w) => !index.postings.has(stem(w)))) return true;
  return results[0].coverage < 1;
}

// Two ranked lists of section ids into one, by reciprocal rank.
export function fuse(lists, limit = 8) {
  const score = new Map();
  for (const list of lists) list.forEach((id, rank) => score.set(id, (score.get(id) || 0) + 1 / (10 + rank)));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map((entry) => entry[0]);
}

// The part of a passage to show: the stretch that holds most of the words found.
export function excerpt(text, queryStems, length = 260) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= length) return clean;
  const wanted = new Set(queryStems);
  const marks = [];
  const re = /[A-Za-z0-9\u00C0-\u024F]+/g;
  let m;
  while ((m = re.exec(clean))) if (wanted.has(stem(normalize(m[0])))) marks.push(m.index);
  if (!marks.length) return `${clean.slice(0, length).replace(/\s+\S*$/, '')}…`;
  let best = 0;
  let bestCount = 0;
  for (let i = 0; i < marks.length; i += 1) {
    let count = 0;
    for (let j = i; j < marks.length && marks[j] - marks[i] < length - 60; j += 1) count += 1;
    if (count > bestCount) { bestCount = count; best = marks[i]; }
  }
  let start = Math.max(0, best - 50);
  const cut = clean.lastIndexOf('. ', start + 40);
  if (cut >= start - 80 && cut > 0 && cut < best) start = cut + 2;
  else if (start > 0) start = clean.indexOf(' ', start) + 1;
  const end = Math.min(clean.length, start + length);
  return `${start > 0 ? '… ' : ''}${clean.slice(start, end).replace(/\s+\S*$/, '')}${end < clean.length ? '…' : ''}`;
}

// Length of the shortest run of the passage that holds one occurrence of every list.
function smallestWindow(lists) {
  const all = [];
  lists.forEach((list, k) => list.forEach((p) => all.push([p, k])));
  all.sort((a, b) => a[0] - b[0]);
  const count = new Array(lists.length).fill(0);
  let have = 0;
  let best = Infinity;
  let left = 0;
  for (let right = 0; right < all.length; right += 1) {
    if (count[all[right][1]]++ === 0) have += 1;
    while (have === lists.length) {
      best = Math.min(best, all[right][0] - all[left][0] + 1);
      if (--count[all[left][1]] === 0) have -= 1;
      left += 1;
    }
  }
  return best;
}
