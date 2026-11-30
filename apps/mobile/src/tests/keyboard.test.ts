import assert from "node:assert/strict";
import { test } from "node:test";
import { editsText, keyboardOpen } from "../keyboard.ts";
import { nightMode } from "../theme.ts";

test("the keyboard counts as open only while text is edited and the page lost its height", () => {
  assert.equal(keyboardOpen(806, 486, true), true);
  assert.equal(keyboardOpen(806, 486, false), false);
  // A browser bar or the gesture area is not a keyboard.
  assert.equal(keyboardOpen(806, 750, true), false);
});

test("pickers and checkboxes do not raise a keyboard", () => {
  for (const type of ["text", "search", "number", "password"]) {
    assert.equal(editsText({ tagName: "INPUT", type }), true, type);
  }
  assert.equal(editsText({ tagName: "TEXTAREA" }), true);
  for (const type of ["datetime-local", "checkbox", "radio", "button"]) {
    assert.equal(editsText({ tagName: "INPUT", type }), false, type);
  }
  assert.equal(editsText({ tagName: "BUTTON" }), false);
  assert.equal(editsText(null), false);
});

test("native widgets follow the app theme; the sun theme is a light one", () => {
  assert.deepEqual((["system", "light", "dark", "sun"] as const).map(nightMode), ["system", "light", "dark", "light"]);
});
