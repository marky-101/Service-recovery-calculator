import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";

const root = process.cwd();
const clientDirectory = path.join(root, "dist", "client");
const serverEntry = path.join(root, "dist", "server", "index.js");
const outputDirectory = path.join(root, "pages-dist");

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });
await cp(clientDirectory, outputDirectory, { recursive: true });

const workerUrl = pathToFileURL(serverEntry);
workerUrl.searchParams.set("pages-build", Date.now().toString());
const { default: worker } = await import(workerUrl.href);
const response = await worker.fetch(
  new Request("https://static-build.invalid/", { headers: { accept: "text/html" } }),
  { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
  { waitUntil() {}, passThroughOnException() {} },
);

if (!response.ok) {
  throw new Error(`Could not render the static page: HTTP ${response.status}`);
}

let html = await response.text();
html = html.replaceAll("/assets/", "./assets/");

if (!html.includes("How quickly does your system need to recover?")) {
  throw new Error("The rendered page does not contain the calculator.");
}
if (html.includes('"/assets/') || html.includes('\\"/assets/')) {
  throw new Error("The static page still contains root-relative asset paths.");
}

await Promise.all([
  writeFile(path.join(outputDirectory, "index.html"), html, "utf8"),
  writeFile(path.join(outputDirectory, "404.html"), html, "utf8"),
  writeFile(path.join(outputDirectory, ".nojekyll"), "", "utf8"),
]);

console.log(`GitHub Pages output created at ${outputDirectory}`);
