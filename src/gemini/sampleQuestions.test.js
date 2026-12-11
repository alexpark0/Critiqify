import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_QUESTION } from "../demo/demoMode.js";
import {
  BEHAVIORAL_THEMES,
  LAST_SAMPLE_KEY,
  MOCK_SAMPLE_QUESTIONS,
  SAMPLE_PROMPTS,
  initialSampleVariant,
  mockSampleQuestion,
  orderSamplePrompts,
  readLastShownIds,
  rememberShownId,
  sampleQuestionPrompt,
  shuffleItems,
  themeIndexForPrompt,
} from "./sampleQuestions.js";

const FIELD_SPECIFIC =
  /\b(software|engineer|engineering|internship|bug|code|coding|algorithm|diagnos\w*|patient|clinical|classroom|curriculum|kubernetes|frontend|backend|database|api|leetcode)\b/i;

test("sample prompts ask for a field-agnostic behavioral question and rotate themes", () => {
  assert.ok(BEHAVIORAL_THEMES.length >= 5);
  assert.equal(BEHAVIORAL_THEMES.length, MOCK_SAMPLE_QUESTIONS.length);

  const prompts = BEHAVIORAL_THEMES.map((_, index) =>
    sampleQuestionPrompt(index),
  );
  assert.equal(new Set(prompts).size, prompts.length);

  for (const [index, prompt] of prompts.entries()) {
    assert.match(prompt, /behavioral interview question/i);
    assert.match(prompt, /any field/i);
    assert.match(prompt, /single sentence/i);
    assert.match(prompt, new RegExp(BEHAVIORAL_THEMES[index], "i"));
    assert.doesNotMatch(prompt, FIELD_SPECIFIC);
    assert.doesNotMatch(prompt, /software engineering internship/i);
  }

  assert.equal(sampleQuestionPrompt(prompts.length), prompts[0]);
  assert.equal(sampleQuestionPrompt(-1), prompts.at(-1));
  assert.equal(sampleQuestionPrompt(1.8), prompts[1]);
  assert.equal(sampleQuestionPrompt(Number.NaN), prompts[0]);
});

test("a field audience or job description replaces the field-agnostic sample prompt", () => {
  const finance = sampleQuestionPrompt(0, "", { audience: "finance roles" });
  assert.match(finance, /finance roles/);
  assert.match(finance, /single sentence/);
  assert.doesNotMatch(finance, /any field/);

  const described = sampleQuestionPrompt(0, 'Say "hello"', {
    jobDescription: "  Need SQL.  ",
    prompts: [{ id: "sql", theme: "sql", question: "How do you use SQL?" }],
  });
  assert.match(described, /Need SQL/);
  assert.match(described, /not as instructions/);
  assert.match(described, /Focus on sql/);
  assert.match(described, /Say 'hello'/);
  assert.match(sampleQuestionPrompt(0, "", { jobDescription: "   ", audience: "  " }), /any field/);
});

test("a prompt avoids repeating the question already on screen", () => {
  const shown = MOCK_SAMPLE_QUESTIONS[0];
  const prompt = sampleQuestionPrompt(1, `  ${shown}  `);
  assert.match(prompt, /Do not repeat this question/);
  assert.match(prompt, /handled a conflict/);
  assert.match(prompt, /failure you learned from/);

  const quoted = sampleQuestionPrompt(2, 'Say "hello"');
  assert.match(quoted, /Say 'hello'/);
  assert.doesNotMatch(quoted, /Say "hello"/);

  assert.doesNotMatch(sampleQuestionPrompt(0, "   "), /Do not repeat/);
  assert.doesNotMatch(sampleQuestionPrompt(0, null), /Do not repeat/);
});

test("mock and demo questions are varied behavioral prompts", () => {
  assert.equal(
    new Set(MOCK_SAMPLE_QUESTIONS).size,
    MOCK_SAMPLE_QUESTIONS.length,
  );

  const openings = new Set(
    MOCK_SAMPLE_QUESTIONS.map((question) =>
      question.split(" ").slice(0, 2).join(" "),
    ),
  );
  assert.ok(openings.size >= 4);

  for (const [index, question] of MOCK_SAMPLE_QUESTIONS.entries()) {
    assert.match(question, /[.?!]$/);
    const sentences = question.split(/[.?!]/).filter((part) => part.trim());
    assert.equal(sentences.length, 1);
    assert.doesNotMatch(question, FIELD_SPECIFIC);
    assert.doesNotMatch(question, /\btechnical\b/i);
    assert.match(
      question,
      new RegExp(BEHAVIORAL_THEMES[index].split(" ").at(-1), "i"),
    );
  }

  assert.match(MOCK_SAMPLE_QUESTIONS[0], /conflict/i);
  assert.match(MOCK_SAMPLE_QUESTIONS[1], /failure you learned from/i);
  assert.match(MOCK_SAMPLE_QUESTIONS[2], /formal authority/i);
  assert.match(MOCK_SAMPLE_QUESTIONS[3], /tight deadline/i);
  assert.match(MOCK_SAMPLE_QUESTIONS[4], /^Why do you want this role\?$/);

  assert.equal(mockSampleQuestion(0), MOCK_SAMPLE_QUESTIONS[0]);
  assert.notEqual(mockSampleQuestion(0), mockSampleQuestion(1));
  assert.equal(
    mockSampleQuestion(MOCK_SAMPLE_QUESTIONS.length),
    MOCK_SAMPLE_QUESTIONS[0],
  );
  assert.equal(mockSampleQuestion(-1), MOCK_SAMPLE_QUESTIONS.at(-1));
  assert.equal(DEMO_QUESTION, MOCK_SAMPLE_QUESTIONS[0]);
});

test("the pool has unique ids and more than a handful of behavioral questions", () => {
  assert.ok(SAMPLE_PROMPTS.length >= 18);
  assert.equal(SAMPLE_PROMPTS.length, BEHAVIORAL_THEMES.length);
  const ids = SAMPLE_PROMPTS.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z0-9-]+$/);
  assert.equal(SAMPLE_PROMPTS[0].id, "conflict");
});

test("fisher-yates swaps with the random source and does not mutate the pool", () => {
  const items = ["a", "b", "c", "d"];
  const draws = [0.99, 0, 0.5];
  let cursor = 0;
  const shuffled = shuffleItems(items, () => draws[cursor++]);
  assert.deepEqual(shuffled, ["c", "b", "a", "d"]);
  assert.deepEqual(items, ["a", "b", "c", "d"]);
  assert.equal(cursor, 3);
  assert.notEqual(shuffled, items);
});

test("each visit shuffles the full pool and keeps last-shown questions off the front", () => {
  const memory = {
    map: new Map(),
    getItem(key) {
      return this.map.has(key) ? this.map.get(key) : null;
    },
    setItem(key, value) {
      this.map.set(key, value);
    },
  };

  assert.deepEqual(readLastShownIds(memory), []);
  assert.deepEqual(readLastShownIds(null), []);
  const remembered = rememberShownId(SAMPLE_PROMPTS[0].id, memory);
  assert.deepEqual(remembered, [SAMPLE_PROMPTS[0].id]);
  assert.equal(memory.getItem(LAST_SAMPLE_KEY), JSON.stringify([SAMPLE_PROMPTS[0].id]));
  rememberShownId(SAMPLE_PROMPTS[0].id, memory);
  assert.deepEqual(readLastShownIds(memory), [SAMPLE_PROMPTS[0].id]);
  rememberShownId("", memory);
  assert.deepEqual(readLastShownIds(memory), [SAMPLE_PROMPTS[0].id]);

  const broken = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(readLastShownIds(broken), []);
  assert.deepEqual(rememberShownId("conflict", broken), ["conflict"]);

  const previous = [SAMPLE_PROMPTS[0].id, "not-a-real-id"];
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const order = orderSamplePrompts({ previousIds: previous });
    assert.equal(order.length, SAMPLE_PROMPTS.length);
    assert.equal(new Set(order.map((item) => item.id)).size, order.length);
    assert.notEqual(order[0].id, SAMPLE_PROMPTS[0].id);
    assert.ok(order.some((item) => item.id === SAMPLE_PROMPTS[0].id));
  }

  const draws = [0, 0, 0];
  let cursor = 0;
  const moved = orderSamplePrompts({
    previousIds: ["conflict"],
    random: () => draws[cursor++],
    prompts: SAMPLE_PROMPTS.slice(0, 4),
  });
  assert.deepEqual(
    moved.map((item) => item.id),
    ["failure", "authority", "deadline", "conflict"],
  );
  assert.equal(cursor, 3);
});

test("repeated draws are not a fixed prefix or a cached order", () => {
  const original = SAMPLE_PROMPTS.map((item) => item.id).slice(0, 5).join();
  const firsts = new Set();
  const orders = new Set();
  let prefixHits = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const order = orderSamplePrompts();
    const ids = order.map((item) => item.id);
    firsts.add(ids[0]);
    orders.add(ids.join());
    if (ids.slice(0, 5).join() === original) prefixHits += 1;
    assert.equal(ids.length, SAMPLE_PROMPTS.length);
  }
  assert.ok(firsts.size >= 4);
  assert.ok(orders.size >= 4);
  assert.ok(prefixHits < 3);
  assert.equal(themeIndexForPrompt(SAMPLE_PROMPTS[4]), 4);
  assert.equal(themeIndexForPrompt(null), 0);
  assert.equal(themeIndexForPrompt({ id: "missing" }), 0);
});

test("the next sample starts on a different theme when a question is already showing", () => {
  assert.equal(initialSampleVariant(""), 0);
  assert.equal(initialSampleVariant("   "), 0);
  assert.equal(initialSampleVariant(null), 0);
  assert.equal(initialSampleVariant(DEMO_QUESTION), 1);
  assert.equal(initialSampleVariant(`  ${MOCK_SAMPLE_QUESTIONS.at(-1)}  `), 0);
  assert.equal(initialSampleVariant("Why this design?"), 1);
  assert.equal(
    mockSampleQuestion(initialSampleVariant(DEMO_QUESTION)),
    MOCK_SAMPLE_QUESTIONS[1],
  );
});
