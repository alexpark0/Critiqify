import assert from "node:assert/strict";
import test from "node:test";
import { feedbackPanels } from "./feedbackTabs.js";

test("critique and coach chat stay visible together, with a message count", () => {
  const empty = feedbackPanels(0);
  assert.equal(empty.critique.id, "critique");
  assert.equal(empty.critique.label, "Critique");
  assert.equal(empty.chat.id, "chat");
  assert.equal(empty.chat.label, "Coach Chat");
  assert.equal(empty.chat.badge, "");
  assert.equal("hidden" in empty.critique, false);
  assert.equal("hidden" in empty.chat, false);

  const chat = feedbackPanels(3);
  assert.equal(chat.chat.badge, "3");
  assert.equal(chat.critique.label, "Critique");
  assert.equal(feedbackPanels(2.9).chat.badge, "2");
  assert.equal(feedbackPanels(-3).chat.badge, "");
  assert.equal(feedbackPanels(Number.NaN).chat.badge, "");
  assert.equal(feedbackPanels("4").chat.badge, "");
});
