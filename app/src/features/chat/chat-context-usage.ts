export interface ChatContextUsage {
  promptTokens: number;
  contextTokens: number;
  freeTokens: number;
  percentUsed: number;
}

export function mapContextUsagePayload(payload: {
  prompt_tokens: number;
  context_tokens: number;
  free_tokens: number;
  percent_used: number;
}): ChatContextUsage {
  return {
    promptTokens: payload.prompt_tokens,
    contextTokens: payload.context_tokens,
    freeTokens: payload.free_tokens,
    percentUsed: payload.percent_used,
  };
}
