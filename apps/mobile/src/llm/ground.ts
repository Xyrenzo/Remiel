// Offline knowledge for the chat. `trusted` is the deterministic `ask` pipeline (verbatim records with
// citations, or an honest refusal). `notes` collects records for the model to read; they pass the same
// source-trust rules, but what the model writes from them stays unverified.
import { answerQuestions, buildGazetteer, createRetriever, lexicalTokens, readField } from "@remiel/ai";
import type { AskKbPlace } from "@remiel/ai";
import { estimateTokens } from "./templates.ts";
import type { ChatLanguage } from "./templates.ts";
import type { Grounding, KnowledgeNote, TrustedAnswer } from "./chat.ts";

export const MAX_NOTES = 4;
/** Every note token is read before the first word of the answer. */
export const NOTE_TOKEN_BUDGET = 600;
const MAX_NOTE_CHARS = 600;

const inferredLabel: Record<ChatLanguage, string> = {
  kk: "(болжам, расталмаған)", ru: "(предположение, не подтверждено)", en: "(inferred, not confirmed)",
};

/** Fields in the order they are offered when the question does not single one out. */
const fieldOrder = [
  "description", "safety", "access", "status", "water", "fuel", "medical", "coverage",
  "hours", "price", "rules", "permit", "contacts", "heritage",
];

function shorten(text: string): string {
  if (text.length <= MAX_NOTE_CHARS) return text;
  const cut = text.slice(0, MAX_NOTE_CHARS);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return end > MAX_NOTE_CHARS / 2 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

export interface GroundingOptions {
  /** Replaces the built-in `ask` run, for example with the app's assistant that also calculates. */
  trusted?: Grounding["trusted"];
}

export function createGrounding(places: readonly AskKbPlace[], options: GroundingOptions = {}): Grounding {
  const byId = new Map(places.map(place => [place.id, place]));
  const link = buildGazetteer(places);
  const retrieve = createRetriever(places, { normalized: true });

  function note(place: AskKbPlace, field: string, lang: ChatLanguage): Omit<KnowledgeNote, "n"> | null {
    // readField drops disputed text, unsourced text and weakly sourced rules and contacts.
    const evidence = readField(place, field, lang);
    const value = place.fields[field];
    const text = value?.text[lang]?.trim();
    const title = place.names[lang]?.trim();
    if (!evidence || !value || !text || !title) return null;
    return {
      title,
      text: value.basis === "inferred" ? `${shorten(text)} ${inferredLabel[lang]}` : shorten(text),
      citation: evidence.citations[0]!,
      sources: value.source_ids.flatMap(id => place.sources.find(source => source.id === id)?.url ?? []),
    };
  }

  async function notes(question: string, language: ChatLanguage): Promise<KnowledgeNote[]> {
    const linked = link(question).matches.filter(match => match.span !== null);
    const wanted: { placeId: string; field: string }[] = [];
    if (linked.length) {
      const named = linked.slice(0, 3);
      const ranked = await retrieve(question, language, "bm25", new Set(named.map(match => match.placeId)));
      // Each named place first gets its best field, so a comparison sees both sides.
      for (const { placeId } of named) {
        const best = ranked.find(hit => hit.placeId === placeId) ??
          { placeId, field: fieldOrder.find(field => byId.get(placeId)?.fields[field]) ?? "description" };
        wanted.push(best);
      }
      wanted.push(...ranked);
      for (const { placeId } of named) {
        for (const field of fieldOrder) if (byId.get(placeId)?.fields[field]) wanted.push({ placeId, field });
      }
    } else {
      // Without a named place a lexical hit has to share two content words with the question;
      // a single common word picks up unrelated records.
      const terms = new Set(lexicalTokens(question, true));
      for (const hit of await retrieve(question, language, "bm25")) {
        const place = byId.get(hit.placeId);
        const text = place?.fields[hit.field]?.text[language];
        if (!place || !text) continue;
        const shared = new Set(lexicalTokens(`${place.names[language] ?? ""} ${text}`, true).filter(term => terms.has(term)));
        if (shared.size >= 2) wanted.push(hit);
        if (wanted.length >= MAX_NOTES * 2) break;
      }
    }

    const result: KnowledgeNote[] = [];
    const seen = new Set<string>();
    let spent = 0;
    for (const { placeId, field } of wanted) {
      if (result.length >= MAX_NOTES) break;
      const place = byId.get(placeId);
      const found = place ? note(place, field, language) : null;
      if (!found || seen.has(found.citation)) continue;
      seen.add(found.citation);
      const cost = estimateTokens(`${found.title}: ${found.text}`) + 4;
      if (spent + cost > NOTE_TOKEN_BUDGET && result.length) continue;
      spent += cost;
      result.push({ n: result.length + 1, ...found });
    }
    return result;
  }

  async function trusted(question: string, language: ChatLanguage): Promise<TrustedAnswer> {
    const [answer] = await answerQuestions([{ qid: "chat", lang: language, question }], { places });
    return { text: answer!.answer, citations: [...answer!.citations], abstained: answer!.abstained };
  }

  return { notes, trusted: options.trusted ?? trusted };
}
