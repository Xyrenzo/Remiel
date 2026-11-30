var SafeTripCore = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	// ../r4b-quickjs-parity/core/psp.ts
	const initial = () => ({
		mode: "tracking",
		ewma: null,
		hist: [],
		seq: 0,
		lastAck: 0,
		nextSyncAt: 0,
		checkpointSent: false
	});
	const ALPHA = .3;
	function slopePer10s(h) {
		if (h.length < 3) return 0;
		const n = h.length;
		let sx = 0, sy = 0, sxx = 0, sxy = 0;
		for (const [x, y] of h) {
			sx += x;
			sy += y;
			sxx += x * x;
			sxy += x * y;
		}
		const d = n * sxx - sx * sx;
		return d === 0 ? 0 : (n * sxy - sx * sy) / d * 1e4;
	}
	function step(s0, e) {
		const s = {
			...s0,
			hist: s0.hist.filter(([t]) => e.t - t <= 12e4)
		};
		const fx = [];
		if (e.rsrp !== null) {
			s.ewma = s.ewma === null ? e.rsrp : ALPHA * e.rsrp + .7 * s.ewma;
			s.hist.push([e.t, e.rsrp]);
		}
		const slope = slopePer10s(s.hist);
		const mapRisk = e.km_to_nocov !== null && e.km_to_nocov <= 2;
		const sigRisk = s.ewma !== null && (s.ewma < -110 || slope < -1.5 && s.ewma < -100);
		s.mode = e.net === "none" ? "offline" : mapRisk || sigRisk ? "degraded" : "tracking";
		const period = s.mode === "degraded" ? 15e3 : 6e4;
		if ((mapRisk || sigRisk) && !s.checkpointSent && e.net !== "none") {
			s.seq += 1;
			s.checkpointSent = true;
			fx.push({
				kind: "enqueue",
				seq: s.seq,
				payload: {
					type: "checkpoint",
					t: e.t,
					lat: e.lat,
					lon: e.lon,
					rsrp: e.rsrp
				}
			});
			fx.push({
				kind: "flush",
				upToSeq: s.seq
			});
			fx.push({
				kind: "notify",
				text: "Checkpoint sent: coverage loss expected in " + (e.km_to_nocov ?? -1).toFixed(1) + " km"
			});
		} else if (e.t >= s.nextSyncAt) {
			s.seq += 1;
			s.nextSyncAt = e.t + period;
			fx.push({
				kind: "enqueue",
				seq: s.seq,
				payload: {
					type: "ping",
					t: e.t,
					lat: e.lat,
					lon: e.lon,
					rsrp: e.rsrp
				}
			});
			if (e.net === "validated") fx.push({
				kind: "flush",
				upToSeq: s.seq
			});
		}
		if (!mapRisk && !sigRisk) s.checkpointSent = false;
		fx.push({
			kind: "schedule_sample",
			atMs: e.t + (s.mode === "degraded" ? 5e3 : 1e4)
		});
		return {
			state: s,
			effects: fx
		};
	}
	function reach(n, m, seed, budget) {
		let x = seed >>> 0;
		const rnd = () => {
			x ^= x << 13;
			x >>>= 0;
			x ^= x >>> 17;
			x ^= x << 5;
			x >>>= 0;
			return x / 4294967296;
		};
		const head = new Int32Array(n).fill(-1), nxt = new Int32Array(m), to = new Int32Array(m), w = new Float64Array(m);
		for (let i = 0; i < m; i++) {
			const u = i < n ? i : Math.floor(rnd() * n);
			const v = i < n ? (i + 1) % n : Math.floor(rnd() * n);
			to[i] = v;
			w[i] = 1 + Math.floor(rnd() * 600);
			nxt[i] = head[u];
			head[u] = i;
		}
		const dist = new Float64Array(n).fill(1e400);
		dist[0] = 0;
		const hk = [0], hv = [0];
		const push = (k, v) => {
			hk.push(k);
			hv.push(v);
			let i = hk.length - 1;
			while (i > 0) {
				const p = i - 1 >> 1;
				if (hk[p] <= hk[i]) break;
				[hk[p], hk[i]] = [hk[i], hk[p]];
				[hv[p], hv[i]] = [hv[i], hv[p]];
				i = p;
			}
		};
		const pop = () => {
			const k = hk[0], v = hv[0];
			const lk = hk.pop(), lv = hv.pop();
			if (hk.length) {
				hk[0] = lk;
				hv[0] = lv;
				let i = 0;
				for (;;) {
					const l = 2 * i + 1, r = l + 1;
					let s = i;
					if (l < hk.length && hk[l] < hk[s]) s = l;
					if (r < hk.length && hk[r] < hk[s]) s = r;
					if (s === i) break;
					[hk[s], hk[i]] = [hk[i], hk[s]];
					[hv[s], hv[i]] = [hv[i], hv[s]];
					i = s;
				}
			}
			return [k, v];
		};
		let settled = 0, checksum = 0;
		while (hk.length) {
			const [d, u] = pop();
			if (d > dist[u]) continue;
			if (d > budget) break;
			settled++;
			checksum = (checksum + d * (u % 97)) % 0x3b9aca07;
			for (let e = head[u]; e !== -1; e = nxt[e]) {
				const nd = d + w[e];
				if (nd < dist[to[e]]) {
					dist[to[e]] = nd;
					push(nd, to[e]);
				}
			}
		}
		return {
			settled,
			checksum
		};
	}
	function simulate(nSamples) {
		let s = initial();
		const log = [];
		for (let i = 0; i < nSamples; i++) {
			const t = i * 1e4;
			const rsrp = i < 30 ? -85 - i * .2 : i < 60 ? -91 - (i - 30) * .9 : null;
			const net = i < 62 ? "validated" : "none";
			const km = 5 - i * .05;
			const r = step(s, {
				t,
				rsrp,
				net,
				lat: 43.6 + i * 1e-4,
				lon: 51.2 + i * 1e-4,
				km_to_nocov: km > 0 ? Math.round(km * 100) / 100 : 0
			});
			s = r.state;
			log.push(r.effects);
		}
		return JSON.stringify({
			final: s,
			effects: log
		});
	}
	exports.initial = initial;
	exports.reach = reach;
	exports.simulate = simulate;
	exports.step = step;
	return exports;
})({});
