/**
 * The Sovereign Hub OAuth consent pages are served verbatim from src/static
 * (passthrough) and must stay out of the Eleventy render, the sitemap and the
 * search index. Google's consent screen links to both URLs.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

describe("sovereign-hub consent pages", () => {
  for (const name of ["index.html", "privacy.html"]) {
    it(`${name} exists and is noindex`, () => {
      const html = readFileSync(
        path.join(ROOT, "src/static/sovereign-hub", name),
        "utf8",
      );
      expect(html).toMatch(/<meta name="robots" content="noindex"\s*\/?>/);
    });
  }

  it("is ignored by the Eleventy render", () => {
    const config = readFileSync(path.join(ROOT, "eleventy.config.mjs"), "utf8");
    expect(config).toContain(
      'eleventyConfig.ignores.add("src/static/sovereign-hub/**")',
    );
  });
});
