import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
// @ts-expect-error plain ESM helper without types
import { buildMapLayers } from "./plugins/map-layers.mjs";

/** Packages the large PMTiles basemap (never committed) into browser builds. */
function offlineAssets(): Plugin {
  let outDir = "dist";
  let root = ".";
  return {
    name: "remiel-offline-assets",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
      root = config.root;
    },
    closeBundle() {
      const copy = (source: string, target: string) => {
        const destination = join(resolve(root, outDir), target);
        mkdirSync(dirname(destination), { recursive: true });
        copyFileSync(source, destination);
      };
      // The committed regional road graph. Not named .gz: Android's asset merger unpacks such files.
      copy(fileURLToPath(new URL("../../data/geo/roads.geojson.gz", import.meta.url)), "data/mangystau-roads.gzbin");
      const layers = buildMapLayers(new URL("../../", import.meta.url)) as { pois: string; areas: string };
      const out = resolve(root, outDir);
      mkdirSync(join(out, "map"), { recursive: true });
      writeFileSync(join(out, "map", "pois.geojson"), layers.pois);
      writeFileSync(join(out, "map", "areas.geojson"), layers.areas);
      // Browser builds only (the APK stages archives in Gradle): one basemap file or a folder of archives.
      const archives: { name: string; bytes: number }[] = [];
      const single = process.env.REMIEL_PMTILES;
      if (single) {
        if (!existsSync(single)) throw new Error(`REMIEL_PMTILES points to a missing file: ${single}`);
        copy(single, "tiles/mangystau.pmtiles");
        archives.push({ name: "mangystau.pmtiles", bytes: statSync(single).size });
      }
      const folder = process.env.REMIEL_TILES_DIR;
      if (folder) {
        for (const name of readdirSync(folder).filter(file => /^mangystau[\w.-]*\.pmtiles$/.test(file))) {
          copy(join(folder, name), `tiles/${name}`);
          if (!archives.some(entry => entry.name === name)) archives.push({ name, bytes: statSync(join(folder, name)).size });
        }
      }
      if (archives.length) writeFileSync(join(out, "tiles", "archives.json"), JSON.stringify({ archives }));
    },
  };
}

/** Dev server only: serves the same offline data as browser builds, so `npm run dev` shows the real app with live reload. */
function devOfflineAssets(): Plugin {
  return {
    name: "remiel-dev-offline-assets",
    apply: "serve",
    configureServer(server) {
      const repo = fileURLToPath(new URL("../../", import.meta.url));
      let layers: { pois: string; areas: string } | null = null;
      const tilesDir = process.env.REMIEL_TILES_DIR
        || join(repo, ".cache", "build", "geo");
      const archives = () => existsSync(tilesDir)
        ? readdirSync(tilesDir).filter(file => /^mangystau[\w.-]*\.pmtiles$/.test(file))
        : [];
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0]!;
        const sendFile = (file: string, type: string) => {
          const size = statSync(file).size;
          const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ""));
          if (range) {
            const start = Number(range[1]);
            const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
            res.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${start}-${end}/${size}`,
              "Content-Length": end - start + 1, "Accept-Ranges": "bytes" });
            createReadStream(file, { start, end }).pipe(res);
          } else {
            res.writeHead(200, { "Content-Type": type, "Content-Length": size, "Accept-Ranges": "bytes" });
            createReadStream(file).pipe(res);
          }
        };
        if (url === "/data/mangystau-roads.gzbin") return sendFile(join(repo, "data", "geo", "roads.geojson.gz"), "application/octet-stream");
        if (url === "/map/pois.geojson" || url === "/map/areas.geojson") {
          layers ??= buildMapLayers(new URL("../../", import.meta.url)) as { pois: string; areas: string };
          res.writeHead(200, { "Content-Type": "application/geo+json" });
          return res.end(url.endsWith("pois.geojson") ? layers.pois : layers.areas);
        }
        if (url === "/tiles/archives.json") {
          const list = archives().map(name => ({ name, bytes: statSync(join(tilesDir, name)).size }));
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ archives: list }));
        }
        const tile = /^\/tiles\/(mangystau[\w.-]*\.pmtiles)$/.exec(url);
        if (tile && archives().includes(tile[1]!)) return sendFile(join(tilesDir, tile[1]!), "application/octet-stream");
        next();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [offlineAssets(), devOfflineAssets()],
  publicDir: process.env.REMIEL_MOBILE_PUBLIC_DIR || "public",
  build: { target: "es2022" },
  worker: { format: "es" },
});
