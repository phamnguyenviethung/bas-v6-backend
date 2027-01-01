export const CATEGORY_STYLES = ['soft', 'solid', 'outline', 'tinted', 'gradient', 'dot'] as const;
export type CategoryStyle = (typeof CATEGORY_STYLES)[number];

export const CATEGORY_ICON_MAX_LENGTH = 48;
export const CATEGORY_ICON_PATTERN = /^[a-z0-9-]+$/;
export const CATEGORY_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
