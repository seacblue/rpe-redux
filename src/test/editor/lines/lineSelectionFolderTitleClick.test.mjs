/** Folder title clicks choose disclosure or group selection without timing. */
import assert from "node:assert/strict";
import test from "node:test";
import { handleFolderTitleClick } from "../../../design/patterns/tree/folderTitleClick.ts";

function clickEvent(ctrlKey) {
  return {
    ctrlKey,
    prevented: false,
    stopped: false,
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
  };
}

test("a normal title click toggles disclosure immediately and only once", () => {
  const event = clickEvent(false);
  let folds = 0;
  let selections = 0;
  handleFolderTitleClick(
    event,
    () => folds++,
    () => selections++,
  );
  assert.equal(folds, 1);
  assert.equal(selections, 0);
  assert.equal(event.stopped, true);
  assert.equal(event.prevented, false);
});

test("Ctrl-click selects the complete folder without toggling disclosure", () => {
  const event = clickEvent(true);
  let folds = 0;
  let selections = 0;
  handleFolderTitleClick(
    event,
    () => folds++,
    () => selections++,
  );
  assert.equal(folds, 0);
  assert.equal(selections, 1);
  assert.equal(event.stopped, true);
  assert.equal(event.prevented, true);
});

test("repeated ordinary clicks have no double-click timing state", () => {
  let folds = 0;
  let selections = 0;
  for (let index = 0; index < 2; index += 1) {
    handleFolderTitleClick(
      clickEvent(false),
      () => folds++,
      () => selections++,
    );
  }
  assert.equal(folds, 2);
  assert.equal(selections, 0);
});
