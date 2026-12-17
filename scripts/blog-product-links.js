// Single source for dn-people.com blog -> dnbn.co.kr product links and UTM tags.
// Both the one-off migration of existing posts (apply-blog-product-links.js) and
// new-post validation (verify-blog.js) read docs/blog/PRODUCT_LINKS.json here.
const fs = require("fs");
const path = require("path");

const PROJECT_DIR = path.join(__dirname, "..");
const CONFIG_RELATIVE_PATH = path.join("docs", "blog", "PRODUCT_LINKS.json");
const DNBN_HOSTS = new Set(["dnbn.co.kr", "www.dnbn.co.kr"]);
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content"];

const loadProductLinks = (projectDir = PROJECT_DIR) => JSON.parse(
  fs.readFileSync(path.join(projectDir, CONFIG_RELATIVE_PATH), "utf8"),
);

const normalizePath = (value) => (value.length > 1 ? value.replace(/\/+$/, "") : value);

const productForPath = (config, pathname) => {
  const normalized = normalizePath(pathname);
  return Object.entries(config.products)
    .find(([, product]) => normalizePath(product.path) === normalized)?.[0];
};

const expectedUtm = (config, productKey, slug, options = {}) => ({
  utm_source: config.utm.utm_source,
  utm_medium: config.utm.utm_medium,
  utm_campaign: productKey,
  utm_content: options.mid ? `${slug}-mid` : slug,
});

const buildProductUrl = (config, productKey, slug, options = {}) => {
  const product = config.products[productKey];
  if (!product) throw new Error(`unknown product key: ${productKey}`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug || "")) throw new Error(`invalid slug: ${slug}`);
  const query = Object.entries(expectedUtm(config, productKey, slug, options))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  return `${config.baseUrl}${product.path}?${query}`;
};

const productLinkText = (config, productKey) => `dnbn.co.kr에서 ${config.products[productKey].label} 보기`;

const escapeHtmlAttribute = (value) => value.replace(/&/g, "&amp;");
const decodeHref = (value) => value.replace(/&amp;/gi, "&");

const parseDnbnHref = (rawHref) => {
  if (!rawHref) return null;
  try {
    const url = new URL(decodeHref(rawHref));
    if (!DNBN_HOSTS.has(url.hostname.toLowerCase())) return null;
    return url;
  } catch {
    return null;
  }
};

const ANCHOR_PATTERN = /(<a\b[^>]*?\bhref\s*=\s*)(["'])([^"']*)\2([^>]*>)([\s\S]*?)(<\/a>)/gi;

// Rewrites only <a href> links. JSON-LD, meta tags, canonical and visible plain text are untouched.
const applyProductLinks = (html, { config, slug, productKey, replaceHomeLinks }) => {
  const product = config.products[productKey];
  if (!product) throw new Error(`unknown product key: ${productKey}`);
  const targetUrl = buildProductUrl(config, productKey, slug);
  const stats = { homeReplaced: 0, utmAdded: 0, textUpdated: 0, alreadyTagged: 0 };

  const output = html.replace(ANCHOR_PATTERN, (match, start, quote, rawHref, rest, text, end) => {
    const url = parseDnbnHref(rawHref);
    if (!url) return match;
    const isHome = url.pathname === "/" && !url.search && !url.hash;
    const isProduct = normalizePath(url.pathname) === normalizePath(product.path);
    if (isProduct && url.search) {
      if (decodeHref(rawHref) === targetUrl) stats.alreadyTagged += 1;
      return match;
    }
    if (!(isProduct && !url.search && !url.hash) && !(isHome && replaceHomeLinks)) return match;

    if (isHome) stats.homeReplaced += 1;
    else stats.utmAdded += 1;
    let nextText = text;
    if (replaceHomeLinks && text.trim() === "dnbn.co.kr") {
      nextText = text.replace("dnbn.co.kr", productLinkText(config, productKey));
      stats.textUpdated += 1;
    }
    return `${start}${quote}${escapeHtmlAttribute(targetUrl)}${quote}${rest}${nextText}${end}`;
  });

  return { html: output, stats };
};

const extractHrefs = (html) => [...html.matchAll(/<a\b[^>]*>/gi)]
  .map((match) => {
    const href = match[0].match(/\bhref\s*=\s*(["'])([^"']*)\1/i);
    return href ? href[2] : null;
  })
  .filter(Boolean);

// Any dnbn.co.kr product link must carry the exact UTM for its product and this slug;
// UTM must never appear on internal dn-people.com links or on non-product dnbn.co.kr links.
const validateProductLinks = (html, slug, config = loadProductLinks()) => {
  const errors = [];
  const productKeys = new Set();
  for (const rawHref of extractHrefs(html)) {
    const decoded = decodeHref(rawHref);
    const url = parseDnbnHref(rawHref);
    if (!url) {
      if (/[?&]utm_/i.test(decoded)) errors.push(`UTM is only allowed on dnbn.co.kr product links: ${decoded}`);
      continue;
    }
    const productKey = productForPath(config, url.pathname);
    const hasUtm = UTM_KEYS.some((key) => url.searchParams.has(key));
    if (!productKey) {
      if (hasUtm) errors.push(`UTM on a dnbn.co.kr link that is not in PRODUCT_LINKS.json: ${decoded}`);
      continue;
    }
    productKeys.add(productKey);
    const allowed = [
      buildProductUrl(config, productKey, slug),
      buildProductUrl(config, productKey, slug, { mid: true }),
    ];
    if (!allowed.includes(decoded))
      errors.push(`product link must equal ${allowed[0]} or ${allowed[1]} (found ${decoded})`);
  }
  return { errors, productKeys: [...productKeys] };
};

const migrationAssignments = (config = loadProductLinks()) => Object.entries(config.migration.bundles)
  .flatMap(([bundle, value]) => Object.entries(value.posts).map(([slug, productKey]) => ({
    bundle,
    slug,
    productKey,
    replaceHomeLinks: value.replaceHomeLinks,
  })));

const formatProductTable = (config = loadProductLinks()) => [
  "| 상품 키 | 경로 | 앵커에 쓸 상품명 | 담당 주제 |",
  "|---|---|---|---|",
  ...Object.entries(config.products).map(([key, product]) =>
    `| \`${key}\` | \`${product.path}\` | ${product.label} | ${product.topics} |`),
].join("\n");

if (require.main === module) {
  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const config = loadProductLinks();
  if (args.includes("--list")) {
    console.log(formatProductTable(config));
  } else if (valueOf("--product") && valueOf("--slug")) {
    const productKey = valueOf("--product");
    const slug = valueOf("--slug");
    console.log(`CTA_URL=${buildProductUrl(config, productKey, slug)}`);
    console.log(`CTA_LINK_TEXT=${productLinkText(config, productKey)}`);
  } else {
    console.error("usage: node scripts/blog-product-links.js --list | --product <key> --slug <slug>");
    process.exitCode = 1;
  }
}

module.exports = {
  applyProductLinks,
  buildProductUrl,
  formatProductTable,
  loadProductLinks,
  migrationAssignments,
  productForPath,
  productLinkText,
  validateProductLinks,
};
