import { describe, it, expect, vi } from "vitest";
import {
  createBarChartOptions,
  createDoughnutChartOptions,
  createExpensesDoughnutChartOptions,
  createLineChartOptions,
  registerDashboardCharts,
} from "../../../features/dashboard/dashboard-chart-config";
import type { ChartColors } from "../../../hooks/useChartColors";

const chartColors: ChartColors = {
  primary: "#000",
  secondary: "#111",
  success: "#0f0",
  line: "rgb(59, 130, 246)",
  profit: "rgb(16, 185, 129)",
  loss: "rgb(239, 68, 68)",
  text: "rgb(100, 116, 139)",
  grid: "rgba(0,0,0,0.1)",
  background: "#fff",
  tooltipBg: "#000",
  tooltipBorder: "#888",
  tooltipText: "#fff",
  palette: ["rgb(59, 130, 246)"],
  piePalette: ["rgb(59, 130, 246)"],
};

const formatNumber = vi.fn((value: unknown) => `$${String(value)}`);

describe("dashboard-chart-config", () => {
  it("registerDashboardCharts is idempotent", () => {
    expect(() => {
      registerDashboardCharts();
      registerDashboardCharts();
    }).not.toThrow();
  });

  it("createDoughnutChartOptions wires doughnut tooltip callbacks", () => {
    const options = createDoughnutChartOptions(
      false,
      formatNumber,
      chartColors,
    );
    const label = options.plugins?.tooltip?.callbacks?.label;
    expect(label).toBeTypeOf("function");
    expect(options.plugins?.tooltip?.callbacks?.labelColor).toBeTypeOf(
      "function",
    );
  });

  it("uses the theme tooltip colors for each chart type", () => {
    const options = [
      createDoughnutChartOptions(false, formatNumber, chartColors),
      createExpensesDoughnutChartOptions(false, formatNumber, chartColors),
      createBarChartOptions(formatNumber, chartColors),
      createLineChartOptions(formatNumber, chartColors),
    ];
    for (const chart of options) {
      expect(chart.plugins?.tooltip).toMatchObject({
        backgroundColor: chartColors.tooltipBg,
        titleColor: chartColors.tooltipText,
        bodyColor: chartColors.tooltipText,
        footerColor: chartColors.tooltipText,
        borderColor: chartColors.tooltipBorder,
        borderWidth: 1,
      });
    }
  });

  it("createExpensesDoughnutChartOptions uses raw value extractor", () => {
    const options = createExpensesDoughnutChartOptions(
      true,
      formatNumber,
      chartColors,
    );
    const label = options.plugins?.tooltip?.callbacks?.label;
    expect(label).toBeTypeOf("function");
    expect(options.plugins?.legend?.display).toBe(true);
  });

  it("createBarChartOptions formats y-axis ticks as currency", () => {
    const options = createBarChartOptions(formatNumber, chartColors);
    const callback = options.scales?.y?.ticks?.callback as (
      value: string | number,
    ) => string | number;
    expect(callback(1000)).toBe("$1000");
    expect(options.layout?.padding).toEqual({ left: 12, right: 16 });
    expect(options.scales?.x?.ticks?.maxTicksLimit).toBe(8);
  });

  it("createLineChartOptions hides legend and wires tooltip callback", () => {
    const options = createLineChartOptions(formatNumber, chartColors);
    expect(options.plugins?.legend?.display).toBe(false);
    expect(options.plugins?.tooltip?.callbacks?.label).toBeTypeOf("function");
  });
});
