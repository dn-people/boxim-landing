const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { run } = require("../indexnow-notify");

const TEST_KEY = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SITE = "https://dn-people.com";

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8" });

const writeFile = (root, relativePath, contents) => {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
};

const sitemapXml = (urls) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}
</urlset>
`;

const commitAll = (root, message) => {
  git(root, ["add", "-A"]);
  git(root, [
    "-c", "user.name=test",
    "-c", "user.email=test@example.com",
    "commit", "-m", message,
  ]);
  return git(root, ["rev-parse", "HEAD"]).trim();
};

const createRepo = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "indexnow-notify-"));
  git(root, ["init"]);
  writeFile(root, `public/${TEST_KEY}.txt`, TEST_KEY);
  writeFile(root, "public/index.html", "<html>home</html>");
  writeFile(root, "public/blog/index.html", "<html>list</html>");
  writeFile(root, "public/blog/existing-post/index.html", "<html>old</html>");
  writeFile(root, "src/index.js", "console.log('home');");
  writeFile(root, "README.md", "fixture");
  writeFile(root, "public/sitemap.xml", sitemapXml([
    `${SITE}/`,
    `${SITE}/blog/`,
    `${SITE}/blog/existing-post/`,
  ]));
  const base = commitAll(root, "base");
  return { root, base };
};

const captureRun = async (options) => {
  const logs = [];
  const errors = [];
  const sleeps = [];
  const fetches = [];
  const innerFetch = options.fetchImpl || (async (url) => {
    if (String(url).endsWith(`/${TEST_KEY}.txt`)) {
      return { status: 200, text: async () => TEST_KEY };
    }
    return { status: 200, text: async () => "" };
  });

  const code = await run({
    root: options.root,
    base: options.base,
    head: options.head,
    dryRun: Boolean(options.dryRun),
    fetchImpl: async (url, init) => {
      fetches.push({ url: String(url), method: (init && init.method) || "GET", body: init && init.body });
      return innerFetch(url, init);
    },
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
    log: (message) => logs.push(String(message)),
    errorLog: (message) => errors.push(String(message)),
  });

  return { code, logs, errors, sleeps, fetches };
};

const postedBodies = (fetches) => fetches
  .filter((entry) => entry.method === "POST")
  .map((entry) => JSON.parse(entry.body));

test("새 글이 올라가면 그 주소를 알린다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/new-post/index.html", "<html>new</html>");
  writeFile(root, "public/sitemap.xml", sitemapXml([
    `${SITE}/`,
    `${SITE}/blog/`,
    `${SITE}/blog/existing-post/`,
    `${SITE}/blog/new-post/`,
  ]));
  const head = commitAll(root, "add post");

  const dry = await captureRun({ root, base, head, dryRun: true });
  assert.equal(dry.code, 0);
  assert.deepEqual(dry.logs, [`${SITE}/blog/new-post/`]);
  assert.equal(dry.fetches.length, 0);

  const live = await captureRun({ root, base, head });
  assert.equal(live.code, 0);
  const bodies = postedBodies(live.fetches);
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies[0].urlList, [`${SITE}/blog/new-post/`]);
  assert.equal(bodies[0].host, "dn-people.com");
  assert.equal(live.fetches.filter((entry) => entry.method === "POST").map((entry) => entry.url).join(" "),
    "https://api.indexnow.org/indexnow https://searchadvisor.naver.com/indexnow");
  assert.equal(live.logs.some((line) => line.includes(TEST_KEY)), false);
});

test("고친 글 주소를 알린다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/existing-post/index.html", "<html>edited</html>");
  const head = commitAll(root, "edit post");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, [`${SITE}/blog/existing-post/`]);
});

test("지운 글 주소도 알린다", async () => {
  const { root, base } = createRepo();
  fs.rmSync(path.join(root, "public/blog/existing-post"), { recursive: true, force: true });
  writeFile(root, "public/sitemap.xml", sitemapXml([
    `${SITE}/`,
    `${SITE}/blog/`,
  ]));
  const head = commitAll(root, "delete post");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, [`${SITE}/blog/existing-post/`]);
});

test("목록만 바뀌면 블로그 목록 주소를 알린다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/index.html", "<html>list updated</html>");
  const head = commitAll(root, "edit listing");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, [`${SITE}/blog/`]);
});

test("홈이나 src가 바뀌면 첫 화면 주소를 알린다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "src/index.js", "console.log('changed');");
  const head = commitAll(root, "edit src");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, [`${SITE}/`]);
});

test("알릴 글이 없으면 주소 없음으로 끝낸다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "README.md", "changed");
  const head = commitAll(root, "readme");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, ["알릴 주소 없음"]);
});

test("주소가 101개면 보내지 않고 실패한다", async () => {
  const { root, base } = createRepo();
  const urls = [`${SITE}/`, `${SITE}/blog/`, `${SITE}/blog/existing-post/`];
  for (let i = 0; i < 101; i += 1) {
    const slug = `bulk-post-${String(i).padStart(3, "0")}`;
    writeFile(root, `public/blog/${slug}/index.html`, `<html>${slug}</html>`);
    urls.push(`${SITE}/blog/${slug}/`);
  }
  writeFile(root, "public/sitemap.xml", sitemapXml(urls));
  const head = commitAll(root, "bulk posts");

  const result = await captureRun({ root, base, head });
  assert.equal(result.code, 1);
  assert.equal(result.fetches.length, 0);
  assert.equal(result.errors.some((line) => line.includes("101")), true);
});

test("사이트맵에 없는 글은 보내지 않는다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/missing-from-sitemap/index.html", "<html>missing</html>");
  const head = commitAll(root, "post without sitemap");

  const result = await captureRun({ root, base, head, dryRun: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.logs, ["알릴 주소 없음"]);
});

test("429 뒤 다시 보내 성공한다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/existing-post/index.html", "<html>retry</html>");
  const head = commitAll(root, "edit for retry");

  const attempts = { indexnow: 0, naver: 0 };
  const result = await captureRun({
    root,
    base,
    head,
    fetchImpl: async (url) => {
      const href = String(url);
      if (href.endsWith(`/${TEST_KEY}.txt`)) {
        return { status: 200, text: async () => TEST_KEY };
      }
      if (href.includes("api.indexnow.org")) {
        attempts.indexnow += 1;
        return { status: attempts.indexnow === 1 ? 429 : 200, text: async () => "" };
      }
      attempts.naver += 1;
      return { status: 202, text: async () => "" };
    },
  });

  assert.equal(result.code, 0);
  assert.equal(attempts.indexnow, 2);
  assert.equal(attempts.naver, 1);
  assert.equal(result.sleeps.includes(5000), true);
  assert.equal(result.logs.some((line) => line.includes("429")), true);
  assert.equal(result.logs.some((line) => line.includes(TEST_KEY)), false);
});

test("계속 실패해도 배포를 실패로 만들지 않는다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/existing-post/index.html", "<html>fail</html>");
  const head = commitAll(root, "edit for failure");

  const result = await captureRun({
    root,
    base,
    head,
    fetchImpl: async (url) => {
      if (String(url).endsWith(`/${TEST_KEY}.txt`)) {
        return { status: 200, text: async () => TEST_KEY };
      }
      return { status: 503, text: async () => "" };
    },
  });

  assert.equal(result.code, 0);
  assert.equal(result.logs.some((line) => line.startsWith("경고:")), true);
  assert.equal(result.fetches.filter((entry) => entry.method === "POST").length, 4);
});

test("열쇠 파일이 안 보이면 보내지 않고 끝낸다", async () => {
  const { root, base } = createRepo();
  writeFile(root, "public/blog/existing-post/index.html", "<html>nokey</html>");
  const head = commitAll(root, "edit without live key");

  const result = await captureRun({
    root,
    base,
    head,
    fetchImpl: async () => ({ status: 404, text: async () => "" }),
  });

  assert.equal(result.code, 0);
  assert.equal(result.fetches.filter((entry) => entry.method === "POST").length, 0);
  assert.equal(result.fetches.filter((entry) => entry.method === "GET").length, 12);
  assert.equal(result.sleeps.filter((ms) => ms === 10000).length, 11);
  assert.equal(result.logs.some((line) => line.includes("열쇠 파일")), true);
  assert.equal(result.logs.some((line) => line.includes(TEST_KEY)), false);
});
