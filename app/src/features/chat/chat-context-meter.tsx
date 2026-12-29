import { useTranslation } from "react-i18next";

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

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return String(value);
}

const RING_SIZE = 28;
const STROKE = 3;
const RADIUS = (RING_SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function ChatContextMeter({
  usage,
  busy = false,
}: {
  usage: ChatContextUsage | null;
  busy?: boolean;
}) {
  const { t } = useTranslation();

  const percent = usage
    ? Math.min(100, Math.max(0, usage.percentUsed))
    : 0;
  const level =
    percent >= 90 ? "critical" : percent >= 75 ? "warning" : "normal";
  const dashOffset = CIRCUMFERENCE * (1 - percent / 100);
  const showProgress = usage !== null && percent > 0;

  const title = usage
    ? `${t("chat.context_used", {
        used: formatTokenCount(usage.promptTokens),
        total: formatTokenCount(usage.contextTokens),
        free: formatTokenCount(usage.freeTokens),
      })}`
    : busy
      ? t("chat.context_meter_loading")
      : t("chat.context_meter_empty");

  return (
    <span
      className={`chat-context-ring chat-context-ring-${usage ? level : "idle"}${busy ? " chat-context-ring-busy" : ""}`}
      title={title}
      role="meter"
      aria-label={t("chat.context_meter")}
      aria-busy={busy}
      {...(usage
        ? {
            "aria-valuemin": 0,
            "aria-valuemax": usage.contextTokens,
            "aria-valuenow": usage.promptTokens,
          }
        : {})}
    >
      <svg
        width={RING_SIZE}
        height={RING_SIZE}
        viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
        className="chat-context-ring-svg"
        aria-hidden
      >
        <circle
          className="chat-context-ring-track"
          cx={RING_SIZE / 2}
          cy={RING_SIZE / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
        />
        {showProgress ? (
          <circle
            className={`chat-context-ring-progress chat-context-ring-progress-${level}`}
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
          />
        ) : null}
      </svg>
    </span>
  );
}