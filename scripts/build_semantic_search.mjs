import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import { AutoModel, AutoTokenizer, env } from '@huggingface/transformers';
import { createQuantizer, flattenEmbeddings } from '@zlaabsi/turboquant-wasm';

const DEFAULT_INPUT = 'public/index.json';
const DEFAULT_OUTPUT = 'static/semantic-search';
const MODEL_ID = 'onnx-community/embeddinggemma-300m-ONNX';
const MODEL_DTYPE = 'q4';
const MODEL_FILE_NAME = 'model_no_gather';
const TRANSFORMERS_VERSION = '4.0.1';
const EMBEDDING_DIM = 768;
const QUANT_BITS = 4;
const MAX_CHUNK_CHARS = 900;
const OVERLAP_SENTENCES = 1;
const BATCH_SIZE = 8;
const QUERY_PREFIX = 'task: search result | query: ';
const DOCUMENT_PREFIX = 'title: ';
// Embeddings are kept between builds, keyed by the text embedded and the model
// that embedded it, so a build only runs the model on chunks that changed. The
// downloaded model lives in the same directory. CI restores it with actions/cache.
const CACHE_DIR = process.env.SEMANTIC_SEARCH_CACHE || '.cache/semantic-search';
const CACHE_FILE = 'embeddings.json';
const MODEL_KEY = [MODEL_ID, MODEL_DTYPE, MODEL_FILE_NAME, TRANSFORMERS_VERSION, EMBEDDING_DIM].join('|');

const HTML_ENTITIES = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
  ['&rsquo;', "'"],
  ['&lsquo;', "'"],
  ['&ldquo;', '"'],
  ['&rdquo;', '"'],
  ['&ndash;', '-'],
  ['&mdash;', '-'],
  ['&nbsp;', ' '],
  ['&hellip;', '...'],
]);

function decodeHtml(text) {
  return String(text || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z0-9]+);/g, (entity, body) => {
    if (HTML_ENTITIES.has(entity)) return HTML_ENTITIES.get(entity);
    if (body.startsWith('#x') || body.startsWith('#X')) {
      return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    }
    if (body.startsWith('#')) {
      return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    }
    return entity;
  });
}

function cleanText(text) {
  return decodeHtml(text)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlToText(html) {
  return decodeHtml(
    String(html || '')
      .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|section|article|li|ul|ol|blockquote|pre|code|figure|figcaption|tr|td|th|h[1-6])>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function inferKind(url) {
  let pathname = '/';
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url;
  }
  if (pathname.startsWith('/posts/')) return 'Post';
  if (pathname.startsWith('/projects/')) return 'Projects';
  if (pathname.startsWith('/about/')) return 'About';
  return 'Page';
}

function trimSnippet(text, maxLength = 240) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength).trimEnd()}...`;
}

function formatQueryForEmbedding(query) {
  return `${QUERY_PREFIX}${String(query || '').trim()}`;
}

function formatDocumentForEmbedding({ title, text }) {
  const safeTitle = cleanText(title) || 'none';
  const safeText = cleanText(text);
  return `${DOCUMENT_PREFIX}${safeTitle} | text: ${safeText}`;
}

function splitIntoSentences(text) {
  if (!text) return [];
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function chunkPage(page) {
  const contextPrefix = [page.title, page.summary].filter(Boolean).join('. ').trim();
  const content = cleanText(page.content);
  const sentences = splitIntoSentences(content);

  if (!sentences.length) {
    return [
      {
        canonicalUrl: page.url,
        url: page.url,
        title: page.title,
        summary: page.summary,
        snippet: trimSnippet(contextPrefix || content || page.title),
        searchText: [page.title, page.summary].filter(Boolean).join(' '),
        kind: page.kind,
        embedText: [contextPrefix, content].filter(Boolean).join(' ').trim() || page.title,
      },
    ];
  }

  const chunks = [];
  let current = [];
  let currentLength = 0;

  for (const sentence of sentences) {
    const nextLength = currentLength + sentence.length + (current.length ? 1 : 0);
    if (current.length && nextLength > MAX_CHUNK_CHARS) {
      chunks.push(current.join(' '));
      current = current.slice(-OVERLAP_SENTENCES);
      currentLength = current.join(' ').length;
    }
    current.push(sentence);
    currentLength = current.join(' ').length;
  }

  if (current.length) {
    chunks.push(current.join(' '));
  }

  return chunks.map((chunk) => ({
    canonicalUrl: page.url,
    url: page.url,
    title: page.title,
    summary: page.summary,
    sectionTitle: '',
    snippet: trimSnippet(chunk),
    searchText: [page.title, page.summary, trimSnippet(chunk, 160)].filter(Boolean).join(' '),
    kind: page.kind,
    embedText: [contextPrefix, chunk].filter(Boolean).join(' ').trim(),
  }));
}

function splitTextIntoChunks(text) {
  const sentences = splitIntoSentences(text);
  if (!sentences.length) {
    return text ? [text] : [];
  }

  const chunks = [];
  let current = [];
  let currentLength = 0;

  for (const sentence of sentences) {
    const nextLength = currentLength + sentence.length + (current.length ? 1 : 0);
    if (current.length && nextLength > MAX_CHUNK_CHARS) {
      chunks.push(current.join(' '));
      current = current.slice(-OVERLAP_SENTENCES);
      currentLength = current.join(' ').length;
    }
    current.push(sentence);
    currentLength = current.join(' ').length;
  }

  if (current.length) {
    chunks.push(current.join(' '));
  }

  return chunks;
}

function publicHtmlPathForUrl(url, publicRoot) {
  const pathname = new URL(url).pathname;
  if (pathname === '/' || !pathname) {
    return path.join(publicRoot, 'index.html');
  }

  const cleanPath = pathname.replace(/^\/|\/$/g, '');
  return path.join(publicRoot, cleanPath, 'index.html');
}

// Page furniture that is not reading matter: scripts, styles and the share controls.
function stripNonContent(html) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<nav class=(?:"share-links|share-links)[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<details class=(?:"share-top"|share-top)[\s\S]*?<\/details>/gi, ' ');
}

function extractPostContentHtml(rawHtml) {
  const html = stripNonContent(rawHtml);
  const startMatch = /<div class=(?:"post-content"|post-content)[^>]*>/i.exec(html);
  if (!startMatch || startMatch.index === undefined) {
    // Pages without a post body (the explorables): keep the article only, so the
    // last section does not run on into the site footer and its scripts.
    const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
    return article ? article[1] : html;
  }

  const contentStart = startMatch.index + startMatch[0].length;
  const footerMatch = /<footer class=(?:"post-footer"|post-footer)\b/i.exec(html.slice(contentStart));
  if (!footerMatch || footerMatch.index === undefined) {
    return html.slice(contentStart);
  }

  return html.slice(contentStart, contentStart + footerMatch.index);
}

function extractSectionsFromHtml(html, page) {
  const contentHtml = extractPostContentHtml(html);
  const headingRegex = /<h([2-6])\s+id=(?:"([^"]+)"|([^ >]+))[^>]*>([\s\S]*?)<\/h\1>/gi;
  const headings = [];

  let match;
  while ((match = headingRegex.exec(contentHtml))) {
    const id = match[2] || match[3] || '';
    const title = htmlToText(
      match[4].replace(/<a[^>]*class=(?:"anchor"|anchor)[\s\S]*?<\/a>/gi, ' ')
    );

    if (!title) continue;
    headings.push({
      id,
      title,
      start: match.index,
      end: headingRegex.lastIndex,
    });
  }

  const sections = [];
  const introText = htmlToText(contentHtml.slice(0, headings[0]?.start ?? contentHtml.length));
  if (introText) {
    sections.push({
      url: page.url,
      sectionTitle: '',
      text: introText,
    });
  }

  for (let index = 0; index < headings.length; index += 1) {
    const current = headings[index];
    const next = headings[index + 1];
    const sectionHtml = contentHtml.slice(current.end, next?.start ?? contentHtml.length);
    const sectionText = htmlToText(sectionHtml) || current.title;
    sections.push({
      url: current.id ? `${page.url}#${current.id}` : page.url,
      sectionTitle: current.title,
      text: sectionText,
    });
  }

  return sections;
}

function fallbackSectionsFromPage(page) {
  const content = cleanText(page.content);
  return [
    {
      url: page.url,
      sectionTitle: '',
      text: content || [page.title, page.summary].filter(Boolean).join('. '),
    },
  ];
}

async function extractSectionsForPage(page, publicRoot) {
  try {
    const html = await fs.readFile(publicHtmlPathForUrl(page.url, publicRoot), 'utf8');
    const sections = extractSectionsFromHtml(html, page);
    return sections.length ? sections : fallbackSectionsFromPage(page);
  } catch {
    return fallbackSectionsFromPage(page);
  }
}

async function buildGraph(pages, publicRoot) {
  const graph = {
    pages: [],
    sections: [],
    chunks: [],
  };

  for (const page of pages) {
    const pageId = graph.pages.length;
    const pageNode = {
      id: pageId,
      url: page.url,
      title: page.title,
      summary: page.summary,
      kind: page.kind,
      sectionIds: [],
    };
    graph.pages.push(pageNode);

    const sections = await extractSectionsForPage(page, publicRoot);

    for (const rawSection of sections) {
      const sectionId = graph.sections.length;
      const sectionNode = {
        id: sectionId,
        pageId,
        url: rawSection.url,
        title: rawSection.sectionTitle || '',
        isIntro: !rawSection.sectionTitle,
        chunkIds: [],
      };
      graph.sections.push(sectionNode);
      pageNode.sectionIds.push(sectionId);

      const contextPrefix = [page.title, sectionNode.title, page.summary].filter(Boolean).join('. ').trim();
      const text = cleanText(rawSection.text);
      const rawChunks = splitTextIntoChunks(text);
      const chunkTexts = rawChunks.length ? rawChunks : [contextPrefix || page.title];
      const documentTitle = cleanText(sectionNode.title ? `${page.title} - ${sectionNode.title}` : page.title);

      let previousChunkId = null;

      chunkTexts.forEach((chunkText, chunkIndex) => {
        const chunkId = graph.chunks.length;
        const snippet = trimSnippet(chunkText || contextPrefix || page.title);

        const chunkNode = {
          id: chunkId,
          pageId,
          sectionId,
          url: sectionNode.url,
          snippet,
          text: chunkText || '',
          searchText: [page.title, sectionNode.title, page.summary, trimSnippet(chunkText || snippet, 180)].filter(Boolean).join(' '),
          chunkIndex,
          prevChunkId: previousChunkId,
          nextChunkId: null,
          embedText: formatDocumentForEmbedding({
            title: documentTitle,
            text: [page.summary, sectionNode.title, chunkText].filter(Boolean).join(' ').trim() || page.title,
          }),
        };

        if (previousChunkId !== null) {
          graph.chunks[previousChunkId].nextChunkId = chunkId;
        }

        graph.chunks.push(chunkNode);
        sectionNode.chunkIds.push(chunkId);
        previousChunkId = chunkId;
      });
    }
  }

  return graph;
}

function tensorToRows(tensor) {
  const [batch, dim] = tensor.dims;
  const rows = [];
  for (let row = 0; row < batch; row += 1) {
    const start = row * dim;
    rows.push(Array.from(tensor.data.slice(start, start + dim)));
  }
  return rows;
}

async function loadEmbeddingGemma() {
  env.allowLocalModels = false;
  env.cacheDir = path.join(CACHE_DIR, 'model');

  const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID);
  const model = await AutoModel.from_pretrained(MODEL_ID, {
    dtype: MODEL_DTYPE,
    model_file_name: MODEL_FILE_NAME,
  });

  return { tokenizer, model };
}

async function embedTexts(texts, embedder) {
  const inputs = embedder.tokenizer(texts, { padding: true, truncation: true });
  const { sentence_embedding } = await embedder.model(inputs);
  return tensorToRows(sentence_embedding);
}

function chunkKey(text) {
  return crypto.createHash('sha256').update(`${MODEL_KEY}\n${text}`).digest('hex');
}

async function readEmbeddingCache() {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(CACHE_DIR, CACHE_FILE), 'utf8'));
    if (raw.model !== MODEL_KEY) return new Map();
    return new Map(Object.entries(raw.rows));
  } catch {
    return new Map(); // no cache yet, or an unreadable one: embed everything
  }
}

// Only the rows this build used are written back, so the cache never grows past the site.
async function writeEmbeddingCache(keys, embeddings) {
  const rows = {};
  keys.forEach((key, i) => {
    rows[key] = Buffer.from(new Float32Array(embeddings[i]).buffer).toString('base64');
  });
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.writeFile(path.join(CACHE_DIR, CACHE_FILE), JSON.stringify({ model: MODEL_KEY, rows }));
}

function decodeRow(encoded) {
  const bytes = Buffer.from(encoded, 'base64');
  return Array.from(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4));
}

function parseArgs() {
  const [inputPath = DEFAULT_INPUT, outputDir = DEFAULT_OUTPUT] = process.argv.slice(2);
  return { inputPath, outputDir };
}

async function readPublishedPages(inputPath) {
  const raw = JSON.parse(await fs.readFile(inputPath, 'utf8'));
  if (!Array.isArray(raw) || !raw.length) {
    throw new Error(`No searchable pages found in ${inputPath}`);
  }

  return raw
    .filter((entry) => entry?.title && entry?.permalink)
    .map((entry) => ({
      title: cleanText(entry.title),
      summary: cleanText(entry.summary),
      content: cleanText(entry.content),
      url: entry.permalink,
      kind: inferKind(entry.permalink),
    }));
}

async function buildSearchArtifacts(inputPath, outputDir) {
  const pages = await readPublishedPages(inputPath);
  const publicRoot = path.resolve(path.dirname(inputPath));
  const graph = await buildGraph(pages, publicRoot);
  if (!graph.chunks.length) {
    throw new Error(`No semantic chunks produced from ${inputPath}`);
  }

  const keys = graph.chunks.map((chunk) => chunkKey(chunk.embedText));
  const cache = await readEmbeddingCache();
  const embeddings = keys.map((key) => (cache.has(key) ? decodeRow(cache.get(key)) : null));
  // Shortest first: a batch is padded to its longest text, so mixing lengths wastes most of the work.
  const missing = embeddings
    .map((row, i) => (row ? -1 : i))
    .filter((i) => i >= 0)
    .sort((a, b) => graph.chunks[a].embedText.length - graph.chunks[b].embedText.length);

  console.log(`${graph.chunks.length} chunks from ${pages.length} published pages: ${graph.chunks.length - missing.length} from the cache, ${missing.length} to embed.`);

  if (missing.length) {
    const embedder = await loadEmbeddingGemma();
    for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
      const batch = missing.slice(offset, offset + BATCH_SIZE);
      const batchRows = await embedTexts(batch.map((i) => graph.chunks[i].embedText), embedder);
      batch.forEach((i, k) => {
        embeddings[i] = batchRows[k];
      });
      console.log(`Embedded ${Math.min(offset + batch.length, missing.length)}/${missing.length}`);
    }
    await writeEmbeddingCache(keys, embeddings);
  }

  const quantizer = await createQuantizer({ dim: EMBEDDING_DIM, bits: QUANT_BITS });
  const flat = flattenEmbeddings(embeddings);
  const index = quantizer.buildIndex(flat, embeddings.length);

  await fs.mkdir(outputDir, { recursive: true });

  // For the comparison of rankers only: the full text of every chunk and the key of its embedding.
  if (process.env.SEARCH_DUMP) {
    await fs.writeFile(
      process.env.SEARCH_DUMP,
      JSON.stringify({
        pages: graph.pages,
        sections: graph.sections,
        chunks: graph.chunks.map((chunk, i) => ({ id: chunk.id, pageId: chunk.pageId, sectionId: chunk.sectionId, text: chunk.text, key: keys[i] })),
      })
    );
  }

  await fs.writeFile(path.join(outputDir, 'search.index.bin'), Buffer.from(index.save()));
  await fs.writeFile(
    path.join(outputDir, 'search.meta.json'),
    JSON.stringify(
      {
        pages: graph.pages,
        sections: graph.sections,
        // The full text of each passage goes with it: the search by words runs on it.
        chunks: graph.chunks.map(({ embedText, searchText, ...meta }) => meta),
      },
      null,
      2
    )
  );
  await fs.writeFile(
    path.join(outputDir, 'search.version.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        pages: pages.length,
        sections: graph.sections.length,
        chunks: graph.chunks.length,
        model: MODEL_ID,
        dtype: MODEL_DTYPE,
        modelFileName: MODEL_FILE_NAME,
        transformersVersion: TRANSFORMERS_VERSION,
        dim: EMBEDDING_DIM,
        bits: QUANT_BITS,
      },
      null,
      2
    )
  );

  index.free();
  quantizer.free();

  console.log(`Semantic search artifacts written to ${outputDir}`);
}

const { inputPath, outputDir } = parseArgs();
await buildSearchArtifacts(inputPath, outputDir);
