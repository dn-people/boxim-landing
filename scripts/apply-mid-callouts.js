// Inserts the shared mid-article box from docs/blog/MID_CALLOUT.json.
// Product names, prices and conditions live only in that file. Re-run after
// editing it: npm run blog:mid-callout
const fs = require("fs");
const path = require("path");
const { buildProductUrl, loadProductLinks } = require("./blog-product-links");

const PROJECT_DIR = path.join(__dirname, "..");
const CALLOUT_PATH = path.join(PROJECT_DIR, "docs", "blog", "MID_CALLOUT.json");
const PRODUCTS_JSON = "C:\\Users\\USER\\Downloads\\dnbn_shorts\\_ops\\config\\products.json";
const BANNED_PHRASES = ["지금 바로", "놓치지 마세요", "—", "–", "체감가"];
const BOX_STYLE = "background:#fafafa;border:1px solid #e6eaf2;border-radius:8px;padding:18px 20px;margin:24px 0;max-width:100%;box-sizing:border-box;overflow-wrap:anywhere";
const BUTTON_PRIMARY = "display:block;box-sizing:border-box;width:100%;max-width:100%;background:#0159fb;color:#fff;text-decoration:none;border:1px solid #0159fb;border-radius:8px;padding:10px 14px;font-weight:800;font-size:15px;line-height:1.45;text-align:center;overflow-wrap:anywhere";
const BUTTON_SECONDARY = "display:block;box-sizing:border-box;width:100%;max-width:100%;background:#fff;color:#0159fb;text-decoration:none;border:1px solid #0159fb;border-radius:8px;padding:10px 14px;font-weight:800;font-size:15px;line-height:1.45;text-align:center;overflow-wrap:anywhere";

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
  const month = /^(\d{4})-(\d{2})-/.exec(config.effectiveUntil);
  if (!month) throw new Error(`invalid effectiveUntil: ${config.effectiveUntil}`);
  const products = {};
  for (const [key, product] of Object.entries(config.products)) {
    products[key] = {
      ...product,
      monthlyFeeLabel: formatWon(product.monthlyFeeWon),
      totalBenefitLabel: formatWon(product.totalBenefitWon),
      sktBenefitLabel: formatWon(product.sktBenefitWon),
      dnbnBenefitLabel: formatWon(product.dnbnBenefitWon),
    };
  }
  const scope = {
    effectiveUntilLabel: until,
    openingBasisLabel: `${month[1]}년 ${Number(month[2])}월 개통 기준이에요.`,
    ...products,
    products,
  };
  scope.benefitLine = fill(config.benefitLine, scope);
  return scope;
};

const renderBox = ({ config, links, slug, variantId, indent, newline }) => {
  const variant = config.variants[variantId];
  if (!variant) throw new Error(`unknown variant ${variantId}`);
  const scope = productScope(config);
  const title = fill(variant.title, scope);
  const lines = variant.lines.map((line) => fill(line, scope));
  const fine = (variant.fine || config.fine).map((line) => fill(line, scope));
  const pad = `${indent}  `;
  const buttons = variant.products.map((productKey, index) => {
    const linked = links.products[productKey];
    if (!linked) throw new Error(`unknown product link ${productKey}`);
    const label = `${linked.label} 보기`;
    const href = escapeHtml(buildProductUrl(links, productKey, slug, { mid: true }));
    const style = index === 0 ? BUTTON_PRIMARY : BUTTON_SECONDARY;
    return `${pad}  <a href="${href}" target="_blank" rel="noopener" style="${style}">${escapeHtml(label)}</a>`;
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

const headingAfterBox = (html) => {
  const match = html.match(/<!-- mid-callout:end -->\s*<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
  return match ? stripTags(match[1]) : null;
};

const findHeading = (article, headingText) => {
  const matches = [...article.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi)];
  return matches.find((match) => stripTags(match[0]) === headingText) || null;
};

const insertBox = (html, slug, config, links) => {
  const keptHeading = headingAfterBox(html);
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
  let cut;
  let indent;
  if (keptHeading) {
    const heading = findHeading(article, keptHeading);
    if (!heading) throw new Error(`${slug} lost the heading after the box`);
    const lineBreak = article.lastIndexOf("\n", heading.index - 1);
    cut = lineBreak + 1;
    indent = article.slice(cut, heading.index);
  } else {
    const spot = chooseInsertion(article, stripTags(probe).length);
    const lineBreak = article.lastIndexOf("\n", spot.index - 1);
    cut = lineBreak + 1;
    indent = article.slice(cut, spot.index);
  }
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
  if (!placed.afterSummary) throw new Error(`${slug} box is before the summary answer`);
  if (!keptHeading && (placed.pct < 25 || placed.pct > 45)) {
    throw new Error(`${slug} box landed at ${placed.pct.toFixed(1)}%`);
  }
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
  const required = ["동네방네", "dnbn.co.kr", "반환될 수 있", "개통 기준이에요", "무약정", "신규가입", "번호이동"];
  const cited = citedFacts(config, variantId);
  for (const [, product] of cited) {
    required.push(
      formatWon(product.monthlyFeeWon),
      formatWon(product.totalBenefitWon),
      formatWon(product.sktBenefitWon),
      formatWon(product.dnbnBenefitWon),
    );
    if (product.ageLabel) required.push(product.ageLabel);
  }
  for (const phrase of required) {
    if (!text.includes(phrase)) errors.push(`missing disclosure: ${phrase}`);
  }
  const sentences = text.split(/(?<=\.)\s+/);
  for (const sentence of sentences) {
    const namesPlan = sentence.includes("티다48") || sentence.includes("0청년");
    if (namesPlan && sentence.includes("알뜰폰")) errors.push("SKT plan is called 알뜰폰");
  }
  const wonAmounts = [...text.matchAll(/\d{1,3}(?:,\d{3})+원/g)].map((match) => match[0]);
  const allowed = new Set(cited.flatMap(([, product]) => [
    formatWon(product.monthlyFeeWon),
    formatWon(product.totalBenefitWon),
    formatWon(product.sktBenefitWon),
    formatWon(product.dnbnBenefitWon),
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
    const sktShare = facts.skt_first_month_refund_won + facts.skt_monthly_benefit_won * 5;
    const allowedBenefits = new Set(catalog.products[catalogKey]?.advertising_claims?.allowed_benefit_wons || []);
    const expect = [
      [local.name, facts.name, "name"],
      [local.monthlyFeeWon, facts.monthly_fee_won, "monthly fee"],
      [local.totalBenefitWon, facts.total_benefit_won, "total benefit"],
      [local.dnbnBenefitWon, facts.dnbn_benefit_won, "dnbn benefit"],
      [local.sktBenefitWon, sktShare, "skt benefit (first month + 5 months)"],
      [local.data, facts.data, "data"],
      [config.effectiveUntil, facts.effective_until, "effective until"],
    ];
    if (facts.skt_benefit_total_won != null && facts.skt_first_month_refund_won + facts.skt_benefit_total_won !== sktShare) {
      errors.push(`${key} skt share does not equal first month plus skt_benefit_total_won`);
    }
    if (local.sktBenefitWon + local.dnbnBenefitWon !== local.totalBenefitWon) {
      errors.push(`${key} total benefit is not skt share plus dnbn share`);
    }
    for (const amount of [local.totalBenefitWon, local.sktBenefitWon, local.dnbnBenefitWon]) {
      if (!allowedBenefits.has(amount)) errors.push(`${key} benefit ${amount} is not an allowed benefit in products.json`);
    }
    if (local.dataAmountLabel && !String(facts.data).includes(local.dataAmountLabel)) {
      errors.push(`${key} data amount label is not in products.json data`);
    }
    if (local.throttleLabel && !String(facts.data).includes(local.throttleLabel)) {
      errors.push(`${key} throttle label is not in products.json data`);
    }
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

const stripUnlisted = (config, write) => {
  const blogDir = path.join(PROJECT_DIR, "public", "blog");
  const removed = [];
  for (const name of fs.readdirSync(blogDir)) {
    if (config.posts[name]) continue;
    const file = path.join(blogDir, name, "index.html");
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, "utf8");
    if (!html.includes("<!-- mid-callout:start -->")) continue;
    const next = removeBox(html);
    if (next === html) continue;
    if (write) fs.writeFileSync(file, next);
    removed.push(name);
  }
  return removed;
};

const applyAll = ({ write }) => {
  const config = loadCallout();
  const links = loadProductLinks();
  const catalogErrors = assertMatchesCatalog(config);
  const reports = [];
  for (const slug of stripUnlisted(config, write && catalogErrors.length === 0)) {
    reports.push({
      slug,
      variantId: "removed",
      pct: null,
      products: [],
      errors: write ? [] : ["box remains on a post that is no longer listed"],
    });
  }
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
      } else if (report.variantId === "removed") {
        console.log(`REMOVED\t${report.slug}`);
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
