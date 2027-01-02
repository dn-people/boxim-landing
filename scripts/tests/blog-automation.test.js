const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const sharp = require("sharp");

const projectDir = path.join(__dirname, "..", "..");
const {
  computeMergeMode,
  evaluateDate,
  loadRunGate,
  parsePublishedRows,
} = require("../check-blog-run-gates");
const {
  computeCategoryDiversity,
  validateCategoryPlan,
} = require("../blog-categories");
const { generateThumbnail } = require("../generate-blog-thumbnail");
const {
  validateArticle,
  validatePublicationDiff,
  validatePublicationFiles,
} = require("../verify-blog");
const {
  LIGHT39,
  applyAll,
  loadRelated,
  validateRelated,
} = require("../apply-related-links");
const { parsePublishedRows: parseTopicRows } = require("../blog-categories");

const policy = JSON.parse(fs.readFileSync(
  path.join(projectDir, "docs", "blog", "AUTOMATION_POLICY.json"),
  "utf8",
));
const calendar = JSON.parse(fs.readFileSync(
  path.join(projectDir, "docs", "blog", "holidays", "2026.json"),
  "utf8",
));
const publicationSlug = "used-iphone-activation-lock";

const createPublicationFixture = () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "dnbn-publication-"));
  const copy = (relativePath) => {
    const source = path.join(projectDir, relativePath);
    const destination = path.join(fixtureDir, relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
  };

  [
    "docs/blog/AUTOMATION_POLICY.json",
    "docs/blog/TOPICS.md",
    "public/blog/index.html",
    `public/blog/${publicationSlug}/index.html`,
    `public/blog/assets/${publicationSlug}.png`,
    `public/blog/assets/${publicationSlug}-setup.png`,
    `public/blog/assets/${publicationSlug}-checklist.png`,
    "public/sitemap.xml",
    "public/rss.xml",
  ].forEach(copy);
  const articleFile = path.join(fixtureDir, "public", "blog", publicationSlug, "index.html");
  const originalArticle = fs.readFileSync(articleFile, "utf8");
  const categorizedArticle = originalArticle
    .replace(
      '<meta name="robots" content="index,follow,max-snippet:-1,max-image-preview:large,max-video-preview:-1" />',
      '<meta name="robots" content="index,follow,max-snippet:-1,max-image-preview:large,max-video-preview:-1" />\n    <meta name="dnbn:category" content="it-tech" />',
    )
    .replace(
      '"image":"https://dn-people.com/blog/assets/used-iphone-activation-lock.png",',
      '"image":"https://dn-people.com/blog/assets/used-iphone-activation-lock.png",\n            "articleSection":"IT·테크",',
    );
  assert.notEqual(categorizedArticle, originalArticle);
  fs.writeFileSync(articleFile, categorizedArticle);
  return fixtureDir;
};

const publicationChanges = () => [
  { status: "A", path: `public/blog/${publicationSlug}/index.html` },
  { status: "A", path: `public/blog/assets/${publicationSlug}.png` },
  { status: "A", path: `public/blog/assets/${publicationSlug}-setup.png` },
  { status: "A", path: `public/blog/assets/${publicationSlug}-checklist.png` },
  { status: "M", path: "public/blog/index.html" },
  { status: "M", path: "public/sitemap.xml" },
  { status: "M", path: "docs/blog/TOPICS.md" },
  { status: "M", path: "public/rss.xml" },
];

test("run gate distinguishes weekends, holidays, and business days", () => {
  assert.equal(evaluateDate("2026-07-18", calendar).status, "SKIPPED_WEEKEND");
  assert.equal(evaluateDate("2026-07-17", calendar).status, "SKIPPED_HOLIDAY");
  assert.equal(evaluateDate("2026-07-16", calendar).status, "ELIGIBLE_BUSINESS_DAY");
});

test("run gate fails closed when an annual calendar is missing", () => {
  const result = loadRunGate({ projectDir, date: "2028-01-04" });
  assert.equal(result.status, "BLOCKED");
  assert.match(result.reason, /calendar missing/);
});

test("2027 calendar lets 1/4 through and skips substitute holidays", () => {
  const calendar2027 = JSON.parse(fs.readFileSync(
    path.join(projectDir, "docs", "blog", "holidays", "2027.json"),
    "utf8",
  ));
  assert.equal(calendar2027.verifiedAt, "2027-01-02");
  assert.equal(evaluateDate("2027-01-04", calendar2027).status, "ELIGIBLE_BUSINESS_DAY");
  assert.equal(evaluateDate("2027-02-09", calendar2027).status, "SKIPPED_HOLIDAY");
  assert.equal(evaluateDate("2027-05-03", calendar2027).status, "SKIPPED_HOLIDAY");
  const openDay = loadRunGate({ projectDir, date: "2027-01-04" });
  assert.notEqual(openDay.status, "BLOCKED");
  assert.equal(loadRunGate({ projectDir, date: "2027-02-09" }).status, "SKIPPED_HOLIDAY");
  assert.equal(loadRunGate({ projectDir, date: "2027-05-03" }).status, "SKIPPED_HOLIDAY");
});

test("run gate detects an already published date", () => {
  const result = loadRunGate({ projectDir, date: "2026-07-15" });
  assert.equal(result.status, "NO_OP_ALREADY_PUBLISHED");
});

test("category plan covers every published card and keeps two backlog topics per category", () => {
  const topics = fs.readFileSync(path.join(projectDir, "docs", "blog", "TOPICS.md"), "utf8");
  const listing = fs.readFileSync(path.join(projectDir, "public", "blog", "index.html"), "utf8");
  const result = validateCategoryPlan({ topics, listing, policy });
  assert.deepEqual(result.errors, []);
  assert.ok(result.publishedRows.length >= policy.manualReview.baselinePublishedSlugs.length);
  assert.ok(Object.values(result.backlogCounts).every(
    (count) => count >= policy.contentDiversity.minimumBacklogPerCategory,
  ));
});

test("category diversity prioritizes rental and product reviews for an imbalanced window", () => {
  const rows = [
    ...Array.from({ length: 3 }, (_, index) => ({ slug: `it-tech-${index}`, category: "it-tech" })),
    ...Array.from({ length: 4 }, (_, index) => ({ slug: `carrier-${index}`, category: "carrier-issues" })),
    ...Array.from({ length: 3 }, (_, index) => ({ slug: `buying-${index}`, category: "buying-guides" })),
  ];
  const diversity = computeCategoryDiversity(rows, policy);
  assert.deepEqual(diversity.counts, {
    "it-tech": 3,
    "carrier-issues": 4,
    rental: 0,
    "product-reviews": 0,
    "buying-guides": 3,
  });
  assert.deepEqual(diversity.recommendedCategories, ["rental", "product-reviews"]);
  assert.equal(diversity.nextCategory, "rental");
});

test("category diversity excludes a category after two consecutive publications", () => {
  const rows = [
    { slug: "latest-rental-guide", category: "rental" },
    { slug: "previous-rental-guide", category: "rental" },
    { slug: "older-buying-guide", category: "buying-guides" },
  ];
  const diversity = computeCategoryDiversity(rows, policy);
  assert.equal(diversity.consecutiveCount, 2);
  assert.ok(!diversity.recommendedCategories.includes("rental"));
});

test("category plan rejects a listing card assigned to a different category", () => {
  const topics = fs.readFileSync(path.join(projectDir, "docs", "blog", "TOPICS.md"), "utf8");
  const listing = fs.readFileSync(path.join(projectDir, "public", "blog", "index.html"), "utf8")
    .replace('data-category="it-tech" href="/blog/galaxy-battery-self-check/"',
      'data-category="rental" href="/blog/galaxy-battery-self-check/"');
  const result = validateCategoryPlan({ topics, listing, policy });
  assert.ok(result.errors.some((error) => error.includes("galaxy-battery-self-check")));
});

test("manual review switches after the configured post-rollout publications", () => {
  const baselineRows = policy.manualReview.baselinePublishedSlugs.map((slug, index) => ({
    date: `2026-06-${String(index + 1).padStart(2, "0")}`,
    slug,
  }));
  assert.equal(computeMergeMode(baselineRows, policy).mergeMode, "MANUAL_REVIEW");
  const newRows = Array.from({ length: policy.manualReview.requiredPublishedPosts }, (_, index) => ({
    date: `2026-07-${20 + index}`,
    slug: `new-topic-guide-${index}`,
  }));
  const result = computeMergeMode([...baselineRows, ...newRows], policy);
  assert.equal(result.mergeMode, "AUTO_MERGE_ELIGIBLE");
  assert.equal(result.remainingManualReviews, 0);
});

test("deterministic thumbnail fallback creates an exact PNG", async () => {
  const temporaryDir = fs.mkdtempSync(path.join(os.tmpdir(), "dnbn-thumbnail-"));
  const output = path.join(temporaryDir, "sample-topic-guide.png");
  try {
    await generateThumbnail({
      slug: "sample-topic-guide",
      pillar: "요금제 선택",
      output,
      projectDir,
    });
    const metadata = await sharp(output).metadata();
    assert.equal(metadata.format, "png");
    assert.equal(metadata.width, 1200);
    assert.equal(metadata.height, 630);
  } finally {
    fs.rmSync(temporaryDir, { recursive: true, force: true });
  }
});

test("current automated article satisfies the new blog validator", async () => {
  const result = await validatePublicationFiles({
    projectDir,
    slug: publicationSlug,
    requireInlineImages: true,
  });
  assert.deepEqual(result.errors, []);
});

test("publication validation accepts six core artifacts and two inline visuals", async () => {
  const fixtureDir = createPublicationFixture();
  try {
    const result = await validatePublicationDiff({
      projectDir: fixtureDir,
      changes: publicationChanges(),
    });
    assert.deepEqual(result.errors, []);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("publication validation requires the published source RSS change", async () => {
  const fixtureDir = createPublicationFixture();
  try {
    const result = await validatePublicationDiff({
      projectDir: fixtureDir,
      changes: publicationChanges().filter(({ path: changedPath }) => changedPath !== "public/rss.xml"),
    });
    assert.ok(result.errors.some((error) =>
      error.includes("missing publication paths: public/rss.xml")));
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("publication validation rejects a non-1200x630 thumbnail", async () => {
  const fixtureDir = createPublicationFixture();
  const imageFile = path.join(fixtureDir, "public", "blog", "assets", `${publicationSlug}.png`);
  try {
    fs.rmSync(imageFile);
    await sharp({
      create: { width: 1200, height: 629, channels: 4, background: "#0159fb" },
    }).png().toFile(imageFile);
    const result = await validatePublicationFiles({ projectDir: fixtureDir, slug: publicationSlug });
    assert.ok(result.errors.some((error) => error.includes("1200x630 PNG")));
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("publication validation rejects an unexpected changed file", async () => {
  const fixtureDir = createPublicationFixture();
  try {
    const result = await validatePublicationDiff({
      projectDir: fixtureDir,
      changes: [...publicationChanges(), { status: "A", path: "docs/blog/unexpected.md" }],
    });
    assert.ok(result.errors.some((error) => error.includes("unexpected publication paths")));
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("publication validation rejects multiple new articles", async () => {
  const result = await validatePublicationDiff({
    projectDir,
    changes: [
      { status: "A", path: `public/blog/${publicationSlug}/index.html` },
      { status: "A", path: "public/blog/second-topic-guide/index.html" },
    ],
  });
  assert.deepEqual(result.errors, ["publication diff adds 2 articles; expected one"]);
});

test("FAQ JSON-LD mismatch is rejected", () => {
  const articleFile = path.join(
    projectDir,
    "public",
    "blog",
    publicationSlug,
    "index.html",
  );
  const html = fs.readFileSync(articleFile, "utf8");
  const broken = html.replace(
    '"text":"아니요. 나의 찾기로 활성화 잠금이 켜진 기기는 단순히 지워도 이전 소유자의 계정 연결이 남을 수 있습니다.',
    '"text":"본문과 다른 답변입니다.',
  );
  assert.notEqual(broken, html);
  const result = validateArticle({ html: broken, slug: publicationSlug, policy });
  assert.ok(result.errors.some((error) => error.includes("FAQ JSON-LD mismatch")));
});

const {
  applyProductLinks,
  buildProductUrl,
  formatProductTable,
  loadProductLinks,
  migrationAssignments,
  validateProductLinks,
} = require("../blog-product-links");

const productLinks = loadProductLinks(projectDir);
const readArticle = (slug) => fs.readFileSync(
  path.join(projectDir, "public", "blog", slug, "index.html"),
  "utf8",
);
const publishedSlugs = () => fs.readdirSync(path.join(projectDir, "public", "blog"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()
    && fs.existsSync(path.join(projectDir, "public", "blog", entry.name, "index.html")))
  .map((entry) => entry.name);

test("product URLs follow the approved UTM format", () => {
  assert.equal(
    buildProductUrl(productLinks, "zem_smart", "child-data-cutoff-check"),
    "https://dnbn.co.kr/mvno/detail/mno-zem-smart?utm_source=dnpeople&utm_medium=blog&utm_campaign=zem_smart&utm_content=child-data-cutoff-check",
  );
  assert.deepEqual(Object.keys(productLinks.products), [
    "tida48", "youth48", "light39", "zem_smart", "skt_plans",
    "mvno_hub", "promo_end", "internet", "contract_phone", "rental",
  ]);
  assert.throws(() => buildProductUrl(productLinks, "unknown", "child-data-cutoff-check"));
});

test("agent prompt product table matches PRODUCT_LINKS.json", () => {
  const prompt = fs.readFileSync(path.join(projectDir, "docs", "blog", "AGENT_PROMPT.md"), "utf8")
    .replace(/\r\n/g, "\n");
  const table = prompt.match(/<!-- PRODUCT_LINKS_TABLE:START -->\n([\s\S]*?)\n<!-- PRODUCT_LINKS_TABLE:END -->/);
  assert.ok(table, "product table markers are missing");
  assert.equal(table[1], formatProductTable(productLinks));
  const template = fs.readFileSync(path.join(projectDir, "docs", "blog", "TEMPLATE.html"), "utf8");
  assert.match(template, /<a href="\{\{CTA_URL\}\}"[^>]*>\{\{CTA_LINK_TEXT\}\}<\/a>/);
});

test("every published article uses exact UTM on dnbn.co.kr product links only", () => {
  for (const slug of publishedSlugs()) {
    const html = readArticle(slug);
    assert.deepEqual(validateProductLinks(html, slug, productLinks).errors, [], slug);
    assert.ok(!/<link\b[^>]*canonical[^>]*utm_/i.test(html), `${slug} canonical has UTM`);
    assert.ok(!/"url":\s*"[^"]*utm_/.test(html), `${slug} JSON-LD url has UTM`);
  }
  for (const file of ["sitemap.xml", "rss.xml", "llms.txt"]) {
    assert.ok(!fs.readFileSync(path.join(projectDir, "public", file), "utf8").includes("utm_"), file);
  }
});

test("migrated articles link their assigned product and the migration is idempotent", () => {
  const midCallouts = JSON.parse(fs.readFileSync(
    path.join(projectDir, "docs", "blog", "MID_CALLOUT.json"),
    "utf8",
  ));
  const counts = {};
  for (const assignment of migrationAssignments(productLinks)) {
    const html = readArticle(assignment.slug);
    const { productKeys } = validateProductLinks(html, assignment.slug, productLinks);
    const extras = new Set(
      (midCallouts.variants[midCallouts.posts[assignment.slug]] || {}).products || [],
    );
    assert.ok(productKeys.includes(assignment.productKey), assignment.slug);
    for (const productKey of productKeys) {
      assert.ok(
        productKey === assignment.productKey || extras.has(productKey),
        `${assignment.slug} unexpected product ${productKey}`,
      );
    }
    if (assignment.replaceHomeLinks)
      assert.ok(!/<a\b[^>]*href="https:\/\/dnbn\.co\.kr\/"/.test(html), `${assignment.slug} keeps a home link`);
    const reapplied = applyProductLinks(html, { config: productLinks, ...assignment });
    assert.equal(reapplied.html, html, `${assignment.slug} is not idempotent`);
    counts[assignment.bundle] = (counts[assignment.bundle] || 0) + 1;
  }
  assert.deepEqual(counts, { A: 15, B: 4, C: 13, D: 14 });
});

test("mid-article product links may use the slug-mid content slot", () => {
  const slug = "sample-topic-check";
  const mid = buildProductUrl(productLinks, "tida48", slug, { mid: true });
  assert.equal(
    mid,
    "https://dnbn.co.kr/mvno/detail/mno-tida-48?utm_source=dnpeople&utm_medium=blog&utm_campaign=tida48&utm_content=sample-topic-check-mid",
  );
  assert.deepEqual(validateProductLinks(`<a href="${mid.replace(/&/g, "&amp;")}"></a>`, slug, productLinks).errors, []);
  const wrong = mid.replace("utm_content=sample-topic-check-mid", "utm_content=sample-topic-check-top");
  assert.equal(validateProductLinks(`<a href="${wrong}"></a>`, slug, productLinks).errors.length, 1);
});

test("mid callout posts keep one generated box and slug-mid links", () => {
  const midCallouts = JSON.parse(fs.readFileSync(
    path.join(projectDir, "docs", "blog", "MID_CALLOUT.json"),
    "utf8",
  ));
  for (const [slug, variantId] of Object.entries(midCallouts.posts)) {
    const html = readArticle(slug);
    const blocks = html.match(/<!-- mid-callout:start -->[\s\S]*?<!-- mid-callout:end -->/g) || [];
    assert.equal(blocks.length, 1, slug);
    const variant = midCallouts.variants[variantId];
    for (const productKey of variant.products) {
      const url = buildProductUrl(productLinks, productKey, slug, { mid: true }).replace(/&/g, "&amp;");
      assert.ok(blocks[0].includes(url), `${slug} ${productKey}`);
    }
    assert.equal((html.match(/utm_content=[^"'&\s]+-mid/g) || []).length, variant.products.length, slug);
  }
});

test("product link validation rejects missing, mismatched, and internal UTM", () => {
  const slug = "sample-topic-check";
  const link = (href) => `<a href="${href}" target="_blank" rel="noopener">x</a>`;
  const good = buildProductUrl(productLinks, "internet", slug).replace(/&/g, "&amp;");
  assert.deepEqual(validateProductLinks(link(good), slug, productLinks).errors, []);
  assert.deepEqual(validateProductLinks(link("https://dnbn.co.kr/"), slug, productLinks).errors, []);
  assert.equal(validateProductLinks(link("https://dnbn.co.kr/internet"), slug, productLinks).errors.length, 1);
  assert.equal(validateProductLinks(
    link(buildProductUrl(productLinks, "internet", "other-topic-check")), slug, productLinks,
  ).errors.length, 1);
  assert.equal(validateProductLinks(
    link("https://dnbn.co.kr/internet?utm_source=dnpeople&utm_medium=blog&utm_campaign=rental&utm_content=sample-topic-check"),
    slug,
    productLinks,
  ).errors.length, 1);
  assert.equal(validateProductLinks(link("/blog/?utm_source=dnpeople"), slug, productLinks).errors.length, 1);
  assert.equal(validateProductLinks(link("https://dnbn.co.kr/company?utm_source=dnpeople"), slug, productLinks).errors.length, 1);
});

test("related links list only published posts with balanced inbound counts", () => {
  const slugs = parseTopicRows(fs.readFileSync(path.join(projectDir, "docs", "blog", "TOPICS.md"), "utf8"))
    .map((row) => row.slug);
  const related = loadRelated();
  const { errors, inbound } = validateRelated(related, slugs);
  assert.deepEqual(errors, []);
  for (const slug of Object.keys(related)) {
    assert.ok(slugs.includes(slug), `${slug} is listed but not published`);
    assert.equal(related[slug].length, 3);
    assert.equal(new Set(related[slug]).size, 3);
    assert.ok(!related[slug].includes(slug));
    for (const target of related[slug]) {
      assert.ok(slugs.includes(target));
      assert.ok(fs.existsSync(path.join(projectDir, "public", "blog", target, "index.html")));
      assert.ok(!LIGHT39.has(target));
    }
    if (LIGHT39.has(slug)) assert.equal(inbound[slug], 0);
    else {
      assert.ok(inbound[slug] >= 3);
      assert.ok(inbound[slug] <= 9);
    }
  }
});

test("a published post missing from RELATED_LINKS.json is not an error", () => {
  const slugs = parseTopicRows(fs.readFileSync(path.join(projectDir, "docs", "blog", "TOPICS.md"), "utf8"))
    .map((row) => row.slug);
  const withNewPost = [...slugs, "brand-new-unlisted-post"];
  assert.deepEqual(validateRelated(loadRelated(), withNewPost).errors, []);
  assert.deepEqual(applyAll({ write: false, slugs: withNewPost }).errors, []);
});

test("related links reject listed posts that break the rules", () => {
  const slugs = parseTopicRows(fs.readFileSync(path.join(projectDir, "docs", "blog", "TOPICS.md"), "utf8"))
    .map((row) => row.slug);
  const related = loadRelated();
  const [slug] = Object.keys(related);
  const [a, b, c] = related[slug];
  const errorsFor = (changes) => validateRelated({ ...related, ...changes }, slugs).errors;
  assert.ok(errorsFor({ "not-published": [a, b, c] }).includes("unknown slug not-published"));
  assert.ok(errorsFor({ [slug]: [a, b] }).includes(`${slug} needs exactly 3 related links`));
  assert.ok(errorsFor({ [slug]: [a, a, b] }).includes(`${slug} has duplicate related links`));
  assert.ok(errorsFor({ [slug]: [a, b, slug] }).includes(`${slug} links to itself`));
  assert.ok(errorsFor({ [slug]: [a, b, "not-published"] }).includes(`${slug} -> missing not-published`));
  const [light39] = LIGHT39;
  assert.ok(errorsFor({ [slug]: [a, b, light39] }).includes(`${light39} inbound 1, expected 0`));
});

test("related-link apply leaves applied posts unchanged with three live article links", () => {
  const { reports, errors } = applyAll({ write: false });
  assert.deepEqual(errors, []);
  assert.equal(reports.length, Object.keys(loadRelated()).length);
  assert.deepEqual(reports.filter((report) => report.errors.length), []);
  assert.deepEqual(reports.filter((report) => report.changed), []);
  for (const report of reports) {
    const html = fs.readFileSync(path.join(projectDir, "public", "blog", report.slug, "index.html"), "utf8");
    const nav = html.match(/<nav\b[^>]*class=["'][^"']*\brelated-posts\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i);
    assert.ok(nav);
    const hrefs = [...nav[1].matchAll(/href="(\/blog\/[a-z0-9-]+\/)"/g)].map((match) => match[1]);
    assert.equal(hrefs.length, 3);
  }
});

test("new-article validation requires the related-posts box", async () => {
  const current = await validatePublicationFiles({
    projectDir,
    slug: publicationSlug,
    requireInlineImages: true,
  });
  assert.deepEqual(current.errors, []);

  const fixtureDir = createPublicationFixture();
  const articleFile = path.join(fixtureDir, "public", "blog", publicationSlug, "index.html");
  try {
    const html = fs.readFileSync(articleFile, "utf8");
    const stripped = html.replace(/<nav\b[^>]*class=["'][^"']*\brelated-posts\b[^"']*["'][^>]*>[\s\S]*?<\/nav>/i, "");
    assert.notEqual(stripped, html);
    fs.writeFileSync(articleFile, stripped);
    const missingBox = await validatePublicationFiles({
      projectDir: fixtureDir,
      slug: publicationSlug,
      requireInlineImages: true,
    });
    assert.ok(missingBox.errors.some((error) => error.includes("related-posts box is missing")));

    const oldPostCheck = await validatePublicationFiles({
      projectDir: fixtureDir,
      slug: publicationSlug,
    });
    assert.equal(oldPostCheck.errors.some((error) => error.includes("related-posts box is missing")), false);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});
