/** Build-time settings. None of these are secrets. */
export const config = {
  googleClientId: (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim(),
  deploymentId: (import.meta.env.VITE_APPS_SCRIPT_DEPLOYMENT_ID ?? '').trim(),
  logoUrl: (import.meta.env.VITE_LOGO_URL ?? '').trim(),
};
