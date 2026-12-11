export function feedbackPanels(messageCount) {
  const count = Number.isFinite(messageCount) && messageCount > 0 ? Math.floor(messageCount) : 0;
  return {
    critique: {
      id: "critique",
      label: "Critique",
    },
    chat: {
      id: "chat",
      label: "Coach Chat",
      badge: count ? String(count) : "",
    },
  };
}
