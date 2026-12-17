import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import process from "node:process";

const root = process.cwd();
const frontend = resolve(root, "frontend");
const output = resolve(frontend, "dist-pages");
const docs = resolve(root, "docs");
const docsAssets = resolve(docs, "assets");
const viteCli = resolve(root, "node_modules/vite/bin/vite.js");

rmSync(output, { recursive: true, force: true });
execFileSync(process.execPath, [viteCli, "build", "--mode", "pages", "--outDir", "dist-pages", "--emptyOutDir"], {
  cwd: frontend,
  env: { ...process.env, VITE_API_URL: "" },
  stdio: "inherit",
});

const html = readFileSync(resolve(output, "index.html"), "utf8");
if (html.includes("localhost:4000") || html.includes("localhost:5173")) {
  throw new Error("GitHub Pages build must not reference a local API server");
}

mkdirSync(docsAssets, { recursive: true });
for (const name of readdirSync(docsAssets)) {
  if (/-[a-zA-Z0-9_-]{8}\.(?:js|css|woff2|wasm|svg)$/.test(name)) rmSync(resolve(docsAssets, name));
}
const assets = readdirSync(resolve(output, "assets")).sort();
for (const name of assets) {
  copyFileSync(resolve(output, "assets", name), resolve(docsAssets, name));
}
copyFileSync(resolve(output, "index.html"), resolve(docs, "index.html"));
const worker = readFileSync(resolve(root, "scripts/pages-worker.js"), "utf8");
const release = createHash("sha256")
  .update(html)
  .update(JSON.stringify(assets))
  .update(worker)
  .digest("hex")
  .slice(0, 16);
const paths = assets.map((file) => "assets/" + file);
writeFileSync(
  resolve(docs, "sw.js"),
  `const release = "${release}";\nconst assets = ${JSON.stringify(paths, null, 2)};\n${worker}`,
);
rmSync(output, { recursive: true, force: true });
console.log("GitHub Pages files updated in docs/.");
