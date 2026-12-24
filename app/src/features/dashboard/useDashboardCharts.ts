import { useMemo } from "react";
import type { TFunction } from "i18next";
import type { ChartOptions } from "chart.js";
import type { Account } from "../../api/types";
import type { ChartColors } from "../../hooks/useChartColors";
import type { ChartFormatNumber } from "../../utils/chartTooltip";
import {
  createBarChartOptions,
  createDoughnutChartOptions,
  createExpensesDoughnutChartOptions,
  createLineChartOptions,
} from "./dashboard-chart-config";
import { buildExpensesByCategoryFromSeries } from "./dashboard-expenses-chart";
import { buildIncomeVsExpensesFromSeries } from "./dashboard-income-expenses-chart";
import { buildNetWorthChartFromSeries } from "./dashboard-networth-chart";
import type { DashboardChartSeries } from "./dashboard-series";
import { readFontScale } from "../../utils/font-scale";

interface UseDashboardChartsArgs {
  series: DashboardChartSeries | null;
  filteredAccounts: Account[];
  formatDate: (date: string) => string;
  formatNumber: ChartFormatNumber;
  language: string;
  isDark: boolean;
  chartColors: ChartColors;
  currentNetWorth: number;
  totalAssetsValue: number;
  totalLiabilitiesValue: number;
  t: TFunction;
}

export function useDashboardCharts({
  series,
  filteredAccounts,
  formatDate,
  formatNumber,
  language,
  isDark,
  chartColors,
  currentNetWorth,
  totalAssetsValue,
  totalLiabilitiesValue,
  t,
}: UseDashboardChartsArgs) {
  const fontScale = readFontScale();
  const chartData = useMemo(
    () =>
      buildNetWorthChartFromSeries({
        series,
        filteredAccounts,
        formatDate,
        chartColors,
        currentNetWorth,
        totalAssetsValue,
        totalLiabilitiesValue,
        t,
      }),
    [
      series,
      filteredAccounts,
      formatDate,
      chartColors,
      currentNetWorth,
      totalAssetsValue,
      totalLiabilitiesValue,
      t,
    ],
  );

  const expensesByCategoryData = useMemo(
    () =>
      buildExpensesByCategoryFromSeries({
        series,
        isDark,
        chartColors,
        t,
      }),
    [series, isDark, chartColors, t],
  );

  const incomeVsExpensesData = useMemo(
    () =>
      buildIncomeVsExpensesFromSeries({
        series,
        formatDate,
        language,
        chartColors,
        t,
      }),
    [series, formatDate, language, chartColors, t],
  );

  const doughnutOptions = useMemo<ChartOptions<"doughnut">>(
    () => createDoughnutChartOptions(isDark, formatNumber, chartColors),
    // The chart styling helpers read the font scale indirectly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDark, formatNumber, chartColors, fontScale],
  );

  const expensesOptions = useMemo<ChartOptions<"doughnut">>(
    () => createExpensesDoughnutChartOptions(isDark, formatNumber, chartColors),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDark, formatNumber, chartColors, fontScale],
  );

  const barOptions = useMemo<ChartOptions<"bar">>(
    () => createBarChartOptions(formatNumber, chartColors),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formatNumber, chartColors, fontScale],
  );

  const lineOptions = useMemo<ChartOptions<"line">>(
    () =>
      createLineChartOptions(
        formatNumber,
        chartColors,
        t("dashboard.datasets.assets_liabilities_net"),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [formatNumber, chartColors, t, fontScale],
  );

  return {
    chartData,
    expensesByCategoryData,
    incomeVsExpensesData,
    doughnutOptions,
    expensesOptions,
    barOptions,
    lineOptions,
  };
}
