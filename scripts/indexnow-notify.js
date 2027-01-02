const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const HOST = "dn-people.com";
const SITE = `https://${HOST}`;
const INDEXNOW_ENDPOINTS = [
  "https://api.indexnow.org/indexnow",
  "https://searchadvisor.naver.com/indexnow",
];
const MAX_URLS = 100;
const KEY_CHECK_ATTEMPTS = 12;
const KEY_CHECK_INTERVAL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 15_000;
const RETRY_DELAY_MS = 5_000;
const KEY_FILE_RE = /^[0-9a-f]{32}\.txt$/;
const BLOG_POST_RE = /^public\/blog\/([^/]+)\/index\.html$/;

const defaultRoot = path.join(__dirname, "..");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const parseArgs = (argv) => {
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--base") {
      args.base = argv[i + 1];
      i += 1;
    } else if (token === "--head") {
      args.head = argv[i + 1];
      i += 1;
    }
  }
  return args;
};

const toPosix = (filePath) => filePath.replace(/\\/g, "/");

const encodePageUrl = (url) => encodeURI(url);

const blogPostUrl = (name) => encodePageUrl(`${SITE}/blog/${name}/`);

const parseSitemapUrls = (xml) => {
  const urls = new Set();
  for (const match of xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/g)) {
    const loc = match[1].trim();
    urls.add(loc);
    urls.add(encodePageUrl(loc));
    try {
      urls.add(decodeURI(loc));
    } catch {
      // Keep the original loc when it is not valid URI encoding.
    }
  }
  return urls;
};

const sitemapHas = (sitemapUrls, url) => {
  if (sitemapUrls.has(url)) return true;
  try {
    return sitemapUrls.has(decodeURI(url));
  } catch {
    return false;
  }
};

const parseNameStatus = (output) => {
  const changes = [];
  const text = String(output || "");
  if (!text) return changes;

  if (text.includes("\0")) {
    const parts = text.split("\0").filter((part) => part.length > 0);
    for (let i = 0; i < parts.length; ) {
      const status = parts[i];
      if (!status) break;
      if (status.startsWith("R") || status.startsWith("C")) {
        changes.push({ status: "D", path: toPosix(parts[i + 1] || "") });
        changes.push({ status: "A", path: toPosix(parts[i + 2] || "") });
        i += 3;
      } else {
        changes.push({ status: status[0], path: toPosix(parts[i + 1] || "") });
        i += 2;
      }
    }
    return changes;
  }

  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const status = parts[0] || "";
    if (status.startsWith("R") || status.startsWith("C")) {
      changes.push({ status: "D", path: toPosix(parts[1] || "") });
      changes.push({ status: "A", path: toPosix(parts[2] || "") });
    } else {
      changes.push({ status: status[0], path: toPosix(parts[1] || "") });
    }
  }
  return changes;
};

const gitDiffNameStatus = (root, base, head) => {
  const output = execFileSync(
    "git",
    ["diff", "--name-status", "-z", "--find-renames", base, head],
    { cwd: root, encoding: "utf8" },
  );
  return parseNameStatus(output);
};

const readSitemap = (root) => {
  const sitemapPath = path.join(root, "public", "sitemap.xml");
  if (!fs.existsSync(sitemapPath)) return new Set();
  return parseSitemapUrls(fs.readFileSync(sitemapPath, "utf8"));
};

const collectNotifyUrls = (changes, sitemapUrls) => {
  const urls = new Set();
  let listingChanged = false;
  let homeChanged = false;

  for (const change of changes) {
    const filePath = change.path;
    const postMatch = filePath.match(BLOG_POST_RE);
    if (postMatch) {
      const url = blogPostUrl(postMatch[1]);
      if (change.status === "D" || sitemapHas(sitemapUrls, url)) urls.add(url);
      continue;
    }
    if (filePath === "public/blog/index.html") listingChanged = true;
    if (filePath === "public/index.html" || filePath.startsWith("src/")) homeChanged = true;
  }

  if (listingChanged) {
    const listingUrl = `${SITE}/blog/`;
    if (sitemapHas(sitemapUrls, listingUrl)) urls.add(listingUrl);
  }
  if (homeChanged) {
    const homeUrl = `${SITE}/`;
    if (sitemapHas(sitemapUrls, homeUrl)) urls.add(homeUrl);
  }

  return [...urls].sort();
};

const findKeyFile = (root) => {
  const publicDir = path.join(root, "public");
  if (!fs.existsSync(publicDir)) return null;
  const names = fs.readdirSync(publicDir).filter((name) => KEY_FILE_RE.test(name));
  if (names.length !== 1) return null;
  const fileName = names[0];
  const key = fs.readFileSync(path.join(publicDir, fileName), "utf8");
  if (key !== fileName.slice(0, 32)) return null;
  return { key, fileName };
};

const fetchWithTimeout = async (fetchImpl, url, options = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const isRetryableStatus = (status) => status === 429 || status >= 500;

const isSuccessStatus = (status) => status === 200 || status === 202;

const waitForKeyFile = async ({ key, fileName, fetchImpl, sleepImpl, log }) => {
  const keyUrl = `${SITE}/${fileName}`;
  for (let attempt = 1; attempt <= KEY_CHECK_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetchWithTimeout(fetchImpl, keyUrl, { method: "GET" });
      const body = typeof response.text === "function" ? await response.text() : "";
      if (response.status === 200 && String(body).trim() === key) return true;
    } catch {
      // Treat network errors and timeouts as "not visible yet".
    }
    if (attempt < KEY_CHECK_ATTEMPTS) await sleepImpl(KEY_CHECK_INTERVAL_MS);
  }
  log("경고: 열쇠 파일이 아직 보이지 않아 알리지 않습니다");
  return false;
};

const postIndexNow = async ({ endpoint, payload, fetchImpl, sleepImpl, log }) => {
  const sendOnce = async () => {
    try {
      const response = await fetchWithTimeout(fetchImpl, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(payload),
      });
      return { status: response.status, timedOut: false };
    } catch (error) {
      const timedOut = error && (error.name === "AbortError" || error.code === "ABORT_ERR");
      return { status: timedOut ? "timeout" : "error", timedOut: true };
    }
  };

  let result = await sendOnce();
  log(`${endpoint} ${result.status}`);
  if (isSuccessStatus(result.status)) return true;

  const retryable = result.timedOut || isRetryableStatus(result.status);
  if (!retryable) {
    log(`경고: ${endpoint} 응답 ${result.status}`);
    return false;
  }

  await sleepImpl(RETRY_DELAY_MS);
  result = await sendOnce();
  log(`${endpoint} ${result.status}`);
  if (isSuccessStatus(result.status)) return true;

  log(`경고: ${endpoint} 응답 ${result.status}`);
  return false;
};

const run = async (options = {}) => {
  const root = options.root || defaultRoot;
  const log = options.log || console.log;
  const errorLog = options.errorLog || console.error;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const sleepImpl = options.sleepImpl || sleep;
  const dryRun = Boolean(options.dryRun);
  const base = options.base;
  const head = options.head;

  if (!base || !head) {
    errorLog("사용법: node scripts/indexnow-notify.js --base <커밋> --head <커밋> [--dry-run]");
    return 1;
  }

  let changes;
  try {
    changes = gitDiffNameStatus(root, base, head);
  } catch (error) {
    errorLog(`경고: 변경 파일을 확인하지 못했습니다`);
    return dryRun ? 1 : 0;
  }

  const urls = collectNotifyUrls(changes, readSitemap(root));
  if (urls.length === 0) {
    log("알릴 주소 없음");
    return 0;
  }
  if (urls.length > MAX_URLS) {
    errorLog(`경고: 알릴 주소가 ${urls.length}개라 보내지 않습니다`);
    return 1;
  }

  for (const url of urls) log(url);

  if (dryRun) return 0;

  const keyFile = findKeyFile(root);
  if (!keyFile) {
    log("경고: 열쇠 파일을 찾지 못해 알리지 않습니다");
    return 0;
  }

  const keyVisible = await waitForKeyFile({
    key: keyFile.key,
    fileName: keyFile.fileName,
    fetchImpl,
    sleepImpl,
    log,
  });
  if (!keyVisible) return 0;

  const payload = {
    host: HOST,
    key: keyFile.key,
    keyLocation: `${SITE}/${keyFile.fileName}`,
    urlList: urls,
  };

  for (const endpoint of INDEXNOW_ENDPOINTS) {
    await postIndexNow({ endpoint, payload, fetchImpl, sleepImpl, log });
  }
  return 0;
};

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  run(args).then((code) => {
    process.exitCode = code;
  }).catch(() => {
    console.error("경고: IndexNow 알림 중 오류가 났습니다");
    process.exitCode = 0;
  });
}

module.exports = {
  collectNotifyUrls,
  parseArgs,
  parseNameStatus,
  parseSitemapUrls,
  run,
};
