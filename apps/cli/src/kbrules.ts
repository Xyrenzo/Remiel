// Pure helper: which KB places carry visitor rules (sacred_site_rules → kb:place:<id>#rules). Owner: CORE (S1).
/** Places with non-empty visitor rules (KB field `rules`). */
export function sacredRulesFrom(places: readonly unknown[]): (id: string) => boolean {
  const ids = new Set<string>();
  for (const p of places) {
    const o = p as { id?: unknown; fields?: { rules?: { text?: Record<string, unknown> } } };
    if (typeof o.id === 'string' && o.fields?.rules?.text && Object.values(o.fields.rules.text).some((t) => typeof t === 'string' && t.trim())) ids.add(o.id);
  }
  return (id) => ids.has(id);
}

