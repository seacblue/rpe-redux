/** Post-update intro selection, brief-notice fallback, and launcher handoff. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { whatsNewForVersion } from "../../../frontend/screens/settings/updates/whatsNew.ts";
import {
  bindPostUpdateLauncher,
  requestPostUpdateIntro,
} from "../../../frontend/screens/settings/updates/postUpdateLauncher.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("a curated version shows highlights while other versions use the brief notice", () => {
  const release = whatsNewForVersion("1.0.24");
  assert.ok(release);
  assert.equal(release.version, "1.0.24");
  assert.equal(release.items.length, 2);
  assert.equal(release.items[0].kind, "theme");
  assert.equal(release.items[0].theme, "rpe-classic");
  assert.equal(release.items[0].titleKey, "chrome.postUpdate.1_0_24.headline");
  assert.equal(release.items[0].bodyKey, "chrome.postUpdate.1_0_24.body");
  assert.equal(release.items[1].kind, "grid-colors");
  assert.equal(release.items[1].titleKey, "chrome.postUpdate.1_0_24.gridHeadline");
  assert.equal(release.items[1].bodyKey, "chrome.postUpdate.1_0_24.gridBody");
  assert.equal(whatsNewForVersion("v1.0.24")?.version, "1.0.24");
  assert.equal(whatsNewForVersion("1.0.23"), null);
  assert.equal(whatsNewForVersion("1.0.22"), null);
  assert.equal(whatsNewForVersion("not-a-version"), null);
});

test("a post-update request waits for the shell opener", () => {
  const seen = [];
  const dispose = bindPostUpdateLauncher((updated) => {
    seen.push(updated.to_version);
  });
  requestPostUpdateIntro({ from_version: "1.0.23", to_version: "1.0.24", backup: "" });
  dispose();
  assert.deepEqual(seen, ["1.0.24"]);
});

test("first launch after an update no longer opens the full changelog directly", () => {
  const store = read("frontend/screens/settings/updates/updateStore.ts");
  assert.match(store, /requestPostUpdateIntro\(applied\)/u);
  assert.doesNotMatch(store, /setTimeout\(requestChangelog/u);
  const post = read("frontend/screens/settings/updates/postUpdate.ts");
  assert.match(post, /whatsNewForVersion\(updated\.to_version\)/u);
  assert.match(post, /resetPostUpdateStep\(\)/u);
  assert.match(post, /openChangelog: \(\) => boolean/u);
  assert.match(post, /headerActions: createElement\(PostUpdateChangelogButton/u);
  const body = read("frontend/screens/settings/updates/PostUpdateIntroContent.tsx");
  assert.match(body, /data-action="post-update-open-changelog"/u);
  assert.match(body, /chrome\.postUpdate\.updatedBody/u);
  assert.match(body, /<ThemeChoiceCards value=\{themeChoice\} onChange=\{setActiveTheme\} \/>/u);
  assert.match(
    body,
    /<GridColorChoiceCards\s+value=\{gridChoice\}\s+onChange=\{applyTimelineGridColorPreset\}\s+\/>/u,
  );
  assert.match(body, /<WizardNav/u);
  assert.match(body, /if \(last\) \{\s*onClose\(\);/u);
  assert.doesNotMatch(body, /redux-post-update-footer/u);
  assert.doesNotMatch(body, /chrome\.postUpdate\.(keepTheme|useTheme|currentTheme)/u);
  const modal = read("design/components/modal/Modal.tsx");
  assert.match(modal, /headerActions\?: ReactNode/u);
  assert.match(modal, /<div className="modal-heading-actions">/u);
});
