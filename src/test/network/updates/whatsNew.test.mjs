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
  const release = whatsNewForVersion("1.0.23");
  assert.ok(release);
  assert.equal(release.version, "1.0.23");
  assert.equal(release.theme, "rpe-classic");
  assert.equal(release.headlineKey, "chrome.postUpdate.1_0_23.headline");
  assert.equal(release.bodyKey, "chrome.postUpdate.1_0_23.body");
  assert.equal(whatsNewForVersion("v1.0.23")?.version, "1.0.23");
  assert.equal(whatsNewForVersion("1.0.22"), null);
  assert.equal(whatsNewForVersion("not-a-version"), null);
});

test("a post-update request waits for the shell opener", () => {
  const seen = [];
  const dispose = bindPostUpdateLauncher((updated) => {
    seen.push(updated.to_version);
  });
  requestPostUpdateIntro({ from_version: "1.0.22", to_version: "1.0.23", backup: "" });
  dispose();
  assert.deepEqual(seen, ["1.0.23"]);
});

test("first launch after an update no longer opens the full changelog directly", () => {
  const store = read("frontend/screens/settings/updates/updateStore.ts");
  assert.match(store, /requestPostUpdateIntro\(applied\)/u);
  assert.doesNotMatch(store, /setTimeout\(requestChangelog/u);
  const post = read("frontend/screens/settings/updates/postUpdate.ts");
  assert.match(post, /whatsNewForVersion\(updated\.to_version\)/u);
  assert.match(post, /openChangelog: \(\) => boolean/u);
  assert.match(post, /headerActions: createElement\(PostUpdateChangelogButton/u);
  const body = read("frontend/screens/settings/updates/PostUpdateIntroContent.tsx");
  assert.match(body, /data-action="post-update-open-changelog"/u);
  assert.match(body, /chrome\.postUpdate\.updatedBody/u);
  assert.match(body, /data-action="post-update-use-theme"/u);
  assert.match(body, /setActiveTheme\(theme\.id\)/u);
  assert.match(body, /chrome\.postUpdate\.keepTheme/u);
  assert.doesNotMatch(body, /redux-post-update-footer/u);
  const modal = read("design/components/modal/Modal.tsx");
  assert.match(modal, /headerActions\?: ReactNode/u);
  assert.match(modal, /<div className="modal-heading-actions">/u);
});
