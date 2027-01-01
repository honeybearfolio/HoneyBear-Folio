import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChatChart } from "../../../features/chat/chat-chart";
import {
  getSuccessfulChartsByMessageId,
  parseChatChartSpec,
} from "../../../features/chat/chat-chart-utils";

vi.mock("react-chartjs-2", () => ({
  Doughnut: ({
    data,
  }: {
    data: { labels?: unknown[]; datasets: { data: unknown[] }[] };
  }) => (
    <div
      data-testid="pie-chart"
      data-labels={data.labels?.map(String).join(",")}
      data-values={data.datasets[0]?.data.map(String).join(",")}
    />
  ),
  Bar: ({
    data,
  }: {
    data: { labels?: unknown[]; datasets: { data: unknown[] }[] };
  }) => (
    <div
      data-testid="bar-chart"
      data-labels={data.labels?.map(String).join(",")}
      data-values={data.datasets[0]?.data.map(String).join(",")}
    />
  ),
  Line: ({
    data,
  }: {
    data: { labels?: unknown[]; datasets: { data: unknown[] }[] };
  }) => (
    <div
      data-testid="line-chart"
      data-labels={data.labels?.map(String).join(",")}
      data-values={data.datasets[0]?.data.map(String).join(",")}
    />
  ),
}));

vi.mock("../../../hooks/useChartColors", () => ({
  default: () => ({
    text: "#333",
    grid: "#ddd",
    primary: "#f90",
    line: "#f90",
    piePalette: ["#f90", "#09f"],
  }),
}));

describe("chat charts", () => {
  it("renders a pie chart from a successful chart tool call", () => {
    const chart = {
      chart_type: "pie",
      title: "Spending by category",
      data: [
        { label: "Food", value: 125.5 },
        { label: "Rent", value: 900 },
      ],
    };
    const messages = [
      {
        id: 5,
        role: "assistant",
        tool_calls: JSON.stringify([
          {
            id: "call-chart",
            function: {
              name: "generate_chart",
              arguments: JSON.stringify(chart),
            },
          },
        ]),
      },
      {
        role: "tool",
        tool_call_id: "call-chart",
        content: JSON.stringify({ status: "chart_ready" }),
      },
    ];

    const charts = getSuccessfulChartsByMessageId(messages);
    const renderedChart = charts.get(5)?.[0];
    expect(renderedChart).toEqual(chart);
    if (!renderedChart) throw new Error("Expected a validated chart spec.");
    render(<ChatChart chart={renderedChart} fallbackTitle="Generated chart" />);

    expect(screen.getByText("Spending by category")).toBeInTheDocument();
    expect(screen.getByTestId("pie-chart")).toHaveAttribute(
      "data-labels",
      "Food,Rent",
    );
    expect(screen.getByTestId("pie-chart")).toHaveAttribute(
      "data-values",
      "125.5,900",
    );
  });

  it("renders date labels for line charts and does not show failed chart calls", () => {
    const chart = {
      chart_type: "line",
      data: [
        { x: "2027-01-01", y: 120 },
        { x: "2027-02-01", y: 135 },
      ],
    };
    const assistantMessage = {
      id: 8,
      role: "assistant",
      tool_calls: JSON.stringify([
        {
          id: "call-failed",
          function: {
            name: "generate_chart",
            arguments: JSON.stringify(chart),
          },
        },
      ]),
    };

    expect(
      getSuccessfulChartsByMessageId([
        assistantMessage,
        {
          role: "tool",
          tool_call_id: "call-failed",
          content: "Error executing generate_chart",
        },
      ]).size,
    ).toBe(0);

    const parsedChart = parseChatChartSpec(chart);
    expect(parsedChart).not.toBeNull();
    if (!parsedChart) throw new Error("Expected a valid line chart spec.");
    render(<ChatChart chart={parsedChart} fallbackTitle="Trend" />);
    expect(screen.getByTestId("line-chart")).toHaveAttribute(
      "data-labels",
      "2027-01-01,2027-02-01",
    );
    expect(screen.getByTestId("line-chart")).toHaveAttribute(
      "data-values",
      "120,135",
    );

    const barChart = parseChatChartSpec({
      chart_type: "bar",
      data: [{ x: "Food", y: 125 }],
    });
    expect(barChart).not.toBeNull();
    if (!barChart) throw new Error("Expected a valid bar chart spec.");
    render(<ChatChart chart={barChart} fallbackTitle="Expenses" />);
    expect(screen.getByTestId("bar-chart")).toHaveAttribute(
      "data-labels",
      "Food",
    );
  });

  it("rejects malformed, negative pie, and oversized chart data", () => {
    expect(
      parseChatChartSpec({
        chart_type: "pie",
        data: [{ label: "Debt", value: -1 }],
      }),
    ).toBeNull();
    expect(
      parseChatChartSpec({
        chart_type: "bar",
        data: Array.from({ length: 25 }, (_, x) => ({ x, y: x })),
      }),
    ).toBeNull();
    expect(
      parseChatChartSpec({
        chart_type: "line",
        data: [{ x: "Jan", y: Number.NaN }],
      }),
    ).toBeNull();
  });
});
