const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

test("preview service worker cache is reset to the 1.0.19 baseline", () => {
  assert.ok(sw.includes('const CACHE = "lumi-baby-preview-1.0.19"'));
  assert.ok(sw.includes('"./local-app.js?v=1.0.19"'));
  assert.ok(sw.includes('"./styles.css?v=1.0.19"'));
});

test("HTML cache-busting versions match the restored baseline", () => {
  assert.ok(html.includes("local-app.js?v=1.0.19"));
  assert.ok(html.includes("styles.css?v=1.0.19"));
});
