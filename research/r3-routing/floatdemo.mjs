import { buildGraph, lexShortest } from './lexsp.mjs';
const edges = [{ id: 'e1', from: 'A', to: 'B', len: 0.1 }, { id: 'e2', from: 'B', to: 'C', len: 0.2 }, { id: 'e3', from: 'A', to: 'C', len: 0.3 }];
const g = buildGraph(edges); const A = g.nodeIdx.get('A'), C = g.nodeIdx.get('C');
const exact = lexShortest(g, A, C).edges.map(e => edges[e].id);
const Wf = Float64Array.from(edges, e => e.len); const flt = lexShortest(g, A, C, Wf).edges.map(e => edges[e].id);
console.log({ exact, float: flt, '0.1+0.2': 0.1 + 0.2, 'round(0.1e9)+round(0.2e9)===round(0.3e9)': Math.round(0.1e9) + Math.round(0.2e9) === Math.round(0.3e9) });
