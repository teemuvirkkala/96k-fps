<!--
Keep it as short as PR #1: one summary line, a few bullets, one line on testing.
Replace the text below; comments like this one do not show in the posted PR.
-->

What it does (version, if it changes): the change in one line. Page: N bytes (x.x% of the
98,304-byte budget), +N vs `main`.

- The main changes, one bullet each, with links to ADRs or the concept where they apply.

<!-- Architecture-only PRs: aim for zero growth. Run
npm run compare-size -- <baseline.json|baseline.html> --architecture
with identical clean builds. Give both final HTML sizes and signed delta. Explain any
growth. Above +100 B include a measured optimization attempt and justify the remaining
cost. This is a soft review threshold. The 98,304-byte cap is mandatory. -->

<!-- If the page size changed, paste the table `npm run build` prints. -->

Tested: `npm test`; screenshots in headless Chromium (desktop, Pixel 7) with `npm run shot`.
<!-- Also say what was not tested, such as a real phone. -->

Ownership: each new rule sits in the layer CLAUDE.md assigns it. Regression: `test/replay.test.mjs`
covers new or changed actions and gameplay rules, or say why not.
<!-- Tests cannot catch every misplaced rule. Check by hand that JS forwards actions with their
timestamps and does not gate gameplay on cached HUD state or animated transforms. -->

<!--
Before opening:
- package.json version and a CHANGELOG.md entry, if behaviour or content changed. For the interior
  page only the entry in src/applications/interior/CHANGELOG.md, which has its version
- GOLDEN in test/build.test.mjs, if generated content changed on purpose
- docs in the home file CLAUDE.md names, if controls, commands or files changed
- docs/spec/concept.md, updated with the code
- a new ADR for a big decision that is hard to reverse; existing ADRs stay as they are
-->
