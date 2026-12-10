import { randomUUID } from 'node:crypto';
import { and, asc, eq, ilike } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { confessionCategories } from '@/lib/db/schema';
import {
  CATEGORY_COLOR_PATTERN,
  CATEGORY_ICON_MAX_LENGTH,
  CATEGORY_ICON_PATTERN,
  CATEGORY_STYLES,
  type CategoryStyle
} from './category.constants';
import { CategoryError, databaseErrorCode } from './category.schema';
export interface CategoryInput {
  name: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  style?: CategoryStyle | null;
  isActive?: boolean;
}
export function normalizeCategory(input: Partial<CategoryInput>) {
  const name = input.name?.trim();
  if (input.name !== undefined && (!name || name.length > 200))
    throw new CategoryError(422, 'Category name must contain 1–200 characters');
  const description = input.description?.trim() || null;
  if (description && description.length > 2000)
    throw new CategoryError(422, 'Description must contain at most 2000 characters');
  const icon = input.icon === undefined ? undefined : input.icon?.trim() || null;
  if (icon && (icon.length > CATEGORY_ICON_MAX_LENGTH || !CATEGORY_ICON_PATTERN.test(icon)))
    throw new CategoryError(422, 'Invalid category icon');
  const rawColor = input.color === undefined ? undefined : input.color?.trim() || null;
  if (rawColor && !CATEGORY_COLOR_PATTERN.test(rawColor))
    throw new CategoryError(422, 'Category color must be a 6-digit hex code');
  const color = rawColor === undefined ? undefined : rawColor ? rawColor.toLowerCase() : null;
  if (input.style !== undefined && input.style !== null && !CATEGORY_STYLES.includes(input.style))
    throw new CategoryError(422, 'Invalid category style');
  return {
    ...(name !== undefined ? { name } : {}),
    ...(input.description !== undefined ? { description } : {}),
    ...(icon !== undefined ? { icon } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(input.style !== undefined ? { style: input.style } : {}),
    ...(input.isActive !== undefined ? { isActive: input.isActive } : {})
  };
}
export async function listCategories(input: { isActive?: boolean; search?: string } = {}) {
  const search = input.search?.trim().replace(/[\\%_]/g, '\\$&');
  return {
    categories: await db
      .select()
      .from(confessionCategories)
      .where(
        and(
          input.isActive === undefined ? undefined : eq(confessionCategories.isActive, input.isActive),
          search ? ilike(confessionCategories.name, `%${search}%`) : undefined
        )
      )
      .orderBy(asc(confessionCategories.name), asc(confessionCategories.id))
  };
}
export async function saveCategory(id: string | undefined, input: Partial<CategoryInput>) {
  const values = normalizeCategory(input);
  try {
    const rows = id
      ? await db.update(confessionCategories).set(values).where(eq(confessionCategories.id, id)).returning()
      : await db
          .insert(confessionCategories)
          .values({ id: randomUUID(), ...values, name: values.name! })
          .returning();
    if (!rows[0]) throw new CategoryError(404, 'Category not found');
    return { category: rows[0] };
  } catch (error) {
    if (databaseErrorCode(error) === '23505') throw new CategoryError(409, 'Category name already exists');
    throw error;
  }
}
export async function deleteCategory(id: string) {
  try {
    const rows = await db.delete(confessionCategories).where(eq(confessionCategories.id, id)).returning();
    if (!rows[0]) throw new CategoryError(404, 'Category not found');
    return { success: true };
  } catch (error) {
    if (databaseErrorCode(error) === '23503') throw new CategoryError(409, 'Category is in use; deactivate it instead');
    throw error;
  }
}
