export type SceneTheme = 'neon' | 'day';

/**
 * Resolves the active visual theme from `?theme=neon` (default) or `?theme=day`.
 */
export function resolveTheme(search: string = window.location.search): SceneTheme {
  const param = new URLSearchParams(search).get('theme')?.toLowerCase();
  if (param === 'day') return 'day';
  return 'neon';
}
