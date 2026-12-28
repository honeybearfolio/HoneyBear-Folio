import { lazy, Suspense, useState, useMemo, useRef, useEffect } from "react";
import { Modal, ModalBody, ModalHeader } from "../ui/Modal";
import {
  TrendingUp,
  Download,
  Upload,
  Settings,
  Eye,
  EyeOff,
  PanelLeftClose,
  RefreshCw,
} from "lucide-react";
import SidebarNav, {
  type SettingsSection,
  type SidebarVisibility,
} from "./SidebarNav";
import SidebarAccounts from "./SidebarAccounts";
import {
  parseManualOrder,
  parseSortConfig,
  sortAccounts,
} from "./sidebar-sort";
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

interface ActiveSession {
  path?: string;
  name?: string;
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
  const sortConfig = useMemo(() => parseSortConfig(savedSort), [savedSort]);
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

  const manualOrder = useMemo(() => parseManualOrder(savedOrder), [savedOrder]);

  const sortedAccounts = useMemo(
    () => sortAccounts(accounts, sortConfig, manualOrder, marketValues),
    [accounts, marketValues, sortConfig, manualOrder],
  );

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

      <SidebarNav
        selectedId={selectedId}
        onSelect={handleSelect}
        sidebarVisibility={sidebarVisibility}
        settingsSection={settingsSection}
        onChangeSettingsSection={onChangeSettingsSection}
      />

      <SidebarAccounts
        accounts={sortedAccounts}
        archivedAccounts={archivedAccounts}
        marketValues={marketValues}
        selectedId={selectedId}
        onSelectAccount={onSelectAccount}
        sortConfig={sortConfig}
        showSortMenu={showSortMenu}
        setShowSortMenu={setShowSortMenu}
        sortMenuRef={sortMenuRef}
        onSort={handleSort}
        onReorder={handleReorder}
        onAddAccount={() => {
          setShowAccountModal(true);
        }}
        showArchivedAccounts={showArchivedAccounts}
        setShowArchivedAccounts={setShowArchivedAccounts}
        onRenameAccount={(id, newName) => {
          void handleRenameAccount(id, newName);
        }}
        onDeleteAccount={(id) => {
          void handleDeleteAccount(id);
        }}
        onArchiveAccount={(id, archived) => {
          void handleSetAccountArchived(id, archived);
        }}
      />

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
