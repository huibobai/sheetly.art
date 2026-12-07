import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const COMPANY = "BrainStock Co. Ltd.";

const SOURCE_DIRS = ["app", "components", "lib"];
const TEXT_FILE = /\.(tsx|ts|mjs|js|css|md|html|txt|rsc)$/;
const SKIP_DIRS = new Set(["node_modules", ".next", ".git"]);

const FRESHNESS = [/governing law/i, /\bjurisdiction\b/i, /last updated/i, /effective date/i, /effective-date/i];
const PLACEHOLDERS = [
  "[PLACEHOLDER",
  "[OPERATOR",
  "OPERATOR TBD",
  "registered address",
  "postal address",
  "HK phone",
];
const VENDOR_NAMES = ["fal.ai", "Black Forest", "FLUX", "Resend", "Supabase", "Vercel", "OpenAI"];
const LEGAL_COPY = [
  "app/terms/page.tsx",
  "app/privacy/page.tsx",
  "app/copyright/page.tsx",
  "app/contact/page.tsx",
  "components/LegalDocument.tsx",
  "components/SiteFooter.tsx",
  "lib/email/footer.ts",
];

function walk(dir, files) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) {
      continue;
    }
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path, files);
      continue;
    }
    if (TEXT_FILE.test(name)) {
      files.push(path);
    }
  }
}

function sourceFiles() {
  const files = [];
  for (const dir of SOURCE_DIRS) {
    walk(join(root, dir), files);
  }
  return files;
}

function rel(path) {
  return relative(root, path).replaceAll("\\", "/");
}

test("the company name appears once, in small text on the terms page", () => {
  const hits = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, "utf8");
    const count = text.split(COMPANY).length - 1;
    const word = text.split("BrainStock").length - 1;
    if (count !== 0 || word !== 0) {
      hits.push({ file: rel(file), count, word });
    }
  }
  hits.sort((a, b) => a.file.localeCompare(b.file));
  assert.deepEqual(hits, [
    { file: "app/printed-test/terms/page.tsx", count: 0, word: 1 },
    { file: "app/terms/page.tsx", count: 1, word: 1 },
  ]);
  const draft = readFileSync(join(root, "app/printed-test/terms/page.tsx"), "utf8");
  assert.match(draft, /text-xs[^>]*>Sheetly is operated by BrainStock Co\., Ltd\. \[BRAINSTOCK_HK_ADDRESS\]/);
  const draftMeta = draft.slice(draft.indexOf("export const metadata"), draft.indexOf("export default"));
  assert.equal(draftMeta.includes("BrainStock"), false);
  const terms = readFileSync(join(root, "app/terms/page.tsx"), "utf8");
  assert.match(terms, /text-xs[^>]*>Sheetly is operated by BrainStock Co\. Ltd\./);
  assert.equal(terms.includes("export const metadata"), true);
  const metadata = terms.slice(terms.indexOf("export const metadata"), terms.indexOf("export default"));
  assert.equal(metadata.includes("BrainStock"), false);
});

test("legal pages have no governing-law, jurisdiction, or freshness lines", () => {
  const hits = [];
  for (const file of sourceFiles()) {
    const text = readFileSync(file, "utf8");
    for (const pattern of FRESHNESS) {
      if (pattern.test(text)) {
        hits.push(`${rel(file)} matches ${pattern}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

test("published pages and mail have no placeholder contact details or vendor names", () => {
  const hits = [];
  for (const file of LEGAL_COPY) {
    const text = readFileSync(join(root, file), "utf8");
    for (const phrase of [...PLACEHOLDERS, ...VENDOR_NAMES]) {
      if (text.includes(phrase)) {
        hits.push(`${file} contains ${phrase}`);
      }
    }
  }
  const repoHits = [];
  function walkRepo(dir) {
    for (const name of readdirSync(dir)) {
      if (SKIP_DIRS.has(name) || name === "tests") {
        continue;
      }
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walkRepo(path);
        continue;
      }
      if (!TEXT_FILE.test(name)) {
        continue;
      }
      const text = readFileSync(path, "utf8");
      for (const phrase of PLACEHOLDERS) {
        if (text.includes(phrase)) {
          repoHits.push(`${rel(path)} contains ${phrase}`);
        }
      }
    }
  }
  walkRepo(root);
  assert.deepEqual(hits, []);
  assert.deepEqual(repoHits, []);
});

test("the footer is the Sheetly brand plus the legal links", () => {
  const footer = readFileSync(join(root, "components/SiteFooter.tsx"), "utf8");
  assert.match(footer, />Sheetly</);
  for (const href of ["/privacy", "/terms", "/copyright", "/contact"]) {
    assert.equal(footer.includes(`href="${href}"`), true, href);
  }
  for (const banned of ["BrainStock", "phone", "address", "PLACEHOLDER", "Co. Ltd"]) {
    assert.equal(footer.includes(banned), false, banned);
  }
});

test("privacy, terms, copyright, and contact pages exist", () => {
  for (const page of ["app/privacy/page.tsx", "app/terms/page.tsx", "app/copyright/page.tsx", "app/contact/page.tsx"]) {
    assert.equal(existsSync(join(root, page)), true, page);
  }
});

/** Drop inline flight data so a count is the sentence a visitor can read. */
function visibleHtml(html) {
  return html.replace(/<script[\s\S]*?<\/script>/gi, "");
}

test("built pages name the company once and omit freshness lines", () => {
  const appDir = join(root, ".next", "server", "app");
  if (!existsSync(appDir)) {
    return;
  }
  const pages = ["terms", "privacy", "copyright", "contact"];
  for (const page of pages) {
    const file = join(appDir, `${page}.html`);
    assert.equal(existsSync(file), true, file);
    const html = readFileSync(file, "utf8");
    const visible = visibleHtml(html);
    const count = visible.split(COMPANY).length - 1;
    assert.equal(count, page === "terms" ? 1 : 0, page);
    for (const pattern of [/governing law/i, /\bjurisdiction\b/i, /last updated/i, /effective date/i]) {
      assert.equal(pattern.test(html), false, `${page} matches ${pattern}`);
    }
    for (const phrase of ["[PLACEHOLDER", "postal address", "fal.ai", "Supabase", "Vercel", "Resend"]) {
      assert.equal(visible.includes(phrase), false, `${page} contains ${phrase}`);
    }
  }
});
