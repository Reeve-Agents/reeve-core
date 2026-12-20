// Writes verifier/receipt-verifier.html from src/departments/receipt-verifier.ts.
// Usage: node scripts/build-verifier-page.mjs [--check]   (--check exits 1 if the committed page is stale)
// Needs Node 22.18 or newer (runs TypeScript files directly).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildVerifierPageHtml } from "../src/departments/receipt-verifier-page.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const html = buildVerifierPageHtml(readFileSync(resolve(root, "src/departments/receipt-verifier.ts"), "utf8"));
const target = resolve(root, "verifier/receipt-verifier.html");

if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(target, "utf8"); } catch { /* missing counts as stale */ }
  if (current !== html) { console.error("STALE: verifier/receipt-verifier.html differs from the source. Run: npm run build:verifier"); process.exit(1); }
  console.log("OK: verifier/receipt-verifier.html is up to date");
} else {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html);
  console.log(`wrote verifier/receipt-verifier.html (${html.length} bytes)`);
}
