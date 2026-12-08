import { Settings } from "lucide-react";
import "../../styles/Settings.css";
import { useNumberFormat } from "../../stores/number-format";
import { useTheme } from "../../stores/theme";
import ErrorBoundary from "../../components/layout/ErrorBoundary";
import { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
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
    anchorTop: number;
    anchorBottom: number;
    centerX: number;
    position: { left: number; top: number } | null;
    placement: "above" | "below";
  } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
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

  useLayoutEffect(() => {
    if (!tooltip || !tooltipRef.current) return;

    const tooltipRect = tooltipRef.current.getBoundingClientRect();
    const left = Math.round(
      Math.max(
        12,
        Math.min(
          tooltip.centerX - tooltipRect.width / 2,
          window.innerWidth - tooltipRect.width - 12,
        ),
      ),
    );
    const spaceAbove = tooltip.anchorTop - 12;
    const spaceBelow = window.innerHeight - tooltip.anchorBottom - 12;
    const placement =
      spaceAbove >= tooltipRect.height || spaceAbove >= spaceBelow
        ? "above"
        : "below";
    const requestedTop =
      placement === "above"
        ? tooltip.anchorTop - tooltipRect.height - 10
        : tooltip.anchorBottom + 10;
    const top = Math.round(
      Math.max(
        12,
        Math.min(requestedTop, window.innerHeight - tooltipRect.height - 12),
      ),
    );

    setTooltip((current) => {
      if (!current) return current;
      if (
        current.position?.left === left &&
        current.position.top === top &&
        current.placement === placement
      ) {
        return current;
      }
      return { ...current, position: { left, top }, placement };
    });
  }, [
    tooltip?.anchorBottom,
    tooltip?.anchorTop,
    tooltip?.centerX,
    tooltip?.text,
  ]);

  function showTooltip(e: React.MouseEvent | React.FocusEvent) {
    const el = e.currentTarget as HTMLElement;
    const text = el.getAttribute("data-tooltip");
    if (!text) return;
    const rect = el.getBoundingClientRect();
    el.setAttribute("aria-describedby", "settings-tooltip");
    setTooltip({
      text,
      anchorTop: rect.top,
      anchorBottom: rect.bottom,
      centerX: rect.left + rect.width / 2,
      position: null,
      placement: "above",
    });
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
      {tooltip &&
        createPortal(
          <div
            ref={tooltipRef}
            id="settings-tooltip"
            className="settings-tooltip"
            role="tooltip"
            data-placement={tooltip.placement}
            style={{
              left: tooltip.position?.left ?? tooltip.centerX,
              top: tooltip.position?.top ?? tooltip.anchorTop,
              visibility: tooltip.position ? "visible" : "hidden",
            }}
          >
            {tooltip.text}
          </div>,
          document.body,
        )}
      {dialog}
    </ErrorBoundary>
  );
}
