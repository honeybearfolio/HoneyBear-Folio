import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import AssetTracker from "../../../features/assets/AssetTracker";
import { EXPANDED_ASSET_IDS_KEY } from "../../../utils/expanded-ids";
import { invoke } from "@tauri-apps/api/core";

vi.mock("../../../utils/format", () => ({
  useFormatNumber: () => (v: unknown) =>
    typeof v === "number" ? String(v) : "",
  useParseNumber: () => (s: string) => Number(s),
  formatNumberForExport: (v: unknown) =>
    typeof v === "number" ? String(v) : "",
  getDatePickerFormat: () => "yyyy-MM-dd",
  parseCalendarDate: (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  },
  formatCalendarDate: (date: Date) => {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${String(date.getFullYear())}-${month}-${day}`;
  },
  useFormatDate: () => (value: unknown) =>
    typeof value === "string" ? `shown:${value}` : "",
}));

vi.mock("../../../stores/number-format", () => ({
  useNumberFormat: () => ({
    locale: "en-US",
    setLocale: () => {},
    currency: "USD",
    setCurrency: () => {},
    dateFormat: "YYYY-MM-DD",
    setDateFormat: () => {},
    firstDayOfWeek: 1,
    setFirstDayOfWeek: () => {},
    uiLanguage: "en",
    setUiLanguage: () => {},
    formatNumber: (v: number) => String(v),
  }),
}));

const mockConfirm = vi.fn();
vi.mock("../../../stores/confirm", () => ({
  useConfirm: () => mockConfirm,
}));

const mockShowToast = vi.fn();

vi.mock("../../../stores/toast", () => ({
  useToast: () => ({
    showToast: mockShowToast,
    toasts: [],
    removeToast: vi.fn(),
  }),
}));

vi.mock("lucide-react", () => ({
  Plus: () => <span>Plus</span>,
  Trash2: () => <span>Delete</span>,
  Edit: () => <span>Edit</span>,
  ChevronDown: () => <span>▼</span>,
  ChevronUp: () => <span>▲</span>,
  Archive: () => <span>Archive</span>,
  ArchiveRestore: () => <span>Restore</span>,
  X: () => <span>X</span>,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const mockedInvoke = vi.mocked(invoke);

const MOCK_ASSETS = [
  {
    id: 1,
    name: "House",
    category: "real_estate",
    currency: "USD",
    notes: "Primary residence",
    latest_value: 350000,
    latest_date: "2024-06-01",
    exchange_rate: 1.0,
  },
  {
    id: 2,
    name: "Car",
    category: "vehicle",
    currency: "EUR",
    notes: null,
    latest_value: 25000,
    latest_date: "2024-03-01",
    exchange_rate: 1.1,
  },
];

describe("AssetTracker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockShowToast.mockReset();
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets") return Promise.resolve(MOCK_ASSETS);
      if (cmd === "get_valuations") return Promise.resolve([]);
      return Promise.resolve(undefined);
    });
  });

  it("renders the asset list", async () => {
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
      expect(screen.getByText("Car")).toBeInTheDocument();
      expect(screen.getByText("Primary residence")).toBeInTheDocument();
      expect(screen.getByText("shown:2024-06-01")).toBeInTheDocument();
    });
  });

  it("opens the asset context menu and adds a valuation", async () => {
    render(<AssetTracker />);
    const name = await screen.findByText("House");
    fireEvent.contextMenu(name);
    const menu = screen.getByRole("menu");
    expect(menu).toHaveTextContent("Edit");
    expect(menu).toHaveTextContent("Archive");
    fireEvent.click(screen.getByRole("menuitem", { name: "Add Valuation" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows empty state when no assets", async () => {
    mockedInvoke.mockImplementation(() => Promise.resolve([]));
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("No assets yet")).toBeInTheDocument();
    });
  });

  it("calls get_assets on mount", async () => {
    render(<AssetTracker />);
    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith("get_assets", {
        targetCurrency: "USD",
        includeArchived: true,
      });
    });
  });

  it("hides archived assets from list and total until shown", async () => {
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets")
        return Promise.resolve([
          ...MOCK_ASSETS,
          {
            id: 3,
            name: "Old Boat",
            category: "other",
            currency: "USD",
            latest_value: 1000,
            latest_date: "2023-01-01",
            exchange_rate: 1.0,
            archived: true,
          },
        ]);
      return Promise.resolve([]);
    });

    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });
    expect(screen.queryByText("Old Boat")).not.toBeInTheDocument();
    // 350000 + 25000 * 1.1; the archived asset is not counted
    expect(screen.getByText("377500")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Show archived"));
    expect(screen.getByText("Old Boat")).toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    expect(screen.getByTitle("Unarchive")).toBeInTheDocument();
  });

  it("archives and unarchives an asset", async () => {
    const onUpdate = vi.fn();
    render(<AssetTracker onUpdate={onUpdate} />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle("Archive")[0]!);
    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith("set_asset_archived", {
        id: 1,
        archived: true,
      });
      expect(onUpdate).toHaveBeenCalled();
    });
  });

  it("restores an archived asset", async () => {
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets")
        return Promise.resolve([{ ...MOCK_ASSETS[0], archived: true }]);
      return Promise.resolve([]);
    });
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("Show archived")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText("Show archived"));
    fireEvent.click(screen.getByTitle("Unarchive"));
    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith("set_asset_archived", {
        id: 1,
        archived: false,
      });
    });
  });

  it("expands asset to show valuations panel", async () => {
    const mockValuations = [
      { id: 1, asset_id: 1, date: "2024-06-01", value: 350000 },
      { id: 2, asset_id: 1, date: "2024-01-01", value: 300000 },
    ];
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets") return Promise.resolve(MOCK_ASSETS);
      if (cmd === "get_valuations") return Promise.resolve(mockValuations);
      return Promise.resolve(undefined);
    });

    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
      expect(screen.getAllByTitle("Show valuations")).toHaveLength(2);
    });
    expect(screen.queryByText("Value History")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByTitle("Show valuations")[0]!);

    await waitFor(() => {
      expect(screen.getByText("Value History")).toBeInTheDocument();
      expect(screen.getByTitle("Hide valuations")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle("Hide valuations"));

    await waitFor(() => {
      expect(screen.getAllByTitle("Show valuations")).toHaveLength(2);
      expect(sessionStorage.getItem(EXPANDED_ASSET_IDS_KEY)).toBe("[]");
    });
  });

  it("keeps collapsed rows collapsed after a refresh", async () => {
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getAllByTitle("Show valuations")).toHaveLength(2);
    });

    fireEvent.click(screen.getAllByTitle("Archive")[0]!);

    await waitFor(() => {
      expect(mockedInvoke).toHaveBeenCalledWith("set_asset_archived", {
        id: 1,
        archived: true,
      });
    });
    expect(screen.queryByText("Value History")).not.toBeInTheDocument();
  });

  it("restores open rows for the session", async () => {
    sessionStorage.setItem(EXPANDED_ASSET_IDS_KEY, JSON.stringify([1]));
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("Value History")).toBeInTheDocument();
      expect(screen.getByTitle("Hide valuations")).toBeInTheDocument();
      expect(screen.getAllByTitle("Show valuations")).toHaveLength(1);
    });
  });

  it("opens add asset modal when clicking add button", async () => {
    render(<AssetTracker />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });

    const addButton = screen.getByText("Add Asset");
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(screen.getByText("Name")).toBeInTheDocument();
    });
  });

  it("calls onUpdate after saving a valuation", async () => {
    const onUpdate = vi.fn();
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets") return Promise.resolve(MOCK_ASSETS);
      if (cmd === "get_valuations") return Promise.resolve([]);
      if (cmd === "create_valuation")
        return Promise.resolve({
          id: 99,
          asset_id: 1,
          date: "2024-07-01",
          value: 400000,
        });
      return Promise.resolve(undefined);
    });

    render(<AssetTracker onUpdate={onUpdate} />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle("Show valuations")[0]!);
    const addValuationButtons = await screen.findAllByText("Add Valuation");
    fireEvent.click(addValuationButtons[0]!);

    await waitFor(() => {
      expect(screen.getByPlaceholderText("0.00")).toBeInTheDocument();
    });

    // Fill in value and submit
    fireEvent.change(screen.getByPlaceholderText("0.00"), {
      target: { value: "400000" },
    });
    fireEvent.submit(screen.getByPlaceholderText("0.00").closest("form")!);

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalled();
    });
  });

  it("calls onUpdate after deleting a valuation", async () => {
    const onUpdate = vi.fn();
    const mockValuations = [
      { id: 1, asset_id: 1, date: "2024-06-01", value: 350000 },
    ];
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets") return Promise.resolve(MOCK_ASSETS);
      if (cmd === "get_valuations") return Promise.resolve(mockValuations);
      if (cmd === "delete_valuation") return Promise.resolve(undefined);
      return Promise.resolve(undefined);
    });
    mockConfirm.mockResolvedValue(true);

    render(<AssetTracker onUpdate={onUpdate} />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle("Show valuations")[0]!);
    await waitFor(() => {
      expect(screen.getAllByTitle("Delete").length).toBeGreaterThan(0);
    });
    const deleteButtons = screen.getAllByTitle("Delete");
    fireEvent.click(deleteButtons[0]!);

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalled();
    });
  });

  it("calls onUpdate after saving an asset", async () => {
    const onUpdate = vi.fn();
    const createdAsset = {
      id: 3,
      name: "Boat",
      category: "other",
      currency: "USD",
      notes: null,
      latest_value: undefined,
      latest_date: null,
      exchange_rate: 1,
    };
    let created = false;
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "get_assets") {
        return Promise.resolve(
          created ? [...MOCK_ASSETS, createdAsset] : MOCK_ASSETS,
        );
      }
      if (cmd === "get_valuations") return Promise.resolve([]);
      if (cmd === "create_asset") {
        created = true;
        return Promise.resolve({
          id: 3,
          name: "Boat",
          category: "other",
          currency: "USD",
        });
      }
      return Promise.resolve(undefined);
    });

    render(<AssetTracker onUpdate={onUpdate} />);
    await waitFor(() => {
      expect(screen.getByText("House")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Add Asset"));
    await waitFor(() => {
      expect(screen.getByText("Name")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText("e.g. Primary Residence"), {
      target: { value: "Boat" },
    });
    fireEvent.submit(
      screen.getByPlaceholderText("e.g. Primary Residence").closest("form")!,
    );

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalled();
      expect(screen.getByText("Boat")).toBeInTheDocument();
    });
    expect(screen.getAllByText("Value History")).toHaveLength(1);
    expect(screen.getAllByTitle("Show valuations")).toHaveLength(2);
  });
});
