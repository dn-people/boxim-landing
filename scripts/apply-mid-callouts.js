// Inserts the shared mid-article box from docs/blog/MID_CALLOUT.json.
// Product names, prices and conditions live only in that file. Re-run after
// editing it: npm run blog:mid-callout
const fs = require("fs");
const path = require("path");
const { buildProductUrl, loadProductLinks } = require("./blog-product-links");

const PROJECT_DIR = path.join(__dirname, "..");
const CALLOUT_PATH = path.join(PROJECT_DIR, "docs", "blog", "MID_CALLOUT.json");
const PRODUCTS_JSON = "C:\\Users\\USER\\Downloads\\dnbn_shorts\\_ops\\config\\products.json";
const BANNED_PHRASES = ["지금 바로", "놓치지 마세요", "—", "–", "알뜰폰"];
const BOX_STYLE = "background:#fafafa;border:1px solid #e6eaf2;border-radius:8px;padding:18px 20px;margin:24px 0;max-width:100%;box-sizing:border-box;overflow-wrap:anywhere";
const BUTTON_STYLE = "display:block;box-sizing:border-box;width:100%;max-width:100%;background:#0159fb;color:#fff;text-decoration:none;border-radius:8px;padding:10px 14px;font-weight:800;font-size:15px;line-height:1.45;text-align:center;overflow-wrap:anywhere";

const loadCallout = () => JSON.parse(fs.readFileSync(CALLOUT_PATH, "utf8"));

const formatWon = (value) => `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}원`;

const effectiveUntilLabel = (isoDate) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || "");
  if (!match) throw new Error(`invalid effectiveUntil: ${isoDate}`);
  return `${match[1]}년 ${Number(match[2])}월 ${Number(match[3])}일`;
};

const escapeHtml = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

const stripTags = (html) => html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&amp;/gi, "&")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&quot;/gi, "\"")
  .replace(/&#39;/gi, "'")
  .replace(/\s+/g, " ")
  .trim();

const fill = (template, scope) => template.replace(/\{\{([^}]+)\}\}/g, (_, token) => {
  const value = token.split(".").reduce((current, key) => current?.[key], scope);
  if (value == null || value === "") throw new Error(`missing token ${token}`);
  return String(value);
});

const productScope = (config) => {
  const until = effectiveUntilLabel(config.effectiveUntil);
  const products = {};
  for (const [key, product] of Object.entries(config.products)) {
    products[key] = {
      ...product,
      monthlyFeeLabel: formatWon(product.monthlyFeeWon),
      benefitLabel: formatWon(product.benefitWon),
    };
  }
  return { effectiveUntilLabel: until, ...products, products };
};

const renderBox = ({ config, links, slug, variantId, indent, newline }) => {
  const variant = config.variants[variantId];
  if (!variant) throw new Error(`unknown variant ${variantId}`);
  const scope = productScope(config);
  const title = fill(variant.title, scope);
  const lines = variant.lines.map((line) => fill(line, scope));
  const fine = (variant.fine || config.fine).map((line) => fill(line, scope));
  const pad = `${indent}  `;
  const buttons = variant.products.map((productKey) => {
    const linked = links.products[productKey];
    if (!linked) throw new Error(`unknown product link ${productKey}`);
    const label = config.buttonLabels[productKey] || linked.label;
    const href = escapeHtml(buildProductUrl(links, productKey, slug, { mid: true }));
    return `${pad}  <a href="${href}" target="_blank" rel="noopener" style="${BUTTON_STYLE}">${escapeHtml(label)}</a>`;
  });
  const body = [
    `${pad}<p style="margin:0 0 8px"><strong>${escapeHtml(title)}</strong></p>`,
    ...lines.map((line) => `${pad}<p style="margin:0 0 8px">${escapeHtml(line)}</p>`),
    ...fine.map((line, index) => `${pad}<p class="small" style="margin:${index === fine.length - 1 ? "0" : "0 0 4px"};font-size:15px;color:#555">${escapeHtml(line)}</p>`),
    `${pad}<div style="display:flex;flex-direction:column;gap:8px;margin:12px 0 0">`,
    ...buttons,
    `${pad}</div>`,
  ];
  return [
    `${indent}<!-- mid-callout:start -->`,
    `${indent}<div class="note-box mid-callout" data-mid-callout="${escapeHtml(variantId)}" style="${BOX_STYLE}">`,
    ...body,
    `${indent}</div>`,
    `${indent}<!-- mid-callout:end -->`,
  ].join(newline);
};

const removeBox = (html) => html.replace(/[ \t]*<!-- mid-callout:start -->[\s\S]*?<!-- mid-callout:end -->\r?\n/g, "");

const articleBounds = (html) => {
  const start = html.search(/<article\b/i);
  const openEnd = html.indexOf(">", start);
  const close = html.search(/<\/article>/i);
  if (start < 0 || openEnd < 0 || close < 0) throw new Error("article element is missing");
  return { contentStart: openEnd + 1, contentEnd: close };
};

const chooseInsertion = (article, boxTextLength) => {
  const summary = /<div\b[^>]*class=["'][^"']*\bsummary-box\b[^"']*["'][^>]*>[\s\S]*?<\/div>/i.exec(article);
  if (!summary) throw new Error("summary-box is missing");
  const answerEnd = summary.index + summary[0].length;
  const baseLength = stripTags(article).length;
  const h2s = [...article.matchAll(/<h2\b/gi)].map((match) => match.index).filter((index) => index > answerEnd);
  const candidates = h2s.map((index) => {
    const before = stripTags(article.slice(0, index)).length;
    const pct = (before / (baseLength + boxTextLength)) * 100;
    return { index, pct };
  }).filter((candidate) => candidate.pct >= 25 && candidate.pct <= 45);
  if (!candidates.length) {
    const seen = h2s.map((index) => {
      const before = stripTags(article.slice(0, index)).length;
      return `${((before / (baseLength + boxTextLength)) * 100).toFixed(1)}%`;
    });
    throw new Error(`no insertion point in 25-45% (candidates ${seen.join(", ")})`);
  }
  return candidates[0];
};

const insertBox = (html, slug, config, links) => {
  const cleaned = removeBox(html);
  const newline = cleaned.includes("\r\n") ? "\r\n" : "\n";
  const bounds = articleBounds(cleaned);
  const article = cleaned.slice(bounds.contentStart, bounds.contentEnd);
  const probe = renderBox({
    config,
    links,
    slug,
    variantId: config.posts[slug],
    indent: "",
    newline: "\n",
  });
  const spot = chooseInsertion(article, stripTags(probe).length);
  const lineBreak = article.lastIndexOf("\n", spot.index - 1);
  const cut = lineBreak + 1;
  const indent = article.slice(cut, spot.index);
  const box = renderBox({
    config,
    links,
    slug,
    variantId: config.posts[slug],
    indent,
    newline,
  });
  const nextArticle = `${article.slice(0, cut)}${box}${newline}${article.slice(cut)}`;
  const nextHtml = `${cleaned.slice(0, bounds.contentStart)}${nextArticle}${cleaned.slice(bounds.contentEnd)}`;
  const placed = measure(nextHtml);
  if (placed.pct < 25 || placed.pct > 45) {
    throw new Error(`${slug} box landed at ${placed.pct.toFixed(1)}%`);
  }
  if (!placed.afterSummary) throw new Error(`${slug} box is before the summary answer`);
  return { html: nextHtml, pct: placed.pct };
};

const measure = (html) => {
  const bounds = articleBounds(html);
  const article = html.slice(bounds.contentStart, bounds.contentEnd);
  const marker = article.indexOf("<!-- mid-callout:start -->");
  if (marker < 0) throw new Error("mid-callout marker missing after insert");
  const summary = article.search(/class=["'][^"']*\bsummary-box\b/i);
  const before = stripTags(article.slice(0, marker)).length;
  const total = stripTags(article).length;
  return { pct: (before / total) * 100, afterSummary: marker > summary };
};

const visibleBox = (html) => {
  const block = html.match(/<!-- mid-callout:start -->[\s\S]*?<!-- mid-callout:end -->/);
  if (!block) throw new Error("mid-callout block missing");
  return stripTags(block[0]);
};

const citedFacts = (config, variantId) => {
  const variant = config.variants[variantId];
  return variant.products
    .filter((key) => config.products[key])
    .map((key) => [key, config.products[key]]);
};

const assertCopy = (config, variantId, text) => {
  const errors = [];
  if ((text.match(/<p[\s>]/g) || []).length) errors.push("stripped text still has tags");
  for (const phrase of BANNED_PHRASES) {
    if (text.includes(phrase)) errors.push(`banned phrase: ${phrase}`);
  }
  if (/\p{Extended_Pictographic}/u.test(text)) errors.push("emoji is not allowed");
  const required = ["동네방네", "dnbn.co.kr", "반환될 수 있", effectiveUntilLabel(config.effectiveUntil)];
  for (const [, product] of citedFacts(config, variantId)) {
    required.push(formatWon(product.monthlyFeeWon), formatWon(product.benefitWon), product.contractLabel, product.joinLabel);
    if (product.ageLabel) required.push(product.ageLabel);
    if (text.includes(product.data) || config.variants[variantId].lines.some((line) => line.includes("data"))) {
      if (config.variants[variantId].lines.some((line) => line.includes(".data"))) required.push(product.data);
    }
  }
  for (const phrase of required) {
    if (!text.includes(phrase)) errors.push(`missing disclosure: ${phrase}`);
  }
  const wonAmounts = [...text.matchAll(/\d{1,3}(?:,\d{3})+원/g)].map((match) => match[0]);
  const allowed = new Set(citedFacts(config, variantId).flatMap(([, product]) => [
    formatWon(product.monthlyFeeWon),
    formatWon(product.benefitWon),
  ]));
  for (const amount of wonAmounts) {
    if (!allowed.has(amount)) errors.push(`amount not in the callout file: ${amount}`);
  }
  return errors;
};

const assertMatchesCatalog = (config) => {
  const catalog = JSON.parse(fs.readFileSync(PRODUCTS_JSON, "utf8"));
  const errors = [];
  const keys = { tida48: "tida48", youth48: "youth48" };
  for (const [key, catalogKey] of Object.entries(keys)) {
    const facts = catalog.products[catalogKey]?.product_facts;
    const local = config.products[key];
    if (!facts || !local) {
      errors.push(`missing catalog product ${key}`);
      continue;
    }
    const expect = [
      [local.name, facts.name, "name"],
      [local.monthlyFeeWon, facts.monthly_fee_won, "monthly fee"],
      [local.benefitWon, facts.dnbn_benefit_won, "benefit"],
      [local.data, facts.data, "data"],
      [config.effectiveUntil, facts.effective_until, "effective until"],
    ];
    if (local.ageLabel) expect.push([local.ageLabel, facts.age_limit, "age"]);
    for (const [actual, expected, label] of expect) {
      if (actual !== expected) errors.push(`${key} ${label} is ${actual}, products.json has ${expected}`);
    }
    if (!String(facts.contract || "").includes(local.contractLabel)) {
      errors.push(`${key} contract label is not in products.json`);
    }
    for (const part of local.joinLabel.split("·")) {
      if (!(facts.join_types || []).includes(part)) errors.push(`${key} join type ${part} is not in products.json`);
    }
  }
  return errors;
};

const applyAll = ({ write }) => {
  const config = loadCallout();
  const links = loadProductLinks();
  const catalogErrors = assertMatchesCatalog(config);
  const reports = [];
  for (const [slug, variantId] of Object.entries(config.posts)) {
    const file = path.join(PROJECT_DIR, "public", "blog", slug, "index.html");
    const original = fs.readFileSync(file, "utf8");
    const { html, pct } = insertBox(original, slug, config, links);
    const copyErrors = assertCopy(config, variantId, visibleBox(html));
    const blocks = html.match(/<!-- mid-callout:start -->/g) || [];
    if (blocks.length !== 1) copyErrors.push(`expected one box, found ${blocks.length}`);
    if (catalogErrors.length || copyErrors.length) {
      reports.push({ slug, variantId, pct, errors: [...catalogErrors, ...copyErrors] });
      continue;
    }
    if (write && html !== original) fs.writeFileSync(file, html);
    reports.push({ slug, variantId, pct: Math.round(pct * 10) / 10, products: config.variants[variantId].products, errors: [] });
  }
  return reports;
};

if (require.main === module) {
  const write = !process.argv.includes("--check");
  try {
    const reports = applyAll({ write });
    let failed = false;
    for (const report of reports) {
      if (report.errors.length) {
        failed = true;
        console.error(`MID FAIL ${report.slug}: ${report.errors.join("; ")}`);
      } else {
        console.log(`${report.pct}%\t${report.variantId}\t${report.products.join(",")}\t${report.slug}`);
      }
    }
    if (failed) process.exitCode = 1;
    else console.log(write ? "MID CALLOUT APPLIED" : "MID CALLOUT CHECK OK");
  } catch (error) {
    console.error(`MID FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  applyAll,
  loadCallout,
  measure,
};
