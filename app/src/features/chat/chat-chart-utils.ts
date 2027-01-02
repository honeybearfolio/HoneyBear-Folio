const MAX_CHART_POINTS = 24;
const MAX_CHART_LABEL_CHARS = 80;
const MAX_CHART_TITLE_CHARS = 120;

export type ChatChartSpec =
  | {
      chart_type: "pie";
      title?: string;
      data: { label: string; value: number }[];
    }
  | {
      chart_type: "bar" | "line";
      title?: string;
      data: { x: string | number; y: number }[];
    };

type ChatChartMessage = {
  id?: number;
  role: string;
  content?: string;
  tool_call_id?: string;
  tool_calls?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(value: string | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function validLabel(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_CHART_LABEL_CHARS
  );
}

export function parseChatChartSpec(value: unknown): ChatChartSpec | null {
  const parsed = typeof value === "string" ? parseJson(value) : value;
  if (!isRecord(parsed)) return null;

  const chartType = parsed.chart_type;
  if (chartType !== "pie" && chartType !== "bar" && chartType !== "line") {
    return null;
  }

  const title = parsed.title;
  if (
    title !== undefined &&
    (typeof title !== "string" || title.length > MAX_CHART_TITLE_CHARS)
  ) {
    return null;
  }

  const data = parsed.data;
  if (
    !Array.isArray(data) ||
    data.length === 0 ||
    data.length > MAX_CHART_POINTS
  ) {
    return null;
  }

  if (chartType === "pie") {
    const points: { label: string; value: number }[] = [];
    let total = 0;
    for (const point of data) {
      if (
        !isRecord(point) ||
        !validLabel(point.label) ||
        typeof point.value !== "number" ||
        !Number.isFinite(point.value) ||
        point.value < 0
      ) {
        return null;
      }
      total += point.value;
      points.push({ label: point.label, value: point.value });
    }
    if (!Number.isFinite(total) || total <= 0) return null;
    return {
      chart_type: "pie",
      ...(typeof title === "string" ? { title } : {}),
      data: points,
    };
  }

  const points: { x: string | number; y: number }[] = [];
  for (const point of data) {
    if (
      !isRecord(point) ||
      !(
        validLabel(point.x) ||
        (typeof point.x === "number" && Number.isFinite(point.x))
      ) ||
      typeof point.y !== "number" ||
      !Number.isFinite(point.y)
    ) {
      return null;
    }
    points.push({ x: point.x, y: point.y });
  }
  return {
    chart_type: chartType,
    ...(typeof title === "string" ? { title } : {}),
    data: points,
  };
}

function isChartReady(content: string | undefined): boolean {
  const result = parseJson(content);
  return isRecord(result) && result.status === "chart_ready";
}

export function getSuccessfulChartsByMessageId(
  messages: ChatChartMessage[],
): Map<number, ChatChartSpec[]> {
  const successfulToolCallIds = new Set<string>();
  for (const message of messages) {
    if (
      message.role === "tool" &&
      typeof message.tool_call_id === "string" &&
      isChartReady(message.content)
    ) {
      successfulToolCallIds.add(message.tool_call_id);
    }
  }

  const chartsByMessageId = new Map<number, ChatChartSpec[]>();
  for (const message of messages) {
    if (
      message.role !== "assistant" ||
      message.id === undefined ||
      !message.tool_calls
    ) {
      continue;
    }

    const toolCalls = parseJson(message.tool_calls);
    if (!Array.isArray(toolCalls)) continue;
    const charts: ChatChartSpec[] = [];
    for (const toolCall of toolCalls) {
      if (!isRecord(toolCall)) continue;
      const callId = toolCall.id;
      const fn = isRecord(toolCall.function) ? toolCall.function : null;
      const toolName = fn?.name ?? toolCall.name;
      if (
        toolName !== "generate_chart" ||
        typeof callId !== "string" ||
        !successfulToolCallIds.has(callId)
      ) {
        continue;
      }

      const chart = parseChatChartSpec(fn?.arguments ?? toolCall.arguments);
      if (chart) charts.push(chart);
    }

    if (charts.length > 0) chartsByMessageId.set(message.id, charts);
  }

  return chartsByMessageId;
}
