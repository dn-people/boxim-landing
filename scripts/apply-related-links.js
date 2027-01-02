// Inserts the shared related-post box from docs/blog/RELATED_LINKS.json.
// Re-run after editing that file: node scripts/apply-related-links.js
const fs = require("fs");
const path = require("path");
const { parsePublishedRows } = require("./blog-categories");

const PROJECT_DIR = path.join(__dirname, "..");
const RELATED_PATH = path.join(PROJECT_DIR, "docs", "blog", "RELATED_LINKS.json");
const TOPICS_PATH = path.join(PROJECT_DIR, "docs", "blog", "TOPICS.md");
const LIGHT39 = new Set([
  "skt-light39-usim-benefit",
  "foldphone-skt-light39-plan",
  "light39-data-topup-check",
  "skt-second-phone-new-number",
]);
const BOX_CSS = ".related-posts{background:#fafafa;border:1px solid #e6eaf2;border-radius:8px;padding:18px 20px;margin:24px 0;overflow-wrap:anywhere}.related-posts p{margin:0 0 8px}.related-posts ul{margin-bottom:0}";
const NAV_RE = /[ \t]*<nav\b[^>]*class=["'][^"']*\brelated-posts\b[^"']*["'][^>]*>[\s\S]*?<\/nav>\r?\n?/gi;

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

const decodeEntities = (value) => String(value)
  .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
  .replace(/&#x([\da-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)))
  .replace(/&nbsp;/gi, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'");

const articleH1 = (html) => {
  const match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!match) throw new Error("h1 is missing");
  return decodeEntities(match[1].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
};

const loadRelated = () => JSON.parse(fs.readFileSync(RELATED_PATH, "utf8"));

const publishedSlugs = () => parsePublishedRows(fs.readFileSync(TOPICS_PATH, "utf8")).map((row) => row.slug);

const readArticle = (slug) => fs.readFileSync(
  path.join(PROJECT_DIR, "public", "blog", slug, "index.html"),
  "utf8",
);

const findSourceListEnd = (html) => {
  const heading = html.search(/<h2\b[^>]*>\s*(참고할 공식 사이트|참고한 공식 사이트|참고한 공식 자료|공식 확인 자료)\s*<\/h2>/i);
  if (heading < 0) throw new Error("official source heading is missing");
  const open = html.slice(heading).search(/<div\b[^>]*class=["'][^"']*\bsource-list\b[^"']*["'][^>]*>/i);
  if (open < 0) throw new Error("source-list is missing");
  const start = heading + open;
  const tagEnd = html.indexOf(">", start);
  let depth = 1;
  const token = /<\/?div\b[^>]*>/gi;
  token.lastIndex = tagEnd + 1;
  let match;
  while ((match = token.exec(html))) {
    if (/^<\/div/i.test(match[0])) depth -= 1;
    else depth += 1;
    if (depth === 0) return match.index + match[0].length;
  }
  throw new Error("source-list is not closed");
};

const renderNav = ({ targets, titles, indent, newline, compact }) => {
  const items = targets.map((slug) => {
    const href = `/blog/${slug}/`;
    const label = escapeHtml(titles[slug]);
    if (compact) return `<li><a href="${href}">${label}</a></li>`;
    return `${indent}    <li><a href="${href}">${label}</a></li>`;
  });
  if (compact) {
    return `<nav class="related-posts" aria-label="함께 보면 좋은 글"><p><strong>함께 보면 좋은 글</strong></p><ul>${items.join("")}</ul></nav>`;
  }
  return [
    `${indent}<nav class="related-posts" aria-label="함께 보면 좋은 글">`,
    `${indent}  <p><strong>함께 보면 좋은 글</strong></p>`,
    `${indent}  <ul>`,
    ...items,
    `${indent}  </ul>`,
    `${indent}</nav>`,
  ].join(newline);
};

const ensureCss = (html) => {
  if (html.includes(".related-posts{")) return html;
  const close = html.search(/<\/style>/i);
  if (close < 0) throw new Error("style block is missing");
  const lineStart = html.lastIndexOf("\n", close - 1) + 1;
  const before = html.slice(lineStart, close);
  if (/^\s*$/.test(before) && html.includes("\n")) {
    return `${html.slice(0, lineStart)}      ${BOX_CSS}\n${html.slice(lineStart)}`;
  }
  return `${html.slice(0, close)}${BOX_CSS}${html.slice(close)}`;
};

const insertBox = (html, slug, related, titles) => {
  const targets = related[slug];
  if (!Array.isArray(targets) || targets.length !== 3) throw new Error(`${slug} needs 3 related links`);
  const cleaned = html.replace(NAV_RE, "");
  const newline = cleaned.includes("\r\n") ? "\r\n" : "\n";
  const compact = !cleaned.includes("\n") || cleaned.split(/\r?\n/).length < 20;
  const withCss = ensureCss(cleaned);
  const end = findSourceListEnd(withCss);
  const lineStart = withCss.lastIndexOf("\n", end - 1) + 1;
  const indent = compact ? "" : (withCss.slice(lineStart, end).match(/^[ \t]*/) || [""])[0];
  const nav = renderNav({ targets, titles, indent, newline, compact });
  const after = withCss.slice(end);
  const insertion = compact ? nav : `${newline}${nav}`;
  const next = `${withCss.slice(0, end)}${insertion}${after.startsWith(newline) || compact ? "" : newline}${after}`;
  const cta = next.search(/class=["'][^"']*\bbrand-cta\b/i);
  const navAt = next.search(/<nav\b[^>]*class=["'][^"']*\brelated-posts\b/i);
  if (navAt < 0) throw new Error(`${slug} related box is missing after insert`);
  if (cta >= 0 && navAt > cta) throw new Error(`${slug} related box is after brand-cta`);
  if (cta < 0 && next.search(/<\/article>/i) < navAt) throw new Error(`${slug} related box is outside the article`);
  return next;
};

// Checks only the posts listed in RELATED_LINKS.json. A newly published post carries its
// own related box and is not added to the list, so an unlisted published post is fine.
const validateRelated = (related, slugs) => {
  const errors = [];
  const listed = Object.keys(related);
  const inbound = Object.fromEntries(listed.map((slug) => [slug, 0]));
  for (const slug of listed) {
    if (!slugs.includes(slug)) errors.push(`unknown slug ${slug}`);
    const targets = related[slug];
    if (!Array.isArray(targets) || targets.length !== 3) {
      errors.push(`${slug} needs exactly 3 related links`);
      continue;
    }
    if (new Set(targets).size !== 3) errors.push(`${slug} has duplicate related links`);
    if (targets.includes(slug)) errors.push(`${slug} links to itself`);
    for (const target of targets) {
      if (!slugs.includes(target)) errors.push(`${slug} -> missing ${target}`);
      if (LIGHT39.has(target)) errors.push(`${slug} links to Light39 ${target}`);
      inbound[target] = (inbound[target] || 0) + 1;
    }
  }
  for (const slug of listed) {
    const count = inbound[slug];
    if (LIGHT39.has(slug)) {
      if (count !== 0) errors.push(`${slug} inbound ${count}, expected 0`);
    } else if (count < 3 || count > 9) {
      errors.push(`${slug} inbound ${count}`);
    }
  }
  return { errors, inbound };
};

const applyAll = ({ write, slugs = publishedSlugs() }) => {
  const related = loadRelated();
  const { errors, inbound } = validateRelated(related, slugs);
  const reports = [];
  if (errors.length) return { reports, errors, inbound };
  const targets = [...new Set(Object.values(related).flat())];
  const titles = Object.fromEntries(targets.map((slug) => [slug, articleH1(readArticle(slug))]));
  for (const slug of Object.keys(related)) {
    const file = path.join(PROJECT_DIR, "public", "blog", slug, "index.html");
    const original = fs.readFileSync(file, "utf8");
    try {
      const html = insertBox(original, slug, related, titles);
      const boxes = html.match(/<nav\b[^>]*class=["'][^"']*\brelated-posts\b/gi) || [];
      const copyErrors = [];
      if (boxes.length !== 1) copyErrors.push(`expected one related box, found ${boxes.length}`);
      if (copyErrors.length) {
        reports.push({ slug, errors: copyErrors, changed: html !== original });
        continue;
      }
      if (write && html !== original) fs.writeFileSync(file, html);
      reports.push({ slug, errors: [], changed: html !== original, inbound: inbound[slug] });
    } catch (error) {
      reports.push({ slug, errors: [error.message], changed: false });
    }
  }
  return { reports, errors, inbound };
};

if (require.main === module) {
  const write = !process.argv.includes("--check");
  try {
    const { reports, errors, inbound } = applyAll({ write });
    let failed = errors.length > 0;
    for (const report of reports) {
      if (report.errors.length) {
        failed = true;
        console.error(`RELATED FAIL ${report.slug}: ${report.errors.join("; ")}`);
      } else {
        console.log(`${report.changed ? "UPDATED" : "UNCHANGED"}\t${report.slug}`);
      }
    }
    const eligible = Object.entries(inbound).filter(([slug]) => !LIGHT39.has(slug)).map(([, count]) => count);
    if (eligible.length) {
      console.log(`INBOUND min ${Math.min(...eligible)} max ${Math.max(...eligible)}`);
    }
    if (failed) process.exitCode = 1;
    else console.log(write ? "RELATED LINKS APPLIED" : "RELATED LINKS CHECK OK");
  } catch (error) {
    console.error(`RELATED FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  LIGHT39,
  applyAll,
  insertBox,
  loadRelated,
  validateRelated,
};
