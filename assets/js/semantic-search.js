import { buildIndex, search, needsMeaning, fuse, excerpt, tokenize } from './lexical-search.mjs';

import * as params from '@params';

const root = document.querySelector('[data-semantic-search]');

if (root) {
  /** Strip LaTeX markup from text for clean display in search results. */
  function stripLatex(text) {
    if (!text) return text;
    return text
      .replace(/\$\$[^$]*\$\$/g, '')
      .replace(/\$([^$]+)\$/g, (_, inner) => {
        return inner
          .replace(/\\(?:text|mathrm|textbf|mathbf|mathbb|operatorname)\{([^}]*)\}/g, '$1')
          .replace(/\\[lr]Vert\b/g, '‖').replace(/\\[lr]angle\b/g, '')
          .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '$1/$2')
          .replace(/\\sqrt\{([^}]*)\}/g, 'sqrt($1)')
          .replace(/\\(log|exp|min|max|arg|sup|inf|cos|sin|tan)\b/g, '$1')
          .replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1')
          .replace(/\\[a-zA-Z]+/g, '')
          .replace(/[{}]/g, '').replace(/_/g, '').replace(/\^/g, '')
          .replace(/\s+/g, ' ').trim();
      })
      .replace(/\s{2,}/g, ' ').trim();
  }
  const input = document.getElementById('semanticSearchInput');
  const form = document.getElementById('semanticSearchForm');
  const resultsNode = document.getElementById('semanticSearchResults');
  const statusNode = document.getElementById('semanticSearchStatus');
  const statsNode = document.getElementById('semanticSearchStats');
  const emptyNode = document.getElementById('semanticSearchEmpty');
  const suggestionButtons = Array.from(document.querySelectorAll('[data-semantic-query]'));

  const state = {
    graph: null,
    pages: [],
    sections: [],
    chunks: [],
    pagesById: new Map(),
    sectionsById: new Map(),
    chunksById: new Map(),
    version: null,
    quantizer: null,
    index: null,
    embedder: null,
    embedderPromise: null,
    assetPromise: null,
    searchToken: 0,
    semanticEnabled: true,
    lexical: null,
    semanticPromise: null,
    ready: false,
  };

  let turboQuantRuntimePromise = null;

  function setStatus(text, tone) {
    statusNode.textContent = text;
    statusNode.dataset.tone = tone || 'default';
  }

  function setStats(text) {
    statsNode.textContent = text || '';
  }

  async function loadTurboQuantRuntime() {
    if (turboQuantRuntimePromise) return turboQuantRuntimePromise;

    turboQuantRuntimePromise = (async () => {
      const glueUrl = `https://cdn.jsdelivr.net/npm/@zlaabsi/turboquant-wasm@${params.turboquantVersion}/pkg-bundler/turboquant_wasm_bg.js`;
      const wasmUrl = `https://cdn.jsdelivr.net/npm/@zlaabsi/turboquant-wasm@${params.turboquantVersion}/pkg-bundler/turboquant_wasm_bg.wasm`;

      const glue = await import(glueUrl);
      const imports = { './turboquant_wasm_bg.js': glue };
      const response = await fetch(wasmUrl);

      let instantiated;
      try {
        instantiated = await WebAssembly.instantiateStreaming(response, imports);
      } catch {
        const bytes = await response.arrayBuffer();
        instantiated = await WebAssembly.instantiate(bytes, imports);
      }

      glue.__wbg_set_wasm(instantiated.instance.exports);

      class Quantizer {
        constructor(inner, dim, bits) {
          this.inner = inner;
          this.dim = dim;
          this.bits = bits;
        }

        free() {
          this.inner.free();
        }
      }

      class SearchIndex {
        constructor(inner, quantizer) {
          this.inner = inner;
          this.quantizer = quantizer;
        }

        static load(data, quantizer) {
          return new SearchIndex(glue.CompressedIndex.load(data), quantizer);
        }

        search(query, k = 10) {
          return Array.from(this.inner.search(this.quantizer.inner, query, k));
        }

        free() {
          this.inner.free();
        }
      }

      return {
        async createQuantizer({ dim, bits = 4, seed = 42n }) {
          return new Quantizer(new glue.TurboQuantizer(dim, bits, BigInt(seed)), dim, bits);
        },
        Index: SearchIndex,
      };
    })();

    return turboQuantRuntimePromise;
  }

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function relativeUrl(value) {
    try {
      const url = new URL(value);
      return `${url.pathname}${url.hash}`;
    } catch {
      return value;
    }
  }

  function resultKey(doc) {
    return doc.url || doc.canonicalUrl || '';
  }

  function trimText(value, maxLength = 320) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength).trimEnd()}...`;
  }

  function legacyMetaToGraph(meta) {
    const pages = [];
    const sections = [];
    const chunks = [];
    const pageByUrl = new Map();
    const sectionByUrl = new Map();

    for (const entry of meta) {
      const canonicalUrl = entry.canonicalUrl || entry.url;
      let page = pageByUrl.get(canonicalUrl);
      if (!page) {
        page = {
          id: pages.length,
          url: canonicalUrl,
          title: entry.title,
          summary: entry.summary,
          kind: entry.kind,
          sectionIds: [],
        };
        pages.push(page);
        pageByUrl.set(canonicalUrl, page);
      }

      let section = sectionByUrl.get(entry.url);
      if (!section) {
        section = {
          id: sections.length,
          pageId: page.id,
          url: entry.url,
          title: entry.sectionTitle || '',
          isIntro: !entry.sectionTitle,
          chunkIds: [],
        };
        sections.push(section);
        sectionByUrl.set(entry.url, section);
        page.sectionIds.push(section.id);
      }

      const chunk = {
        id: chunks.length,
        pageId: page.id,
        sectionId: section.id,
        url: entry.url,
        snippet: entry.snippet,
        searchText: entry.searchText,
        chunkIndex: section.chunkIds.length,
        prevChunkId: section.chunkIds.length ? section.chunkIds[section.chunkIds.length - 1] : null,
        nextChunkId: null,
      };

      if (chunk.prevChunkId !== null) {
        chunks[chunk.prevChunkId].nextChunkId = chunk.id;
      }

      chunks.push(chunk);
      section.chunkIds.push(chunk.id);
    }

    return { pages, sections, chunks };
  }

  function ingestGraph(rawMeta) {
    const graph = Array.isArray(rawMeta) ? legacyMetaToGraph(rawMeta) : rawMeta;
    const pages = Array.isArray(graph.pages) ? graph.pages : [];
    const sections = Array.isArray(graph.sections) ? graph.sections : [];
    const chunks = Array.isArray(graph.chunks) ? graph.chunks : [];

    state.graph = graph;
    state.pages = pages;
    state.sections = sections;
    state.chunks = chunks;
    state.pagesById = new Map(pages.map((page) => [page.id, page]));
    state.sectionsById = new Map(sections.map((section) => [section.id, section]));
    state.chunksById = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  }

  function pageForSection(section) {
    return state.pagesById.get(section.pageId);
  }

  function sectionForChunk(chunk) {
    return state.sectionsById.get(chunk.sectionId);
  }

  function rememberChunk(entry, chunkId, score) {
    if (chunkId === null || chunkId === undefined) return;
    const existing = entry.chunkHits.find((item) => item.chunkId === chunkId);
    if (existing) {
      existing.score = Math.max(existing.score, score);
    } else {
      entry.chunkHits.push({ chunkId, score });
    }
    entry.chunkHits.sort((a, b) => b.score - a.score);
    if (entry.chunkHits.length > 4) entry.chunkHits.length = 4;
  }

  function renderEmpty(message) {
    resultsNode.innerHTML = '';
    emptyNode.hidden = false;
    emptyNode.textContent = message;
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  // The passage shown under a section: cleaned of the joins between chunks,
  // with the words of the query in bold.
  function passageHtml(text, query) {
    const clean = stripLatex(text)
      // A passage cut inside a formula leaves markup stripLatex cannot pair up: drop those words.
      .replace(/\S*[\\$]\S*/g, ' ')
      .replace(/(\s*\.\.\.\s*)+/g, ' … ')
      .replace(/\s+/g, ' ')
      .replace(/\s*…\s*$/, '')
      .trim();
    let html = escapeHtml(clean ? `${clean}…` : '');
    const words = tokensForQuery(query).filter((word) => word.length > 2);
    if (words.length) {
      const pattern = new RegExp(`\\b(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
      html = html.replace(pattern, '<b>$1</b>');
    }
    return html;
  }

  // Results are grouped by page, as in the lists of the blog: the page once,
  // then the sections of it that matched, each with its passage.
  function renderResults(results, query) {
    if (!results.length) {
      renderEmpty(`No result for "${query}".`);
      return;
    }

    emptyNode.hidden = true;
    resultsNode.innerHTML = '';

    const groups = new Map();
    for (const result of results) {
      const key = result.canonicalUrl || result.url;
      if (!groups.has(key)) groups.set(key, { title: result.title, url: key, kind: result.kind, hits: [] });
      groups.get(key).hits.push(result);
    }

    for (const group of groups.values()) {
      const item = document.createElement('li');
      item.className = 'search-group';

      const heading = document.createElement('h2');
      heading.className = 'search-group__title';
      const pageLink = document.createElement('a');
      pageLink.href = relativeUrl(group.url);
      pageLink.textContent = stripLatex(group.title);
      heading.appendChild(pageLink);
      item.appendChild(heading);

      const meta = document.createElement('p');
      meta.className = 'search-group__meta';
      const kind = group.kind ? `${group.kind.charAt(0).toUpperCase()}${group.kind.slice(1)}` : 'Page';
      meta.textContent = `${kind} · ${group.hits.length} ${group.hits.length === 1 ? 'passage' : 'passages'}`;
      item.appendChild(meta);

      const hits = document.createElement('ul');
      hits.className = 'search-hits';
      for (const hit of group.hits) {
        const row = document.createElement('li');
        const link = document.createElement('a');
        link.className = 'search-hit';
        link.href = relativeUrl(hit.url || hit.canonicalUrl);
        if (hit.sectionTitle) {
          const title = document.createElement('span');
          title.className = 'search-hit__title';
          title.textContent = stripLatex(hit.sectionTitle);
          link.appendChild(title);
        }
        const text = document.createElement('span');
        text.className = 'search-hit__text';
        text.innerHTML = passageHtml(hit.snippet || hit.summary || '', query);
        link.appendChild(text);
        row.appendChild(link);
        hits.appendChild(row);
      }
      item.appendChild(hits);
      resultsNode.appendChild(item);
    }
  }

  function tokensForQuery(query) {
    return normalizeText(query)
      .split(' ')
      .filter((token) => token.length > 1);
  }

  // Acronyms and their expansions, from the glossaries of the articles.
  function synonymGroups() {
    const node = document.getElementById('searchGlossary');
    if (!node) return [];
    let data = {};
    try {
      data = JSON.parse(node.textContent || '{}') || {};
    } catch {
      return [];
    }
    const groups = [];
    for (const terms of Object.values(data)) {
      for (const term of terms || []) {
        const phrases = [term.term];
        for (const pattern of term.patterns || []) {
          const plain = pattern
            .replace(/\(\?:[^)]*\)\??/g, '')
            .replace(/\[- \]/g, ' ')
            .replace(/\[[^\]]*\]/g, '')
            .replace(/[?*+\\()|]/g, '')
            .trim();
          if (plain && !phrases.some((p) => p.toLowerCase() === plain.toLowerCase())) phrases.push(plain);
        }
        if (phrases.length > 1) groups.push(phrases);
      }
    }
    return groups;
  }

  // Search by words: instant, on the full text of every passage, with no model.
  function rankLexical(query) {
    return search(state.lexical, query, { limit: 12 }).map((hit) => ({
      section: state.sectionsById.get(hit.sectionId),
      page: state.pagesById.get(hit.pageId),
      coverage: hit.coverage,
      sectionId: hit.sectionId,
      chunkId: hit.hits[0].doc.id,
    }));
  }

  // The text of the site, and the index of its words. Enough to answer.
  async function loadAssets() {
    if (state.assetPromise) return state.assetPromise;

    state.assetPromise = (async () => {
      setStatus('Loading the index...', 'loading');
      const [version, meta] = await Promise.all([
        fetch(params.semanticVersionUrl).then((response) => response.json()),
        fetch(params.semanticMetaUrl).then((response) => response.json()),
      ]);
      state.version = version;
      ingestGraph(meta);
      state.lexical = buildIndex(
        state.chunks.map((chunk) => {
          const section = sectionForChunk(chunk);
          const page = section ? pageForSection(section) : null;
          return {
            id: chunk.id,
            sectionId: chunk.sectionId,
            pageId: chunk.pageId,
            text: chunk.text || chunk.snippet || '',
            sectionTitle: stripLatex(section?.title || ''),
            pageTitle: page?.title || '',
          };
        }),
        synonymGroups()
      );
      state.ready = true;
      setStatus('Ready.', 'ready');
      return state;
    })().catch((error) => {
      setStatus('The search index failed to load.', 'error');
      throw error;
    });

    return state.assetPromise;
  }

  // The embeddings of the passages. Fetched only when a query calls for a search by meaning.
  async function loadSemanticIndex() {
    if (state.semanticPromise) return state.semanticPromise;

    state.semanticPromise = (async () => {
      const [bytes, runtime] = await Promise.all([
        fetch(params.semanticIndexUrl).then((response) => response.arrayBuffer()),
        loadTurboQuantRuntime(),
      ]);
      const quantizer = await runtime.createQuantizer({ dim: state.version.dim, bits: state.version.bits });
      state.quantizer = quantizer;
      state.index = runtime.Index.load(new Uint8Array(bytes), quantizer);
      return state.index;
    })().catch((error) => {
      state.semanticEnabled = false;
      throw error;
    });

    return state.semanticPromise;
  }

  async function loadEmbedder(options = {}) {
    const { announce = true } = options;
    if (state.embedder) return state.embedder;
    if (state.embedderPromise) return state.embedderPromise;

    state.embedderPromise = (async () => {
      if (announce) {
        setStatus('Loading EmbeddingGemma q4 in your browser...', 'loading');
      }

      const moduleUrl = `https://cdn.jsdelivr.net/npm/@huggingface/transformers@${params.transformersVersion}`;
      const { AutoTokenizer, AutoModel, env } = await import(moduleUrl);
      env.allowLocalModels = false;

      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(params.embeddingModel),
        AutoModel.from_pretrained(params.embeddingModel, {
          dtype: params.embeddingModelDtype || 'q4',
          model_file_name: params.embeddingModelFileName || null,
        }),
      ]);

      state.embedder = { tokenizer, model };
      if (announce) {
        setStatus('Embedding model ready.', 'ready');
      }
      return state.embedder;
    })().catch((error) => {
      state.semanticEnabled = false;
      if (announce) {
        setStatus('Semantic model failed to load. Keyword fallback only.', 'error');
      }
      throw error;
    });

    return state.embedderPromise;
  }

  async function rankSemantic(query, token) {
    if (!state.semanticEnabled) return [];

    await loadSemanticIndex();
    const embedder = await loadEmbedder({ announce: false });
    if (token !== state.searchToken) return [];

    const inputs = embedder.tokenizer(
      [`${params.embeddingQueryPrefix || 'task: search result | query: '}${query}`],
      { padding: true, truncation: true }
    );
    const { sentence_embedding } = await embedder.model(inputs);
    if (token !== state.searchToken) return [];

    const embedding = new Float32Array(sentence_embedding.data);
    const ids = state.index.search(embedding, params.semanticLimit || 12);

    const bySection = new Map();

    ids.forEach((id, rank) => {
      const chunk = state.chunksById.get(id);
      if (!chunk) return;
      const section = sectionForChunk(chunk);
      const page = section ? pageForSection(section) : null;
      if (!section || !page) return;

      let entry = bySection.get(section.id);
      if (!entry) {
        entry = {
          page,
          section,
          score: 0,
          chunkHits: [],
        };
        bySection.set(section.id, entry);
      }

      const chunkScore = 1.6 / (rank + 1);
      const weight = entry.chunkHits.length ? 0.42 : 1;
      entry.score += chunkScore * weight;
      rememberChunk(entry, chunk.id, chunkScore);
    });

    return Array.from(bySection.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, params.semanticLimit || 12);
  }

  function updateQueryInUrl(query) {
    const url = new URL(window.location.href);
    if (query) {
      url.searchParams.set('q', query);
    } else {
      url.searchParams.delete('q');
    }
    window.history.replaceState({}, '', url);
  }

  // A section to show, with the stretch of its best passage that holds the words of the query.
  function renderable(section, chunkId, query) {
    const page = pageForSection(section);
    const chunk = state.chunksById.get(chunkId) || state.chunksById.get((section.chunkIds || [])[0]);
    return {
      title: page.title,
      url: section.url,
      canonicalUrl: page.url,
      sectionTitle: section.title || '',
      kind: page.kind,
      summary: page.summary,
      snippet: excerpt(chunk?.text || chunk?.snippet || page.summary || '', tokenize(query)),
    };
  }

  // Words first, at once. Meaning on top, without being asked, when the query
  // reads as a description rather than as the words to find.
  async function executeSearch(query) {
    const trimmed = query.trim();
    const token = ++state.searchToken;

    updateQueryInUrl(trimmed);

    if (!trimmed) {
      renderEmpty('Type a concept, a topic, or a paper idea.');
      return;
    }

    await loadAssets();
    if (token !== state.searchToken) return;

    const lexical = rankLexical(trimmed);
    const show = (ids, chunkOf) => {
      const results = ids
        .map((id) => state.sectionsById.get(id))
        .filter(Boolean)
        .map((section) => renderable(section, chunkOf.get(section.id), trimmed));
      renderResults(results, trimmed);
    };
    const lexicalChunks = new Map(lexical.map((hit) => [hit.sectionId, hit.chunkId]));

    if (lexical.length) show(lexical.slice(0, params.resultLimit || 8).map((hit) => hit.sectionId), lexicalChunks);
    else renderEmpty(`Searching for "${trimmed}"...`);

    if (!state.semanticEnabled || !needsMeaning(state.lexical, trimmed, lexical)) {
      if (!lexical.length) renderEmpty(`No result for "${trimmed}".`);
      setStatus('Ready.', 'ready');
      return;
    }

    setStatus('Also searching by meaning...', 'loading');
    try {
      const semantic = await rankSemantic(trimmed, token);
      if (token !== state.searchToken) return;
      const chunkOf = new Map(semantic.map((entry) => [entry.section.id, entry.chunkHits[0]?.chunkId]));
      for (const [id, chunkId] of lexicalChunks) chunkOf.set(id, chunkId); // a passage with the words is the better one to show
      const ids = fuse([lexical.map((hit) => hit.sectionId), semantic.map((entry) => entry.section.id)], params.resultLimit || 8);
      if (ids.length) show(ids, chunkOf);
      else renderEmpty(`No result for "${trimmed}".`);
      setStatus('Ready.', 'ready');
    } catch (error) {
      if (token !== state.searchToken) return;
      // The model could not be loaded: the results by words stay.
      if (!lexical.length) renderEmpty(`No result for "${trimmed}".`);
      setStatus('Ready.', 'ready');
      console.error(error);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await executeSearch(input.value);
  });

  let inputTimer = null;
  input.addEventListener('input', () => {
    window.clearTimeout(inputTimer);
    inputTimer = window.setTimeout(() => {
      executeSearch(input.value);
    }, 180);
  });

  input.addEventListener(
    'focus',
    () => {
      loadAssets().catch(() => {});
    },
    { once: true }
  );

  for (const button of suggestionButtons) {
    button.addEventListener('click', () => {
      input.value = button.dataset.semanticQuery || '';
      executeSearch(input.value);
      input.focus();
    });
  }

  const initialQuery = new URLSearchParams(window.location.search).get('q') || '';
  if (initialQuery) {
    input.value = initialQuery;
    executeSearch(initialQuery);
  } else {
    renderEmpty('Type a concept, a topic, or a paper idea.');
    loadAssets().catch(() => {});
  }

  window.addEventListener('beforeunload', () => {
    state.index?.free?.();
    state.quantizer?.free?.();
  });
}
