import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Typed alias for test-time assignment of build-time globals
const _g = globalThis as unknown as Record<string, string | undefined>;

describe("version utilities", () => {
  let originalEnv: ImportMetaEnv;

  beforeEach(() => {
    // Store original import.meta.env
    originalEnv = { ...import.meta.env };
    // Reset modules to get fresh imports
    vi.resetModules();
  });

  afterEach(() => {
    // Restore original env
    Object.assign(import.meta.env, originalEnv);
    vi.resetModules();
  });

  describe("IS_RELEASE", () => {
    it("is true when PROD is true and APP_VERSION is defined", async () => {
      import.meta.env.PROD = true;
      _g.__APP_VERSION__ = "1.0.0";

      const { IS_RELEASE } = await import("../../utils/version.js");

      expect(IS_RELEASE).toBe(true);

      delete _g.__APP_VERSION__;
    });

    it("is false when PROD is false", async () => {
      import.meta.env.PROD = false;
      _g.__APP_VERSION__ = "1.0.0";

      const { IS_RELEASE } = await import("../../utils/version.js");

      expect(IS_RELEASE).toBe(false);

      delete _g.__APP_VERSION__;
    });

    it("is false when APP_VERSION is not defined", async () => {
      import.meta.env.PROD = true;
      _g.__APP_VERSION__ = undefined;

      const { IS_RELEASE } = await import("../../utils/version.js");

      expect(IS_RELEASE).toBe(false);
    });
  });

  describe("exports", () => {
    it("exports APP_VERSION", async () => {
      _g.__APP_VERSION__ = "2.0.0";

      const { APP_VERSION } = await import("../../utils/version.js");

      expect(APP_VERSION).toBe("2.0.0");

      delete _g.__APP_VERSION__;
    });

    it("exports APP_COMMIT", async () => {
      _g.__APP_COMMIT__ = "def5678";

      const { APP_COMMIT } = await import("../../utils/version.js");

      expect(APP_COMMIT).toBe("def5678");

      delete _g.__APP_COMMIT__;
    });
  });
});
