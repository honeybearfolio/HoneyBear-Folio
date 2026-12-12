import type { ChartType, TooltipItem } from "chart.js";
import type { NumberFormatOptions } from "./format";
import type { ChartColors } from "../hooks/useChartColors";
import { scaledFontPx } from "./font-scale";

export function chartTooltipStyle(chartColors: ChartColors) {
  return {
    backgroundColor: chartColors.tooltipBg,
    titleColor: chartColors.tooltipText,
    bodyColor: chartColors.tooltipText,
    footerColor: chartColors.tooltipText,
    borderColor: chartColors.tooltipBorder,
    borderWidth: 1,
    padding: scaledFontPx(9),
    cornerRadius: scaledFontPx(8),
    titleFont: { family: "Inter", size: scaledFontPx(11) },
    bodyFont: { family: "Inter", size: scaledFontPx(11) },
  };
}

export type ChartFormatNumber = (
  value: unknown,
  options?: NumberFormatOptions,
) => string;

type TooltipContext = {
  parsed: unknown;
  raw?: unknown;
  dataset: { data?: unknown[] };
  dataIndex: number;
};

export function extractTooltipNumericValue(
  ctx: TooltipContext,
): number | undefined {
  const parsed: unknown = ctx.parsed;
  const parsedValue: unknown =
    parsed !== null && typeof parsed === "object" && "y" in parsed
      ? parsed.y
      : parsed;

  const value =
    parsedValue ??
    ctx.raw ??
    (Array.isArray(ctx.dataset.data)
      ? ctx.dataset.data[ctx.dataIndex]
      : undefined);

  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return undefined;
  return numericValue;
}

function formatChartTooltipCurrency(
  formatNumber: ChartFormatNumber,
  value: number,
  options?: NumberFormatOptions,
): string {
  return formatNumber(value, {
    style: "currency",
    ...options,
  });
}

export function defaultChartTooltipLabelCallback(
  formatNumber: ChartFormatNumber,
): (ctx: TooltipItem<ChartType>) => string {
  return function (ctx) {
    const label =
      typeof ctx.dataset.label === "string" ? `${ctx.dataset.label}: ` : "";

    const numericValue = extractTooltipNumericValue(ctx);
    if (numericValue === undefined) return label;

    return label + formatChartTooltipCurrency(formatNumber, numericValue);
  };
}

type DatasetWithOriginalData = { originalData?: number[] };

export function extractDoughnutTooltipValue(
  context: TooltipItem<"doughnut">,
): number | undefined {
  const dataset = context.dataset as typeof context.dataset &
    DatasetWithOriginalData;
  const raw = dataset.originalData
    ? dataset.originalData[context.dataIndex]
    : context.raw;

  if (raw === null || raw === undefined) return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : undefined;
}

export function createDoughnutSliceTooltipLabel(
  formatNumber: ChartFormatNumber,
  getValue: (
    ctx: TooltipItem<"doughnut">,
  ) => number | undefined = extractDoughnutTooltipValue,
): (ctx: TooltipItem<"doughnut">) => string {
  return function (context) {
    let label = context.label || "";
    if (label) label += ": ";

    const value = getValue(context);
    if (value !== undefined) {
      label += formatChartTooltipCurrency(formatNumber, value);
    }
    return label;
  };
}

type SankeyFlow = { from?: unknown; to?: unknown; flow?: unknown };

function readSankeyFlow(
  raw: unknown,
): { from: string; to: string; flow: number } | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { from, to, flow } = raw as SankeyFlow;
  if (
    typeof from !== "string" ||
    typeof to !== "string" ||
    typeof flow !== "number" ||
    !Number.isFinite(flow)
  ) {
    return undefined;
  }
  return { from, to, flow };
}

function readSankeyNode(
  element: unknown,
): { inflow: number; outflow: number } | undefined {
  if (!element || typeof element !== "object" || !("node" in element)) {
    return undefined;
  }
  const node = (element as { node?: { in?: unknown; out?: unknown } | null })
    .node;
  if (!node || typeof node !== "object") return undefined;
  const inflow = Number(node.in ?? 0);
  const outflow = Number(node.out ?? 0);
  if (!Number.isFinite(inflow) || !Number.isFinite(outflow)) return undefined;
  return { inflow, outflow };
}

function readDatasetLabels(dataset: {
  labels?: unknown;
}): Record<string, string> {
  const labels = dataset.labels;
  if (!labels || typeof labels !== "object" || Array.isArray(labels)) return {};
  return labels as Record<string, string>;
}

/**
 * Sankey tooltips cover both flows and nodes. Node hits use an index past the
 * flow dataset, so `raw` is missing. Reading `raw.flow` throws and crashes the view.
 */
export function createSankeyTooltipLabel(
  formatNumber: ChartFormatNumber,
): (ctx: TooltipItem<ChartType>) => string {
  return function (ctx) {
    const flow = readSankeyFlow(ctx.raw);
    if (flow) {
      const labels = readDatasetLabels(
        ctx.dataset as { labels?: Record<string, string> },
      );
      const fromLabel = labels[flow.from] || flow.from;
      const toLabel = labels[flow.to] || flow.to;
      const formatted = formatChartTooltipCurrency(formatNumber, flow.flow);
      return `${fromLabel} -> ${toLabel}: ${formatted}`;
    }

    const node = readSankeyNode(ctx.element);
    const label = typeof ctx.label === "string" ? ctx.label : "";
    if (node) {
      const { inflow, outflow } = node;
      if (inflow !== 0 && outflow !== 0 && inflow !== outflow) {
        const inbound = formatChartTooltipCurrency(formatNumber, inflow);
        const outbound = formatChartTooltipCurrency(formatNumber, outflow);
        const body = `${inbound} in, ${outbound} out`;
        return label ? `${label}: ${body}` : body;
      }
      const formatted = formatChartTooltipCurrency(
        formatNumber,
        inflow || outflow,
      );
      return label ? `${label}: ${formatted}` : formatted;
    }

    const numeric = extractTooltipNumericValue(ctx);
    if (numeric === undefined) return label;
    const formatted = formatChartTooltipCurrency(formatNumber, numeric);
    return label ? `${label}: ${formatted}` : formatted;
  };
}

export function createChartTooltipLabel(
  formatNumber: ChartFormatNumber,
  options: {
    getPrefix?: (ctx: TooltipItem<ChartType>) => string;
    getValue?: (ctx: TooltipItem<ChartType>) => number | undefined;
    getFormatOptions?: (ctx: TooltipItem<ChartType>) => NumberFormatOptions;
    formatLabel?: (
      ctx: TooltipItem<ChartType>,
      formattedValue: string,
    ) => string;
  },
): (ctx: TooltipItem<ChartType>) => string {
  const { getPrefix, getValue, getFormatOptions, formatLabel } = options;

  return function (ctx) {
    const prefix = getPrefix
      ? getPrefix(ctx)
      : typeof ctx.dataset.label === "string"
        ? `${ctx.dataset.label}: `
        : "";

    const value = getValue ? getValue(ctx) : extractTooltipNumericValue(ctx);
    if (value === undefined) return prefix;

    const formatted = formatChartTooltipCurrency(
      formatNumber,
      value,
      getFormatOptions?.(ctx),
    );

    if (formatLabel) {
      return formatLabel(ctx, formatted);
    }
    return prefix + formatted;
  };
}
