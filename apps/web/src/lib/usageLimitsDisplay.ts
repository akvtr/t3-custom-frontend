/**
 * This fork always counts limits up as they are used. It replaces the `usageLimitsShowUsed`
 * setting because the desktop app stores that setting's upstream default, so changing the default
 * here would not reach an existing install.
 */
export const USAGE_LIMITS_SHOW_USED: boolean = true;
