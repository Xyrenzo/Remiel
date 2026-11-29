import type { RoadGraph } from '../parse/graph.ts';
import { idString, isObj } from '../parse/util.ts';

interface Member {
  readonly ref: string;
  readonly type: 'n' | 'w';
  readonly role: 'from' | 'via' | 'to';
}

interface Restriction {
  readonly kind: string;
  readonly from: string;
  readonly to: string;
  readonly via: readonly Member[];
}

function readRestriction(row: unknown): Restriction | null {
  if (!isObj(row) || !isObj(row.tags) || !Array.isArray(row.members)) return null;
  const kind = row.tags.restriction;
  if (typeof kind !== 'string' || !/^(no|only)_(left_turn|right_turn|straight_on|u_turn)$/.test(kind) ||
      Object.keys(row.tags).some(key => key === 'except' || key.includes('conditional') || key.startsWith('restriction:'))) {
    return null;
  }
  const members: Member[] = [];
  for (const member of row.members as unknown[]) {
    if (!isObj(member)) return null;
    const { type, role } = member;
    const ref = idString(member.ref);
    if (ref === null || (type !== 'n' && type !== 'w') || (role !== 'from' && role !== 'via' && role !== 'to')) return null;
    members.push({ ref, type, role });
  }
  const from = members.filter(member => member.role === 'from' && member.type === 'w');
  const to = members.filter(member => member.role === 'to' && member.type === 'w');
  const via = members.filter(member => member.role === 'via');
  if (from.length !== 1 || to.length !== 1 || via.length + 2 !== members.length) return null;
  if (!(via.length === 1 && via[0]!.type === 'n') &&
      !(kind.startsWith('no_') && via.length > 0 && via.every(member => member.type === 'w'))) return null;
  return { kind, from: from[0]!.ref, to: to[0]!.ref, via };
}

interface TurnState {
  readonly node: string | null;
  readonly next: Map<number, number>;
  readonly forbidden: Set<number>;
  only: Set<number> | null;
  fallback: number;
}

function turnState(node: string | null): TurnState {
  return { node, next: new Map(), forbidden: new Set(), only: null, fallback: 0 };
}

export interface TurnCounts {
  readonly applied: number;
  readonly unmapped: number;
  readonly unsupported: number;
}

/** Directed edge sequences derived from OSM relations and matched against the selected graph. */
export function compileTurns(graph: RoadGraph, document: unknown) {
  const rows: unknown[] = isObj(document) && Array.isArray(document.restrictions) ? document.restrictions : [];
  const wayOf = graph.edges.map(edge => idString(edge.extra.osm_way_id));
  const startsByWay = new Map<string, number[]>();
  const restrictions = rows.map(readRestriction);
  for (const restriction of restrictions) {
    if (restriction && !startsByWay.has(restriction.from)) startsByWay.set(restriction.from, []);
  }
  wayOf.forEach((way, edge) => { if (way !== null) startsByWay.get(way)?.push(edge); });

  const states = [turnState(null)];
  function prefix(edges: readonly number[]): TurnState {
    let state = states[0]!;
    for (const edge of edges) {
      let next = state.next.get(edge);
      if (next === undefined) {
        next = states.length;
        state.next.set(edge, next);
        states.push(turnState(graph.edges[edge]!.to));
      }
      state = states[next]!;
    }
    return state;
  }

  function applyViaNode(restriction: Restriction, incoming: readonly number[]): boolean {
    const via = restriction.via[0]!.ref;
    const exits = (graph.out.get(via) ?? []).filter(edge => wayOf[edge] === restriction.to);
    const only = restriction.kind.startsWith('only_');
    let mapped = false;
    for (const enter of incoming) {
      const approach = graph.edges[enter]!;
      if (approach.to !== via) continue;
      const matched = restriction.from !== restriction.to ? exits : exits.filter(edge => {
        const reverses = graph.edges[edge]!.to === approach.from;
        return reverses === restriction.kind.endsWith('_u_turn');
      });
      if (!only && matched.length === 0) continue;
      const state = prefix([enter]);
      if (only) {
        state.only = new Set(state.only ? matched.filter(edge => state.only!.has(edge)) : matched);
      } else {
        for (const edge of matched) state.forbidden.add(edge);
      }
      mapped = true;
    }
    return mapped;
  }

  function applyViaWays(restriction: Restriction, incoming: readonly number[]): boolean {
    let mapped = false;
    const path: number[] = [];
    const visited = new Set<string>();
    function follow(node: string, index: number, consumed: boolean): void {
      const via = restriction.via[index];
      for (const edge of graph.out.get(node) ?? []) {
        if (!via) {
          if (wayOf[edge] === restriction.to) {
            prefix(path).forbidden.add(edge);
            mapped = true;
          }
        } else if (wayOf[edge] === via.ref && !visited.has(graph.edges[edge]!.to)) {
          const next = graph.edges[edge]!.to;
          path.push(edge);
          visited.add(next);
          follow(next, index, true);
          visited.delete(next);
          path.pop();
        }
      }
      if (via && consumed) follow(node, index + 1, false);
    }
    for (const enter of incoming) {
      const start = graph.edges[enter]!;
      path.push(enter);
      visited.add(start.from);
      visited.add(start.to);
      follow(start.to, 0, false);
      visited.clear();
      path.pop();
    }
    return mapped;
  }

  let applied = 0;
  let unmapped = 0;
  let unsupported = 0;
  for (const restriction of restrictions) {
    if (!restriction) { unsupported++; continue; }
    const incoming = startsByWay.get(restriction.from)!;
    const mapped = restriction.via[0]!.type === 'n'
      ? applyViaNode(restriction, incoming)
      : applyViaWays(restriction, incoming);
    if (mapped) applied++;
    else unmapped++;
  }

  // The fallback is the longest suffix that is also a turn prefix. Overlapping relations can
  // therefore apply to the same approach, even while a via-way restriction is in progress.
  const queue = [...states[0]!.next.values()];
  for (const stateId of queue) {
    const state = states[stateId]!;
    for (const [edge, next] of state.next) {
      let fallback = state.fallback;
      while (fallback !== 0 && !states[fallback]!.next.has(edge)) fallback = states[fallback]!.fallback;
      states[next]!.fallback = states[fallback]!.next.get(edge) ?? 0;
      queue.push(next);
    }
  }

  function advance(stateId: number, edge: number): number | null {
    let next: number | undefined;
    for (;;) {
      const state = states[stateId]!;
      if (state.forbidden.has(edge) || (state.only && !state.only.has(edge))) return null;
      next ??= state.next.get(edge);
      if (stateId === 0) return next ?? 0;
      stateId = state.fallback;
    }
  }

  const counts: TurnCounts = { applied, unmapped, unsupported };
  return { states, counts, advance };
}
