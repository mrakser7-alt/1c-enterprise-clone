import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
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
  stdio: "inherit"
});

const html = await import("node:fs/promises").then(({ readFile }) => readFile(resolve(output, "index.html"), "utf8"));
if (html.includes("localhost:4000") || html.includes("localhost:5173")) {
  throw new Error("GitHub Pages build must not reference a local API server");
}

mkdirSync(docsAssets, { recursive: true });
for (const name of readdirSync(docsAssets)) {
  if (/^(index|vendor)-[^/]+\.(js|css)$/.test(name)) rmSync(resolve(docsAssets, name));
}
for (const name of readdirSync(resolve(output, "assets"))) {
  copyFileSync(resolve(output, "assets", name), resolve(docsAssets, name));
}
copyFileSync(resolve(output, "index.html"), resolve(docs, "index.html"));
rmSync(output, { recursive: true, force: true });
console.log("GitHub Pages files updated in docs/.");
