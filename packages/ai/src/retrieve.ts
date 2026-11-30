import type { AiLanguage, AiRetrievalHit, Embedder } from '@remiel/contracts/ai-runtime';
import { compareId } from './gazetteer.ts';
import { dot, isVector, packVector, unpackVector } from './dense-vector.ts';
import { lexicalTokens } from './normalize.ts';
import type { AskKbPlace, DenseIndex } from './types.ts';

export type RetrievalMode = 'keywords' | 'bm25' | 'dense' | 'hybrid';
type Passage = {
  id: string;
  lang: AiLanguage;
  placeId: string;
  field: string;
  citation: AiRetrievalHit['citation'];
  text: string;
};

export function kbCitation(placeId: string, field: string): AiRetrievalHit['citation'] {
  return `kb:place:${placeId}#${field}`;
}

function passages(places: readonly AskKbPlace[]): Passage[] {
  const result: Passage[] = [];
  for (const place of places) {
    for (const [field, value] of Object.entries(place.fields)) {
      if (!value) continue;
      const citation = kbCitation(place.id, field);
      for (const lang of ['kk', 'ru', 'en'] as const) {
        const fieldText = value.text[lang]?.trim();
        if (!fieldText || value.i18n[lang]?.status === 'disputed') continue;
        const names = [...new Set([place.names[lang], ...place.aliases].filter(Boolean))];
        result.push({ id: `${citation}@${lang}`, lang, placeId: place.id, field, citation, text: `${names.join(', ')}. ${fieldText}` });
      }
    }
  }
  return result.sort((a, b) => compareId(a.id, b.id));
}

export async function buildDenseIndex(places: readonly AskKbPlace[], embedder: Embedder, signal?: AbortSignal): Promise<DenseIndex> {
  const entries: DenseIndex['entries'][number][] = [];
  const all = passages(places);
  for (let start = 0; start < all.length; start += 16) {
    signal?.throwIfAborted();
    const batch = all.slice(start, start + 16);
    const vectors = await embedder.embed(batch.map(item => item.text), 'passage', signal);
    if (vectors.length !== batch.length) throw new Error('Incomplete passage embeddings');
    for (const [index, item] of batch.entries()) {
      const vector = vectors[index];
      if (!vector || !isVector(vector, embedder.dimensions)) throw new Error(`Invalid passage embedding for ${item.id}`);
      entries.push({ id: item.id, text: item.text, vector: packVector(vector) });
    }
  }
  return { modelId: embedder.modelId, dimensions: embedder.dimensions, entries };
}

function termFrequency(terms: readonly string[]): Map<string, number> {
  const frequency = new Map<string, number>();
  for (const term of terms) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  return frequency;
}

export function createRetriever(
  places: readonly AskKbPlace[], options: {
    embedder?: Embedder; denseIndex?: DenseIndex; normalized: boolean; signal?: AbortSignal;
    onDenseError?: (error: unknown) => void;
  },
) {
  const all = passages(places);
  const corpus = all.map(passage => {
    const terms = lexicalTokens(passage.text, options.normalized);
    return { ...passage, terms, tf: termFrequency(terms) };
  });
  const df = termFrequency(corpus.flatMap(doc => [...doc.tf.keys()]));
  const average = corpus.reduce((sum, doc) => sum + doc.terms.length, 0) / Math.max(1, corpus.length) || 1;
  let index: Map<string, ArrayLike<number>> | undefined;
  let denseFailed = false;
  const embedder = options.embedder;
  function getIndex() {
    if (!embedder) throw new Error('Embedder unavailable');
    const loaded = options.denseIndex;
    if (!loaded || loaded.modelId !== embedder.modelId || loaded.dimensions !== embedder.dimensions ||
        !Array.isArray(loaded.entries) || loaded.entries.length !== all.length) {
      throw new Error('Dense index does not match model or corpus');
    }
    const entries = new Map(loaded.entries.map(entry => [entry.id, entry]));
    const vectors = new Map<string, ArrayLike<number>>();
    for (const passage of all) {
      const entry = entries.get(passage.id);
      const vector = typeof entry?.vector === 'string' ? unpackVector(entry.vector, embedder.dimensions) : entry?.vector;
      if (!entry || entry.text !== passage.text || !vector || !isVector(vector, embedder.dimensions)) {
        throw new Error(`Stale or invalid dense index entry ${passage.id}`);
      }
      vectors.set(entry.id, vector);
    }
    return vectors;
  }
  function rank(items: readonly { doc: Passage; score: number }[]) {
    const ranks = new Map<AiRetrievalHit['citation'], { doc: Passage; rank: number }>();
    for (const { doc } of [...items].sort((a, b) => b.score - a.score || compareId(a.doc.id, b.doc.id))) {
      if (!ranks.has(doc.citation)) ranks.set(doc.citation, { doc, rank: ranks.size + 1 });
    }
    return ranks;
  }
  return async function retrieve(
    query: string, lang: AiLanguage, mode: RetrievalMode, placeIds?: ReadonlySet<string>, field?: string,
  ): Promise<AiRetrievalHit[]> {
    const queryTerms = [...new Set(lexicalTokens(query, options.normalized))];
    const eligible = corpus.filter(doc => (!placeIds?.size || placeIds.has(doc.placeId)) && (!field || field === doc.field));
    if (!eligible.length) return [];
    const lexical = mode === 'dense' ? new Map() as ReturnType<typeof rank> : rank(eligible.map(doc => {
      const score = queryTerms.reduce((sum, term) => {
        const count = doc.tf.get(term) ?? 0;
        if (!count) return sum;
        if (mode === 'keywords') return sum + 1;
        const freq = df.get(term)!;
        const idf = Math.log(1 + (corpus.length - freq + 0.5) / (freq + 0.5));
        return sum + idf * count * 2.2 / (count + 1.2 * (0.25 + 0.75 * doc.terms.length / average));
      }, 0);
      return { doc, score: score * (doc.lang === lang ? 1.05 : 1) };
    }).filter(result => result.score > 0));
    let dense = new Map() as ReturnType<typeof rank>;
    if ((mode === 'dense' || mode === 'hybrid') && embedder && !denseFailed) {
      try {
        index ??= getIndex();
        const vectors = index;
        const [vector] = await embedder.embed([query], 'query', options.signal);
        if (!vector || !isVector(vector, embedder.dimensions)) throw new Error('Invalid query embedding');
        dense = rank(eligible.map(doc => ({ doc, score: dot(vector, vectors.get(doc.id)!) })));
      } catch (error) {
        options.signal?.throwIfAborted();
        options.onDenseError?.(error);
        denseFailed = true;
      }
    }
    return [...new Set([...lexical.keys(), ...dense.keys()])].map(citation => {
      const l = lexical.get(citation);
      const d = dense.get(citation);
      const { placeId, field: fieldName } = (d ?? l)!.doc;
      // R2's initial dense-major weights. Similarity is used for ranking only.
      const score = (d ? 1 / (60 + d.rank) : 0) + (l ? 0.3 / (60 + l.rank) : 0);
      return { citation, placeId, field: fieldName, score, lexicalRank: l?.rank, denseRank: d?.rank };
    }).sort((a, b) => b.score - a.score || compareId(a.citation, b.citation));
  };
}
