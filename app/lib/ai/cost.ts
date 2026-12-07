import type { LanguageModelUsage } from "ai";
import type { TokenPrices } from "@/app/lib/ai/models";

/** OpenRouter reports the exact charge per call. List prices are the fallback if it doesn't. */
function getCallCostUsd(usage: LanguageModelUsage, prices: TokenPrices): number {
  const reported = (usage.raw as { cost?: unknown } | undefined)?.cost;
  if (typeof reported === "number") return reported;
  return (usage.inputTokens ?? 0) * prices.input + (usage.outputTokens ?? 0) * prices.output;
}

/**
 * Adds up a multi-step generation's cost as each step (one model call) ends, so steps that
 * finished still count when a later step fails or the reply is stopped.
 */
export function createCostCounter(prices: TokenPrices) {
  let totalUsd = 0;
  return {
    add: (step: { usage: LanguageModelUsage }) => {
      totalUsd += getCallCostUsd(step.usage, prices);
    },
    get totalUsd() {
      return totalUsd;
    },
  };
}
