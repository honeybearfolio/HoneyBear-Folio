import type { ReactNode } from "react";
import { type ChartData, type ChartOptions } from "chart.js";
import { Bar, Doughnut, Line } from "react-chartjs-2";
import useChartColors from "../../hooks/useChartColors";
import { registerDashboardCharts } from "../dashboard/dashboard-chart-config";
import type { ChatChartSpec } from "./chat-chart-utils";

registerDashboardCharts();

interface ChatChartProps {
  chart: ChatChartSpec;
  fallbackTitle: string;
}

export function ChatChart({ chart, fallbackTitle }: ChatChartProps) {
  const colors = useChartColors();
  const title = chart.title?.trim() || fallbackTitle;
  const pieOptions: ChartOptions<"doughnut"> = {
    responsive: true,
    maintainAspectRatio: false,
    cutout: "64%",
    plugins: {
      legend: { display: false },
    },
  };
  const barOptions: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
    },
    scales: {
      x: {
        ticks: { color: colors.text },
        grid: { display: false },
      },
      y: {
        ticks: { color: colors.text },
        grid: { color: colors.grid },
      },
    },
  };
  const lineOptions: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
    },
    scales: {
      x: {
        ticks: { color: colors.text },
        grid: { display: false },
      },
      y: {
        ticks: { color: colors.text },
        grid: { color: colors.grid },
      },
    },
  };

  if (chart.chart_type === "pie") {
    const data: ChartData<"doughnut", number[], string> = {
      labels: chart.data.map((point) => point.label),
      datasets: [
        {
          data: chart.data.map((point) => point.value),
          backgroundColor: chart.data.map(
            (_, index) =>
              colors.piePalette[index % colors.piePalette.length] ??
              colors.primary,
          ),
          borderWidth: 0,
          spacing: 2,
          hoverOffset: 8,
        },
      ],
    };

    return (
      <div
        className="chat-chart chat-chart-pie"
        role="group"
        aria-label={title}
      >
        <h4>{title}</h4>
        <div
          className="chat-chart-canvas chat-chart-canvas-pie"
          aria-hidden="true"
        >
          <Doughnut data={data} options={pieOptions} />
        </div>
        <ul className="chat-chart-pie-legend">
          {chart.data.map((point, index) => (
            <li key={point.label}>
              <span
                className="chat-chart-pie-swatch"
                style={{
                  backgroundColor:
                    colors.piePalette[index % colors.piePalette.length] ??
                    colors.primary,
                }}
                aria-hidden="true"
              />
              <span>{point.label}</span>
            </li>
          ))}
        </ul>
        <ul className="sr-only">
          {chart.data.map((point) => (
            <li key={point.label}>
              {point.label}: {point.value.toLocaleString()}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const labels = chart.data.map((point) => String(point.x));
  const values = chart.data.map((point) => point.y);
  let chartElement: ReactNode;
  if (chart.chart_type === "bar") {
    const data: ChartData<"bar", number[], string> = {
      labels,
      datasets: [
        {
          label: title,
          data: values,
          backgroundColor: colors.primary,
          borderColor: colors.line,
          borderWidth: 2,
          borderRadius: 4,
        },
      ],
    };
    chartElement = <Bar data={data} options={barOptions} />;
  } else {
    const data: ChartData<"line", number[], string> = {
      labels,
      datasets: [
        {
          label: title,
          data: values,
          backgroundColor: colors.primary,
          borderColor: colors.line,
          borderWidth: 2,
          tension: 0.25,
          fill: false,
        },
      ],
    };
    chartElement = <Line data={data} options={lineOptions} />;
  }

  return (
    <div className="chat-chart" role="group" aria-label={title}>
      <h4>{title}</h4>
      <div className="chat-chart-canvas" aria-hidden="true">
        {chartElement}
      </div>
      <ul className="sr-only">
        {chart.data.map((point, index) => (
          <li key={`${String(point.x)}-${String(index)}`}>
            {String(point.x)}: {point.y.toLocaleString()}
          </li>
        ))}
      </ul>
    </div>
  );
}
