import { Settings } from "lucide-react";
import "../../styles/Settings.css";
import { useNumberFormat } from "../../stores/number-format";
import { useTheme } from "../../stores/theme";
import ErrorBoundary from "../../components/layout/ErrorBoundary";
import { useState, useEffect } from "react";
import { Tooltip } from "../../components/ui/Tooltip";
import { rust } from "../../api/tauri-client";
import { save } from "@tauri-apps/plugin-dialog";
import { open } from "@tauri-apps/plugin-shell";
import { useTranslation } from "react-i18next";

import { useCustomRate } from "../../hooks/useCustomRate";
import { useConfirm } from "../../stores/confirm";
import { useDashboardPreferencesStore } from "../../stores/dashboard-preferences";
import { useToast } from "../../stores/toast";
import { handleAsyncError, logError } from "../../utils/errors";
import useTagColors from "../../hooks/useTagColors";
import {
  APP_DEFAULTS,
  DEFAULT_SIDEBAR_VISIBILITY,
  RESETTABLE_STORAGE_KEYS,
  STORAGE_KEYS,
} from "../../constants/app";

import GeneralSection from "./GeneralSection";
import CustomizationSection from "./CustomizationSection";
import FormatsSection from "./FormatsSection";
import AboutSection from "./AboutSection";

interface SettingsViewProps {
  activeSection?: "general" | "customization" | "formats" | "about";
  sidebarVisibility?: Record<string, boolean>;
  onChangeSidebarVisibility?: (visibility: Record<string, boolean>) => void;
}

export default function SettingsView({
  activeSection,
  sidebarVisibility,
  onChangeSidebarVisibility,
}: SettingsViewProps) {
  const [tooltip, setTooltip] = useState<{
    text: string;
    anchor: DOMRect;
  } | null>(null);
  const { t } = useTranslation();
  const {
    locale,
    setLocale,
    currency,
    setCurrency,
    dateFormat,
    setDateFormat,
    firstDayOfWeek,
    setFirstDayOfWeek,
    uiLanguage,
    setUiLanguage,
  } = useNumberFormat();
  const { setTheme } = useTheme();
  const [dbPath, setDbPath] = useState("");
  const { checkAndPrompt, dialog } = useCustomRate();
  const confirm = useConfirm();
  const { showToast } = useToast();
  const { resetAll: resetTagColors } = useTagColors();
  const [backupRetention, setBackupRetention] = useState(10);
  const [fontSize, setFontSize] = useState(() => {
    try {
      const v = localStorage.getItem(STORAGE_KEYS.FONT_SIZE);
      return v ? parseFloat(v) : APP_DEFAULTS.FONT_SIZE;
    } catch {
      return APP_DEFAULTS.FONT_SIZE;
    }
  });

  useEffect(() => {
    try {
      document.documentElement.style.setProperty(
        "--hb-font-size",
        String(fontSize),
      );
      localStorage.setItem(STORAGE_KEYS.FONT_SIZE, String(fontSize));
    } catch (e: unknown) {
      logError("Failed to apply font size", e);
    }
  }, [fontSize]);

  useEffect(() => {
    void (async () => {
      try {
        const p = await rust.get_db_path_command();
        setDbPath(p);
      } catch (e: unknown) {
        logError("Failed to fetch DB path", e);
      }
    })();
  }, []);

  useEffect(() => {
    void rust
      .get_backup_retention()
      .then(setBackupRetention)
      .catch((error: unknown) => {
        handleAsyncError({
          context: "Failed to load backup retention setting",
          error,
          userMessage: t("error.operation_failed"),
          toast: (message) => {
            showToast(message, { type: "error" });
          },
        });
      });
  }, [showToast, t]);

  async function handleBackupRetentionChange(retention: number) {
    const previousRetention = backupRetention;
    setBackupRetention(retention);
    try {
      await rust.set_backup_retention({ retention });
    } catch (error: unknown) {
      setBackupRetention(previousRetention);
      handleAsyncError({
        context: "Failed to save backup retention setting",
        error,
        userMessage: t("error.operation_failed"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
      throw error;
    }
  }

  function showTooltip(e: React.MouseEvent | React.FocusEvent) {
    const el = e.currentTarget as HTMLElement;
    const text = el.getAttribute("data-tooltip");
    if (!text) return;
    el.setAttribute("aria-describedby", "settings-tooltip");
    setTooltip({ text, anchor: el.getBoundingClientRect() });
  }

  function hideTooltip(e: React.MouseEvent | React.FocusEvent) {
    const el = e.currentTarget as HTMLElement;
    el.removeAttribute("aria-describedby");
    setTooltip(null);
  }

  async function openExternal(url: string) {
    try {
      await open(url);
    } catch (e: unknown) {
      handleAsyncError({
        context: "Failed to open external URL",
        error: e,
        userMessage: t("error.operation_failed"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  async function handleSelectDb() {
    try {
      const defaultPath = dbPath && dbPath.length > 0 ? dbPath : undefined;
      const path = await save({
        ...(defaultPath ? { defaultPath } : {}),
        filters: [{ name: "SQLite", extensions: ["db", "sqlite"] }],
      });
      if (path) {
        await rust.set_db_path({ path });
        window.dispatchEvent(
          new CustomEvent("portfolio-path-changed", { detail: path }),
        );
      }
    } catch (e: unknown) {
      handleAsyncError({
        context: "Failed to select DB file",
        error: e,
        userMessage: t("error.operation_failed"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  async function handleResetDefaults() {
    try {
      const confirmed = await (
        confirm as (
          message: string,
          options?: Record<string, unknown>,
        ) => Promise<boolean>
      )(t("settings.reset_confirm"), {
        kind: "warning",
      });
      if (!confirmed) return;

      try {
        RESETTABLE_STORAGE_KEYS.forEach((key) => {
          localStorage.removeItem(key);
        });
      } catch {
        /* ignore */
      }

      setLocale(APP_DEFAULTS.LOCALE);
      setCurrency(APP_DEFAULTS.CURRENCY);
      setTheme(APP_DEFAULTS.THEME);
      setFontSize(APP_DEFAULTS.FONT_SIZE);
      setDateFormat(APP_DEFAULTS.DATE_FORMAT);
      setFirstDayOfWeek(APP_DEFAULTS.FIRST_DAY_OF_WEEK);
      setUiLanguage(APP_DEFAULTS.UI_LANGUAGE);
      await rust.set_backup_retention({ retention: 10 });
      setBackupRetention(10);
      resetTagColors();
      onChangeSidebarVisibility?.({ ...DEFAULT_SIDEBAR_VISIBILITY });
      useDashboardPreferencesStore.getState().resetAll();

      try {
        await rust.reset_db_path();
        const path = await rust.get_db_path_command();
        window.dispatchEvent(
          new CustomEvent("portfolio-path-changed", { detail: path }),
        );
      } catch (e: unknown) {
        logError("Failed to reset DB path", e);
      }
    } catch (e: unknown) {
      handleAsyncError({
        context: "Failed to reset defaults",
        error: e,
        userMessage: t("error.operation_failed"),
        toast: (message) => {
          showToast(message, { type: "error" });
        },
      });
    }
  }

  return (
    <ErrorBoundary>
      <div className="settings-view">
        <div className="settings-view-header">
          <Settings className="w-6 h-6 text-brand-400" />
          <h1 className="settings-view-title">{t("settings.title")}</h1>
        </div>

        <div className="settings-view-body">
          <div className="settings-section-title">
            <h3 className="settings-section-heading">
              {activeSection === "general"
                ? t("settings.general")
                : activeSection === "customization"
                  ? t("settings.customization")
                  : activeSection === "formats"
                    ? t("settings.formats")
                    : t("settings.about")}
            </h3>
          </div>

          {activeSection === "general" && (
            <GeneralSection
              uiLanguage={uiLanguage}
              setUiLanguage={setUiLanguage}
              dbPath={dbPath}
              backupRetention={backupRetention}
              onBackupRetentionChange={handleBackupRetentionChange}
              handleSelectDb={() => {
                void handleSelectDb();
              }}
              showTooltip={showTooltip}
              hideTooltip={hideTooltip}
            />
          )}

          {activeSection === "customization" && onChangeSidebarVisibility && (
            <CustomizationSection
              sidebarVisibility={
                (sidebarVisibility ?? DEFAULT_SIDEBAR_VISIBILITY) as Record<
                  string,
                  boolean
                >
              }
              onChangeSidebarVisibility={onChangeSidebarVisibility}
              showTooltip={showTooltip}
              hideTooltip={hideTooltip}
              fontSize={fontSize}
              setFontSize={setFontSize}
            />
          )}

          {activeSection === "formats" && (
            <FormatsSection
              locale={locale}
              setLocale={setLocale}
              currency={currency}
              setCurrency={setCurrency}
              dateFormat={dateFormat}
              setDateFormat={setDateFormat}
              firstDayOfWeek={firstDayOfWeek}
              setFirstDayOfWeek={setFirstDayOfWeek}
              checkAndPrompt={checkAndPrompt}
              showTooltip={showTooltip}
              hideTooltip={hideTooltip}
            />
          )}

          {activeSection === "about" && (
            <AboutSection
              openExternal={(url) => {
                void openExternal(url);
              }}
            />
          )}
        </div>

        <div className="settings-view-footer">
          <button
            type="button"
            onClick={() => {
              void handleResetDefaults();
            }}
            className="reset-button"
            aria-label={t("settings.reset_to_defaults")}
          >
            {t("settings.reset_to_defaults")}
          </button>
        </div>
      </div>
      {tooltip && <Tooltip id="settings-tooltip" {...tooltip} />}
      {dialog}
    </ErrorBoundary>
  );
}
