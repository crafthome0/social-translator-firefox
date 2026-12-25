/**
 * Values confirmed in both OpenAI's API docs (Chat Completions `reasoning_effort`
 * and Responses `reasoning.effort`) and openai/codex's `ReasoningEffort` enum.
 * Codex also defines `ultra`/`persistent`, which OpenAI's docs do not, so they are
 * intentionally not offered.
 */
export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
/** Empty means "default": the request omits the effort field entirely. */
export type EffortSetting = ReasoningEffort | "";

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value);
}

export function effortSettingOr(value: unknown, fallback: EffortSetting = ""): EffortSetting {
  return isReasoningEffort(value) ? value : fallback;
}
