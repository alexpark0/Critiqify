import { createContext, useContext } from "react";

export const PracticeAttemptContext = createContext(null);

export function usePracticeAttempt() {
  const value = useContext(PracticeAttemptContext);
  if (!value) {
    throw new Error("Practice attempt state is unavailable.");
  }
  return value;
}
