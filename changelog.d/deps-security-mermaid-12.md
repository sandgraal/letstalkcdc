type: Security

**Dependency security update.** Mermaid moves from 11.17.2 to 12.4.1 (diagrams
wrap node labels earlier, so some are a little taller), Eleventy to 3.2.0 and
rimraf to 6.1.6; `css-what` and `parse5` are overridden to patched releases.
`domutils` 3 stays under `pa11y-ci` (dev only), because `cheerio-select` cannot
run on the patched 4.x.
