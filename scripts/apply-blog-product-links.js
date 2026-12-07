// One-off (idempotent) migration: rewrites dnbn.co.kr links in existing posts using the
// migration bundles in docs/blog/PRODUCT_LINKS.json. Usage:
//   node scripts/apply-blog-product-links.js [--dry-run]
const fs = require("fs");
const path = require("path");
const {
  applyProductLinks,
  loadProductLinks,
  migrationAssignments,
  validateProductLinks,
} = require("./blog-product-links");

const PROJECT_DIR = path.join(__dirname, "..");
const dryRun = process.argv.includes("--dry-run");
const config = loadProductLinks(PROJECT_DIR);
const changedByBundle = {};
const problems = [];

for (const assignment of migrationAssignments(config)) {
  const file = path.join(PROJECT_DIR, "public", "blog", assignment.slug, "index.html");
  if (!fs.existsSync(file)) {
    problems.push(`${assignment.slug}: article missing`);
    continue;
  }
  const before = fs.readFileSync(file, "utf8");
  const { html, stats } = applyProductLinks(before, { config, ...assignment });
  const { errors, productKeys } = validateProductLinks(html, assignment.slug, config);
  if (errors.length) problems.push(...errors.map((error) => `${assignment.slug}: ${error}`));
  if (!productKeys.includes(assignment.productKey))
    problems.push(`${assignment.slug}: no ${assignment.productKey} link after migration`);
  if (assignment.replaceHomeLinks && /<a\b[^>]*href=["']https:\/\/dnbn\.co\.kr\/["']/i.test(html))
    problems.push(`${assignment.slug}: dnbn.co.kr home link remains`);
  const changed = html !== before;
  if (changed) {
    changedByBundle[assignment.bundle] = (changedByBundle[assignment.bundle] || 0) + 1;
    if (!dryRun) fs.writeFileSync(file, html);
  }
  console.log(`${assignment.bundle} ${assignment.slug} -> ${assignment.productKey} ${changed ? "changed" : "unchanged"} ${JSON.stringify(stats)}`);
}

console.log(`changed posts by bundle: ${JSON.stringify(changedByBundle)}${dryRun ? " (dry run)" : ""}`);
if (problems.length) {
  problems.forEach((problem) => console.error(`PRODUCT LINK FAIL: ${problem}`));
  process.exitCode = 1;
}
