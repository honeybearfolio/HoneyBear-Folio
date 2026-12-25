import { lazy, Suspense, useState, useMemo, useRef, useEffect } from "react";
import AccountList from "../../features/accounts/AccountList";
import { Modal, ModalBody, ModalHeader } from "../ui/Modal";
import {
  Plus,
  CreditCard,
  TrendingUp,
  LayoutDashboard,
  List,
  PieChart,
  Calculator,
  Download,
  Upload,
  Settings,
  SlidersHorizontal,
  Brush,
  Globe,
  Info,
  Eye,
  EyeOff,
  PanelLeftClose,
  ArrowUpDown,
  BookOpenCheck,
  CalendarClock,
  ArrowLeft,
  RefreshCw,
  Bot,
  Gem,
  Scale,
  Target,
  Receipt,
  Archive,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import "../../styles/Sidebar.css";
import { useFormatNumber } from "../../utils/format";
import { usePrivacy } from "../../stores/privacy";
import MaskedNumber from "../ui/MaskedNumber";
import { rust } from "../../api/tauri-client";
import { useConfirm } from "../../stores/confirm";
import { useToast } from "../../stores/toast";
import { handleAsyncError } from "../../utils/errors";
import type { Account } from "../../api/types";
import { STORAGE_KEYS } from "../../constants/app";
import { sameId } from "../../utils/ids";
import {
  usePortfolioPreferences,
  writePortfolioPreference,
} from "../../stores/portfolio-preferences";

const ImportModal = lazy(() => import("../shared/ImportModal"));
const ExportModal = lazy(() => import("../shared/ExportModal"));
const AccountModal = lazy(() => import("../../features/accounts/AccountModal"));

function LoadingModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onClose}>
      <ModalHeader onClose={onClose} />
      <ModalBody>
        <span role="status">{t("loading.loading_data")}</span>
      </ModalBody>
    </Modal>
  );
}

interface SidebarVisibility {
  dashboard?: boolean;
  investments?: boolean;
  fire?: boolean;
  chat?: boolean;
  rules?: boolean;
  scheduled?: boolean;
  all?: boolean;
  budget?: boolean;
  [key: string]: boolean | undefined;
}

interface ActiveSession {
  path?: string;
  name?: string;
}

type SettingsSection = "general" | "customization" | "formats" | "about";

interface SortConfig {
  field: string;
  direction: "asc" | "desc";
}

interface SidebarProps {
  accounts: Account[];
  archivedAccounts?: Account[];
  marketValues: Record<string | number, number>;
  totalBalance?: number;
  selectedId: string | number;
  onSelectAccount: (id: string | number) => void;
  onUpdate: () => void;
  onClose: () => void;
  sidebarVisibility: SidebarVisibility;
  settingsSection?: SettingsSection;
  onChangeSettingsSection?: (section: SettingsSection) => void;
  activeSession?: ActiveSession;
  onSwitchSession?: () => void;
}

export default function Sidebar({
  accounts,
  archivedAccounts = [],
  marketValues,
  totalBalance = 0,
  selectedId,
  onSelectAccount,
  onUpdate,
  onClose,
  sidebarVisibility,
  settingsSection,
  onChangeSettingsSection,
  activeSession,
  onSwitchSession,
}: SidebarProps) {
  const { t } = useTranslation();
  const [showImportModal, setShowImportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showArchivedAccounts, setShowArchivedAccounts] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);

  const formatNumber = useFormatNumber();
  const formattedTotalBalance = formatNumber(totalBalance, {
    style: "currency",
  });
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy();

  const [showSortMenu, setShowSortMenu] = useState(false);
  const savedSort = usePortfolioPreferences(
    (state) => state.values[STORAGE_KEYS.ACCOUNT_SORT_CONFIG],
  );
  const savedOrder = usePortfolioPreferences(
    (state) => state.values[STORAGE_KEYS.ACCOUNT_ORDER],
  );
  const sortConfig = useMemo<SortConfig>(() => {
    try {
      return savedSort
        ? (JSON.parse(savedSort) as SortConfig)
        : { field: "name", direction: "asc" };
    } catch {
      return { field: "name", direction: "asc" };
    }
  }, [savedSort]);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        sortMenuRef.current &&
        !sortMenuRef.current.contains(event.target as Node)
      ) {
        setShowSortMenu(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const manualOrder = useMemo<(string | number)[]>(() => {
    try {
      return savedOrder ? (JSON.parse(savedOrder) as (string | number)[]) : [];
    } catch {
      return [];
    }
  }, [savedOrder]);

  const sortedAccounts = useMemo(() => {
    const list = [...accounts];

    if (sortConfig.field === "manual") {
      list.sort((a, b) => {
        const indexA = manualOrder.indexOf(a.id);
        const indexB = manualOrder.indexOf(b.id);

        if (indexA !== -1 && indexB !== -1) return indexA - indexB;
        if (indexA === -1 && indexB !== -1) return 1;
        if (indexA !== -1 && indexB === -1) return -1;
        return a.name.localeCompare(b.name);
      });
      return list;
    }

    list.sort((a, b) => {
      let valA: string | number = 0,
        valB: string | number = 0;

      if (sortConfig.field === "name") {
        valA = a.name.toLowerCase();
        valB = b.name.toLowerCase();
      } else if (sortConfig.field === "balance") {
        valA = a.balance;
        valB = b.balance;
      } else if (sortConfig.field === "value") {
        const cashA = a.balance;
        const marketA = marketValues[a.id] ?? 0;
        valA = cashA + marketA;

        const cashB = b.balance;
        const marketB = marketValues[b.id] ?? 0;
        valB = cashB + marketB;
      }

      if (valA < valB) return sortConfig.direction === "asc" ? -1 : 1;
      if (valA > valB) return sortConfig.direction === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }, [accounts, marketValues, sortConfig, manualOrder]);

  const handleSort = (field: string, direction: "asc" | "desc") => {
    const newConfig = { field, direction };
    setShowSortMenu(false);
    writePortfolioPreference(
      STORAGE_KEYS.ACCOUNT_SORT_CONFIG,
      JSON.stringify(newConfig),
    );
  };

  const handleReorder = (newAccountsList: { id: string | number }[]) => {
    const newOrder = newAccountsList.map((a) => a.id);
    writePortfolioPreference(
      STORAGE_KEYS.ACCOUNT_ORDER,
      JSON.stringify(newOrder),
    );
  };

  const handleSelect = (id: string | number) => {
    onSelectAccount(id);
  };

  const confirm = useConfirm();
  const { showToast } = useToast();

  async function handleRenameAccount(id: string | number, newName: string) {
    try {
      await rust.rename_account({ id, newName });
      onUpdate();
    } catch (e) {
      handleAsyncError({
        context: "Failed to rename account",
        error: e,
        userMessage: t("error.failed_to_rename"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  async function handleSetAccountArchived(
    id: string | number,
    archived: boolean,
  ) {
    try {
      await rust.set_account_archived({ id, archived });
      showToast(t(archived ? "account.archived" : "account.unarchived"), {
        type: "success",
      });
      if (archived && sameId(selectedId, id)) {
        onSelectAccount("dashboard");
      }
      onUpdate();
    } catch (e) {
      handleAsyncError({
        context: "Failed to update account archive status",
        error: e,
        userMessage: t("error.failed_to_archive"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  async function handleDeleteAccount(id: string | number) {
    const account = [...accounts, ...archivedAccounts].find((a) => a.id === id);
    const confirmed = await confirm(
      t("confirm.delete_account", { name: account?.name ?? id }),
      {
        title: t("confirm.delete_title"),
        kind: "warning",
        okLabel: t("confirm.delete"),
        cancelLabel: t("account.cancel"),
      },
    );
    if (!confirmed) return;
    try {
      await rust.delete_account({ id });
      onUpdate();
    } catch (e) {
      handleAsyncError({
        context: "Failed to delete account",
        error: e,
        userMessage: t("error.failed_to_delete"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  return (
    <div className="sidebar-container">
      {/* Header */}
      <div className="sidebar-header">
        <div className="flex items-center justify-between mb-3">
          <div className="sidebar-logo-container mb-0">
            <img
              src="/icon.png"
              alt="HoneyBear Folio"
              className="w-7 h-7 object-contain"
            />
            <div>
              <span className="text-sm font-bold text-bear-100">
                HoneyBear <span className="text-brand-500">Folio</span>
              </span>
              <p className="sidebar-subtitle">{t("sidebar.subtitle")}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-slate-500 hover:text-white transition-colors p-1.5 rounded-lg hover:bg-slate-800 cursor-pointer"
            title={t("app.hide_sidebar")}
            aria-label={t("app.hide_sidebar")}
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* Privacy stays available in settings; net worth is hidden there */}
        {selectedId === "settings" && (
          <div className="mb-2 flex justify-end">
            <button
              onClick={togglePrivacyMode}
              className="text-slate-400 hover:text-white transition-colors p-1 rounded-md hover:bg-slate-700/50"
              title={
                isPrivacyMode
                  ? t("sidebar.show_values")
                  : t("sidebar.hide_values")
              }
              aria-label={
                isPrivacyMode
                  ? t("sidebar.show_values")
                  : t("sidebar.hide_values")
              }
            >
              {isPrivacyMode ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>
          </div>
        )}
        {selectedId !== "settings" && (
          <div className="net-worth-card">
            <div className="flex items-center justify-between mb-2">
              <div className="net-worth-label !mb-0">
                <TrendingUp className="w-3.5 h-3.5" />
                {t("sidebar.net_worth")}
              </div>
              <button
                onClick={togglePrivacyMode}
                className="text-slate-400 hover:text-white transition-colors p-1 rounded-md hover:bg-slate-700/50"
                title={
                  isPrivacyMode
                    ? t("sidebar.show_values")
                    : t("sidebar.hide_values")
                }
                aria-label={
                  isPrivacyMode
                    ? t("sidebar.show_values")
                    : t("sidebar.hide_values")
                }
              >
                {isPrivacyMode ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
            <div
              className={`net-worth-value ${
                formattedTotalBalance.length > 20
                  ? "text-sm"
                  : formattedTotalBalance.length > 15
                    ? "text-base"
                    : "text-lg"
              }`}
            >
              <MaskedNumber
                value={totalBalance}
                options={{ style: "currency" }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Navigation */}
      <div
        className={
          selectedId === "settings"
            ? "sidebar-nav"
            : "sidebar-nav !flex-none max-h-[42%]"
        }
      >
        {selectedId === "settings" ? (
          /* Settings sub-navigation */
          <div>
            <button
              onClick={() => {
                handleSelect("dashboard");
              }}
              className="sidebar-back-button group mb-2"
            >
              <ArrowLeft className="w-4 h-4 transition-transform duration-200 group-hover:-translate-x-0.5" />
              <span className="font-medium">{t("settings.back")}</span>
            </button>
            <h2 className="sidebar-section-title">{t("nav.settings")}</h2>
            <div className="space-y-1">
              <button
                onClick={() => onChangeSettingsSection?.("general")}
                className={`sidebar-nav-item group ${
                  settingsSection === "general"
                    ? "sidebar-nav-item-active"
                    : "sidebar-nav-item-inactive"
                }`}
              >
                <SlidersHorizontal
                  className={`sidebar-nav-icon ${settingsSection === "general" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                />
                <span className="font-medium">{t("settings.general")}</span>
              </button>
              {
                <button
                  onClick={() => onChangeSettingsSection?.("customization")}
                  className={`sidebar-nav-item group ${
                    settingsSection === "customization"
                      ? "sidebar-nav-item-active"
                      : "sidebar-nav-item-inactive"
                  }`}
                >
                  <Brush
                    className={`sidebar-nav-icon ${settingsSection === "customization" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                  />
                  <span className="font-medium">
                    {t("settings.customization")}
                  </span>
                </button>
              }
              <button
                onClick={() => onChangeSettingsSection?.("formats")}
                className={`sidebar-nav-item group ${
                  settingsSection === "formats"
                    ? "sidebar-nav-item-active"
                    : "sidebar-nav-item-inactive"
                }`}
              >
                <Globe
                  className={`sidebar-nav-icon ${settingsSection === "formats" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                />
                <span className="font-medium">{t("settings.formats")}</span>
              </button>
              <button
                onClick={() => onChangeSettingsSection?.("about")}
                className={`sidebar-nav-item group ${
                  settingsSection === "about"
                    ? "sidebar-nav-item-active"
                    : "sidebar-nav-item-inactive"
                }`}
              >
                <Info
                  className={`sidebar-nav-icon ${settingsSection === "about" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                />
                <span className="font-medium">{t("settings.about")}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Normal navigation */
          <>
            <div>
              <h2 className="sidebar-section-title">{t("nav.overview")}</h2>
              <div className="space-y-1">
                {sidebarVisibility.dashboard !== false && (
                  <button
                    onClick={() => {
                      handleSelect("dashboard");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "dashboard"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <LayoutDashboard
                      className={`sidebar-nav-icon ${selectedId === "dashboard" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.dashboard")}</span>
                  </button>
                )}

                {sidebarVisibility.investments !== false && (
                  <button
                    onClick={() => {
                      handleSelect("investment-dashboard");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "investment-dashboard"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <PieChart
                      className={`sidebar-nav-icon ${selectedId === "investment-dashboard" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.investments")}</span>
                  </button>
                )}

                {sidebarVisibility.assets !== false && (
                  <button
                    onClick={() => {
                      handleSelect("asset-tracker");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "asset-tracker"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Gem
                      className={`sidebar-nav-icon ${selectedId === "asset-tracker" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.assets")}</span>
                  </button>
                )}

                {sidebarVisibility.liabilities !== false && (
                  <button
                    onClick={() => {
                      handleSelect("liability-tracker");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "liability-tracker"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Scale
                      className={`sidebar-nav-icon ${selectedId === "liability-tracker" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.liabilities")}</span>
                  </button>
                )}

                {sidebarVisibility.goals !== false && (
                  <button
                    onClick={() => {
                      handleSelect("goals");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "goals"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Target
                      className={`sidebar-nav-icon ${selectedId === "goals" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.goals")}</span>
                  </button>
                )}

                {sidebarVisibility.budget !== false && (
                  <button
                    onClick={() => {
                      handleSelect("budget");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "budget"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Receipt
                      className={`sidebar-nav-icon ${selectedId === "budget" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.budget")}</span>
                  </button>
                )}

                {sidebarVisibility.fire !== false && (
                  <button
                    onClick={() => {
                      handleSelect("fire-calculator");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "fire-calculator"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Calculator
                      className={`sidebar-nav-icon ${selectedId === "fire-calculator" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">
                      {t("nav.fire_calculator")}
                    </span>
                  </button>
                )}

                {sidebarVisibility.chat !== false && (
                  <button
                    onClick={() => {
                      handleSelect("chat");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "chat"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <Bot
                      className={`sidebar-nav-icon ${selectedId === "chat" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.ai_assistant")}</span>
                  </button>
                )}

                {sidebarVisibility.rules !== false && (
                  <button
                    onClick={() => {
                      handleSelect("rules");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "rules"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <BookOpenCheck
                      className={`sidebar-nav-icon ${selectedId === "rules" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.rules")}</span>
                  </button>
                )}

                {sidebarVisibility.scheduled !== false && (
                  <button
                    onClick={() => {
                      handleSelect("scheduled");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "scheduled"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <CalendarClock
                      className={`sidebar-nav-icon ${selectedId === "scheduled" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">{t("nav.scheduled")}</span>
                  </button>
                )}

                {sidebarVisibility.all !== false && (
                  <button
                    onClick={() => {
                      handleSelect("all");
                    }}
                    className={`sidebar-nav-item group ${
                      selectedId === "all"
                        ? "sidebar-nav-item-active"
                        : "sidebar-nav-item-inactive"
                    }`}
                  >
                    <List
                      className={`sidebar-nav-icon ${selectedId === "all" ? "sidebar-nav-icon-active" : "sidebar-nav-icon-inactive"}`}
                    />
                    <span className="font-medium">
                      {t("nav.all_transactions")}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {selectedId !== "settings" && (
        <div className="sidebar-accounts">
          <div className="sidebar-section-header">
            <h2 className="sidebar-section-title-inline">
              {t("dashboard.accounts_breakdown")}
            </h2>
            <div className="flex items-center gap-1">
              <div className="relative" ref={sortMenuRef}>
                <button
                  onClick={() => {
                    setShowSortMenu(!showSortMenu);
                  }}
                  className="sidebar-add-button"
                  title={t("sort.sort_by")}
                  aria-label={t("sort.sort_by")}
                  aria-haspopup="true"
                  aria-expanded={showSortMenu}
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </button>
                {showSortMenu && (
                  <div className="absolute right-0 top-full mt-2 min-w-[12rem] max-w-full bg-slate-800 border border-slate-700 rounded-lg shadow-xl z-50 overflow-hidden">
                    <div className="py-1">
                      <div className="px-3 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wider bg-slate-800/50 border-b border-slate-700/50">
                        {t("sort.sort_by")}
                      </div>
                      {[
                        {
                          label: t("sort.manual"),
                          field: "manual",
                          dir: "asc" as const,
                        },
                        {
                          label: t("sort.name_asc"),
                          field: "name",
                          dir: "asc" as const,
                        },
                        {
                          label: t("sort.name_desc"),
                          field: "name",
                          dir: "desc" as const,
                        },
                        {
                          label: t("sort.balance_asc"),
                          field: "balance",
                          dir: "asc" as const,
                        },
                        {
                          label: t("sort.balance_desc"),
                          field: "balance",
                          dir: "desc" as const,
                        },
                        {
                          label: t("sort.value_asc"),
                          field: "value",
                          dir: "asc" as const,
                        },
                        {
                          label: t("sort.value_desc"),
                          field: "value",
                          dir: "desc" as const,
                        },
                      ].map((opt) => (
                        <button
                          key={`${opt.field}-${opt.dir}`}
                          onClick={() => {
                            handleSort(opt.field, opt.dir);
                          }}
                          className={`w-full text-left px-3 py-2 text-sm hover:bg-slate-700 transition-colors flex items-center justify-between ${
                            sortConfig.field === opt.field &&
                            sortConfig.direction === opt.dir
                              ? "text-brand-400 bg-slate-700/50"
                              : "text-slate-300"
                          }`}
                        >
                          {opt.label}
                          {sortConfig.field === opt.field &&
                            sortConfig.direction === opt.dir && (
                              <div className="w-1.5 h-1.5 rounded-full bg-brand-500"></div>
                            )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <button
                onClick={() => {
                  setShowAccountModal(true);
                }}
                className="sidebar-add-button"
                aria-label={t("account.new_account")}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <AccountList
            accounts={sortedAccounts}
            selectedId={selectedId}
            onSelectAccount={onSelectAccount}
            marketValues={marketValues}
            Icon={CreditCard}
            onReorder={handleReorder}
            isDraggable={sortConfig.field === "manual"}
            onRenameAccount={(id, newName) => {
              void handleRenameAccount(id, newName);
            }}
            onDeleteAccount={(id) => {
              void handleDeleteAccount(id);
            }}
            onArchiveAccount={(id) => {
              void handleSetAccountArchived(id, true);
            }}
          />

          {archivedAccounts.length > 0 && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => {
                  setShowArchivedAccounts((value) => !value);
                }}
                aria-expanded={showArchivedAccounts}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-300 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                {t("account.archived_section", {
                  count: archivedAccounts.length,
                })}
              </button>
              {showArchivedAccounts && (
                <div className="mt-1 opacity-70">
                  <AccountList
                    accounts={archivedAccounts}
                    selectedId={selectedId}
                    onSelectAccount={onSelectAccount}
                    Icon={CreditCard}
                    onRenameAccount={(id, newName) => {
                      void handleRenameAccount(id, newName);
                    }}
                    onDeleteAccount={(id) => {
                      void handleDeleteAccount(id);
                    }}
                    onUnarchiveAccount={(id) => {
                      void handleSetAccountArchived(id, false);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Footer */}
      <div className="sidebar-footer">
        {activeSession && onSwitchSession && (
          <button
            onClick={onSwitchSession}
            className="w-full flex items-center gap-2 px-3 py-1.5 mb-1 text-xs text-slate-500 dark:text-slate-400 hover:text-brand-600 dark:hover:text-brand-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
            title={t("session.switch_session")}
            aria-label={t("session.switch_session")}
          >
            <RefreshCw className="w-3 h-3" />
            <span className="truncate">{activeSession.name}</span>
          </button>
        )}
        <div className="sidebar-footer-buttons">
          <button
            onClick={() => {
              setShowImportModal(true);
            }}
            className="sidebar-footer-button"
          >
            <Download className="w-4 h-4" />
            <span className="text-xs font-medium">{t("footer.import")}</span>
          </button>
          <button
            onClick={() => {
              setShowExportModal(true);
            }}
            className="sidebar-footer-button"
          >
            <Upload className="w-4 h-4" />
            <span className="text-xs font-medium">{t("footer.export")}</span>
          </button>
          <button
            onClick={() => {
              handleSelect(
                selectedId === "settings" ? "dashboard" : "settings",
              );
            }}
            className="sidebar-footer-button"
          >
            <Settings className="w-4 h-4" />
            <span className="text-xs font-medium">{t("footer.settings")}</span>
          </button>
        </div>
      </div>

      {showImportModal && (
        <Suspense
          fallback={
            <LoadingModal
              onClose={() => {
                setShowImportModal(false);
              }}
            />
          }
        >
          <ImportModal
            onClose={() => {
              setShowImportModal(false);
            }}
            onImportComplete={() => {
              onUpdate();
            }}
          />
        </Suspense>
      )}

      {showExportModal && (
        <Suspense
          fallback={
            <LoadingModal
              onClose={() => {
                setShowExportModal(false);
              }}
            />
          }
        >
          <ExportModal
            onClose={() => {
              setShowExportModal(false);
            }}
          />
        </Suspense>
      )}

      {showAccountModal && (
        <Suspense
          fallback={
            <LoadingModal
              onClose={() => {
                setShowAccountModal(false);
              }}
            />
          }
        >
          <AccountModal
            onClose={() => {
              setShowAccountModal(false);
            }}
            onUpdate={onUpdate}
          />
        </Suspense>
      )}
    </div>
  );
}
