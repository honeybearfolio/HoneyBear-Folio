/** Settings font-size multiplier. 1 is 100%. */
export function readFontScale(): number {
  if (typeof document === "undefined") return 1;
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue("--hb-font-size")
    .trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value) || value <= 0) return 1;
  return value;
}

/** Canvas text does not follow rem, so scale those sizes from the same setting. */
export function scaledFontPx(basePx: number): number {
  return Math.round(basePx * readFontScale() * 10) / 10;
}
