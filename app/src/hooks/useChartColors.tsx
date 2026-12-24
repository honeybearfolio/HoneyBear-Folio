import { useMemo } from "react";
import useIsDark from "./useIsDark";
import useIsHighContrast from "./useIsHighContrast";
import useDocumentClass from "./useDocumentClass";

const PIE_PALETTES = {
  light: [
    "#b74506",
    "#42576d",
    "#a05d00",
    "#00735c",
    "#7c3d99",
    "#a2375c",
    "#006a80",
    "#70502c",
  ],
  dark: [
    "#ffab20",
    "#a8c8ed",
    "#ffcc70",
    "#62d5b0",
    "#d3adf5",
    "#ff9fb5",
    "#70d4e5",
    "#e8bd92",
  ],
  inkLight: [
    "#202020",
    "#303030",
    "#404040",
    "#505050",
    "#606060",
    "#707070",
    "#808080",
    "#909090",
  ],
  inkDark: [
    "#ffffff",
    "#eeeeee",
    "#dddddd",
    "#cccccc",
    "#bbbbbb",
    "#aaaaaa",
    "#999999",
    "#888888",
  ],
};

export interface ChartColors {
  primary: string;
  secondary: string;
  success: string;
  line: string;
  profit: string;
  loss: string;
  text: string;
  grid: string;
  background: string;
  tooltipBg: string;
  tooltipText: string;
  tooltipBorder: string;
  palette: string[];
  piePalette: string[];
}

export default function useChartColors(): ChartColors {
  const isDark = useIsDark();
  const isHighContrast = useIsHighContrast();
  const isInk = useDocumentClass("ink");

  const colors = useMemo<ChartColors>(() => {
    // Read computed styles from the root element to get CSS variables
    const style = getComputedStyle(document.documentElement);
    const getVal = (name: string): string =>
      style.getPropertyValue(name).trim();

    const brand300 = getVal("--color-brand-300") || "#ffc44a";
    const brand400 = getVal("--color-brand-400") || "#ffab20";
    const brand500 = getVal("--color-brand-500") || "#f98c07";
    const brand700 = getVal("--color-brand-700") || "#b74506";

    const slate50 = getVal("--color-slate-50") || "#f6f5f5";
    const slate200 = getVal("--color-slate-200") || "#d2cfce";
    const slate400 = getVal("--color-slate-400") || "#8c8582";
    const slate500 = getVal("--color-slate-500") || "#716a67";
    const slate600 = getVal("--color-slate-600") || "#615a57";
    const slate700 = getVal("--color-slate-700") || "#514b49";
    const slate800 = getVal("--color-slate-800") || "#474240";
    const slate900 = getVal("--color-slate-900") || "#3e3a38";
    // Standard financial colors (hardcoded as requested)
    const emerald500 = "#10b981";
    const rose500 = "#f43f5e";

    const tooltipBg = isDark ? slate800 : "#ffffff";
    const tooltipText = isDark
      ? getVal("--color-slate-100") || "#e7e6e5"
      : slate700;
    const tooltipBorder = isDark ? slate600 : slate200;

    return {
      primary: brand500,
      secondary: slate500,
      success: emerald500,
      line: brand500,
      profit: emerald500,
      loss: rose500,
      text: isDark ? slate400 : slate600,
      grid: isDark ? slate800 : slate200,
      background: isDark ? slate900 : slate50,
      tooltipBg,
      tooltipText,
      tooltipBorder,
      palette: [
        brand500,
        slate600,
        brand300,
        slate400,
        brand700,
        slate800,
        brand400,
        slate500,
      ],
      piePalette: isInk
        ? isDark
          ? PIE_PALETTES.inkDark
          : PIE_PALETTES.inkLight
        : isDark
          ? PIE_PALETTES.dark
          : PIE_PALETTES.light,
    };
    // High contrast changes the computed CSS variables read above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark, isHighContrast, isInk]);

  return colors;
}
