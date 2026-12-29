import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import LlmSettingsSection from "../../../features/settings/LlmSettingsSection";
import { rust } from "../../../api/tauri-client";

vi.mock("../../../api/tauri-client", () => ({
  rust: {
    get_llm_settings: vi.fn(),
    set_llm_settings: vi.fn(),
    check_llm_connection: vi.fn(),
    list_llm_models: vi.fn(),
    delete_all_conversations: vi.fn(),
    detect_llm_context_window: vi.fn(),
  },
}));

const mockConfirm = vi.fn();
vi.mock("../../../stores/confirm", () => ({
  useConfirm: () => mockConfirm,
}));

const mockShowToast = vi.fn();
vi.mock("../../../stores/toast", () => ({
  useToast: () => ({ showToast: mockShowToast }),
}));

vi.mock("../../../components/ui/CustomSelect", () => ({
  default: ({
    value,
    onChange,
    options,
    placeholder,
    "data-testid": dataTestId,
  }: {
    value: string;
    onChange: (v: string) => void;
    options: { value: string; label: string }[];
    placeholder?: string;
    "data-testid"?: string;
  }) => (
    <select
      data-testid={dataTestId ?? "model-select"}
      aria-label={placeholder}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
}));

describe("LlmSettingsSection", () => {
  const showTooltip = vi.fn();
  const hideTooltip = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(rust.get_llm_settings).mockResolvedValue({
      url: "http://localhost:11434/v1",
      model: "llama3.2",
    });
    vi.mocked(rust.set_llm_settings).mockResolvedValue(undefined);
    vi.mocked(rust.check_llm_connection).mockResolvedValue(false);
    vi.mocked(rust.list_llm_models).mockResolvedValue([]);
    vi.mocked(rust.delete_all_conversations).mockResolvedValue(undefined);
    vi.mocked(rust.detect_llm_context_window).mockResolvedValue(8192);
  });

  it("loads stored LLM settings on mount", async () => {
    vi.mocked(rust.get_llm_settings).mockResolvedValue({
      url: "http://my-server:11434/v1",
      model: "mistral",
    });

    render(
      <LlmSettingsSection
        showTooltip={showTooltip}
        hideTooltip={hideTooltip}
      />,
    );

    await waitFor(() => {
      const input = screen.getByDisplayValue("http://my-server:11434/v1");
      expect(input).toBeInTheDocument();
    });
    expect(rust.get_llm_settings).toHaveBeenCalled();
  });

  it("saves a compatible server URL and API key", async () => {
    const user = userEvent.setup();
    vi.mocked(rust.get_llm_settings).mockResolvedValueOnce({
      url: "http://localhost:1234/v1",
      model: "",
    });
    render(
      <LlmSettingsSection
        showTooltip={showTooltip}
        hideTooltip={hideTooltip}
      />,
    );

    await user.type(
      screen.getByPlaceholderText("Optional (required by some servers)"),
      "local-secret",
    );
    await user.click(screen.getByRole("button", { name: /Test connection/i }));

    await waitFor(() => {
      expect(rust.set_llm_settings).toHaveBeenLastCalledWith({
        url: "http://localhost:1234/v1",
        model: "",
        apiKey: "local-secret",
        contextWindowAuto: true,
      });
    });
  });

  it("shows connected status and model list when test connection succeeds", async () => {
    const user = userEvent.setup();
    vi.mocked(rust.check_llm_connection).mockResolvedValue(true);
    vi.mocked(rust.list_llm_models).mockResolvedValue([
      { name: "llama3.2" },
      { name: "mistral" },
    ]);

    render(
      <LlmSettingsSection
        showTooltip={showTooltip}
        hideTooltip={hideTooltip}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Test connection/i }));

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
      expect(screen.getByTestId("model-select")).toBeInTheDocument();
    });

    expect(rust.set_llm_settings).toHaveBeenCalled();
    expect(rust.check_llm_connection).toHaveBeenCalled();
    expect(rust.list_llm_models).toHaveBeenCalled();
  });

  it("shows not connected status when test connection fails", async () => {
    const user = userEvent.setup();
    vi.mocked(rust.check_llm_connection).mockResolvedValue(false);

    render(
      <LlmSettingsSection
        showTooltip={showTooltip}
        hideTooltip={hideTooltip}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Test connection/i }));

    await waitFor(() => {
      expect(screen.getByText("Not connected")).toBeInTheDocument();
    });
    expect(rust.list_llm_models).not.toHaveBeenCalled();
  });
});
