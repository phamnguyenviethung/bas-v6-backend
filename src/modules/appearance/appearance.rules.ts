export type AppearanceTarget = 'confessions' | 'dashboard';
export type Appearance = { themeId: 'default' | 'xmas'; decorEnabled: boolean; effectsEnabled: boolean };
export const defaultAppearance: Appearance = { themeId: 'default', decorEnabled: true, effectsEnabled: false };
export function publicAppearance(input: Appearance): Appearance {
  return { themeId: input.themeId, decorEnabled: input.decorEnabled, effectsEnabled: input.effectsEnabled };
}
export function validAppearance(input: Appearance) {
  return !input.effectsEnabled || (input.decorEnabled && input.themeId === 'xmas');
}
