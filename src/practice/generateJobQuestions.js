import { createGeminiClient, geminiHttpOptions } from "../gemini/geminiClient.js";
import { GEMINI_MODEL, isMockGemini } from "../gemini/geminiEnv.js";
import {
  jobDescriptionQuestionsPrompt,
  mockJobQuestions,
  questionsFromModelText,
} from "./interviewContext.js";

function abortError() {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

async function defaultGenerate(prompt, signal) {
  const ai = createGeminiClient();
  const response = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: prompt,
    config: {
      maxOutputTokens: 1024,
      temperature: 0.7,
      responseMimeType: "application/json",
      abortSignal: signal,
      httpOptions: await geminiHttpOptions(),
    },
  });
  return typeof response?.text === "string" ? response.text : "";
}

/**
 * Asks Gemini for questions tailored to a pasted job description.
 * Returns null when the model answer can't be used, so the caller can
 * fall back to the general behavioral pool. Mock mode skips the network.
 */
export async function generateJobQuestions(description, { signal, generate } = {}) {
  if (signal?.aborted) throw abortError();
  if (!generate && isMockGemini()) return mockJobQuestions(description);
  const run = generate || defaultGenerate;
  try {
    const text = await run(jobDescriptionQuestionsPrompt(description), signal);
    if (signal?.aborted) throw abortError();
    return questionsFromModelText(text);
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") throw abortError();
    return null;
  }
}
