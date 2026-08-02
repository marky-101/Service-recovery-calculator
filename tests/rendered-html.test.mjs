import assert from "node:assert/strict";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the simplified calculator shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>Service recovery assessment \| Simple RTO and RPO calculator<\/title>/i);
  assert.match(html, /How quickly does your system need to recover\?/i);
  assert.match(html, /No technical knowledge needed\./i);
  assert.match(html, /Your answers stay in this browser\./i);
  assert.match(html, /Tell us what the service needs/i);
  assert.doesNotMatch(html, /Business impact first|react-loading-skeleton/i);
});
