import { useTranslation } from "react-i18next";
import { Plus, CreditCard, ArrowUpDown, Archive } from "lucide-react";
import AccountList from "../../features/accounts/AccountList";
import type { Account } from "../../api/types";
import type { SortConfig } from "./sidebar-sort";
import type { RefObject } from "react";

interface SidebarAccountsProps {
  accounts: Account[];
  archivedAccounts: Account[];
  marketValues: Record<string | number, number>;
  selectedId: string | number;
  onSelectAccount: (id: string | number) => void;
  sortConfig: SortConfig;
  showSortMenu: boolean;
  setShowSortMenu: (value: boolean | ((prev: boolean) => boolean)) => void;
  sortMenuRef: RefObject<HTMLDivElement | null>;
  onSort: (field: string, direction: "asc" | "desc") => void;
  onReorder: (accounts: { id: string | number }[]) => void;
  onAddAccount: () => void;
  showArchivedAccounts: boolean;
  setShowArchivedAccounts: (
    value: boolean | ((prev: boolean) => boolean),
  ) => void;
  onRenameAccount: (id: string | number, newName: string) => void;
  onDeleteAccount: (id: string | number) => void;
  onArchiveAccount: (id: string | number, archived: boolean) => void;
}

export default function SidebarAccounts({
  accounts,
  archivedAccounts,
  marketValues,
  selectedId,
  onSelectAccount,
  sortConfig,
  showSortMenu,
  setShowSortMenu,
  sortMenuRef,
  onSort,
  onReorder,
  onAddAccount,
  showArchivedAccounts,
  setShowArchivedAccounts,
  onRenameAccount,
  onDeleteAccount,
  onArchiveAccount,
}: SidebarAccountsProps) {
  const { t } = useTranslation();
  return (
    <>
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
                            onSort(opt.field, opt.dir);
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
                  onAddAccount();
                }}
                className="sidebar-add-button"
                aria-label={t("account.new_account")}
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          <AccountList
            accounts={accounts}
            selectedId={selectedId}
            onSelectAccount={onSelectAccount}
            marketValues={marketValues}
            Icon={CreditCard}
            onReorder={onReorder}
            isDraggable={sortConfig.field === "manual"}
            onRenameAccount={onRenameAccount}
            onDeleteAccount={onDeleteAccount}
            onArchiveAccount={(id) => {
              onArchiveAccount(id, true);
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
                    onRenameAccount={onRenameAccount}
                    onDeleteAccount={onDeleteAccount}
                    onUnarchiveAccount={(id) => {
                      onArchiveAccount(id, false);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
