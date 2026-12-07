// Build-time version and commit, injected by Vite. About uses these directly.
export const APP_VERSION: string | null =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : null;
export const APP_COMMIT: string | null =
  typeof __APP_COMMIT__ !== "undefined" ? __APP_COMMIT__ : null;

// A release build is a production build with a version available
export const IS_RELEASE: boolean = import.meta.env.PROD && !!APP_VERSION;
