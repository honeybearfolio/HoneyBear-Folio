import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  List,
  PieChart,
  Calculator,
  SlidersHorizontal,
  Brush,
  Globe,
  Info,
  BookOpenCheck,
  CalendarClock,
  ArrowLeft,
  Bot,
  Gem,
  Scale,
  Target,
  Receipt,
} from "lucide-react";

export type SettingsSection = "general" | "customization" | "formats" | "about";

export interface SidebarVisibility {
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

interface SidebarNavProps {
  selectedId: string | number;
  onSelect: (id: string | number) => void;
  sidebarVisibility: SidebarVisibility;
  settingsSection?: SettingsSection | undefined;
  onChangeSettingsSection?: ((section: SettingsSection) => void) | undefined;
}

export default function SidebarNav({
  selectedId,
  onSelect,
  sidebarVisibility,
  settingsSection,
  onChangeSettingsSection,
}: SidebarNavProps) {
  const { t } = useTranslation();
  return (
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
              onSelect("dashboard");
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
                    onSelect("dashboard");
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
                    onSelect("investment-dashboard");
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
                    onSelect("asset-tracker");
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
                    onSelect("liability-tracker");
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
                    onSelect("goals");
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
                    onSelect("budget");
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
                    onSelect("fire-calculator");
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
                    onSelect("chat");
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
                    onSelect("rules");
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
                    onSelect("scheduled");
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
                    onSelect("all");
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
  );
}
