import { requireSuperAdmin, staffTransaction } from '../staff/staff.service';
import { eq } from 'drizzle-orm';
import db from '@/lib/db/orm';
import { siteAppearance } from '@/lib/db/schema';
import { defaultAppearance, type Appearance } from './appearance.rules';
export async function readAppearance() {
  const [row] = await db.select().from(siteAppearance).where(eq(siteAppearance.id, 'confessions'));
  return row ?? { ...defaultAppearance, updatedAt: null, updatedBy: null };
}
export async function saveAppearance(input: Appearance, actor: string) {
  return staffTransaction(async (tx) => {
    await requireSuperAdmin(tx, actor);
    const values = { ...input, updatedAt: new Date(), updatedBy: actor };
    const [row] = await tx
      .insert(siteAppearance)
      .values({ id: 'confessions', ...values })
      .onConflictDoUpdate({ target: siteAppearance.id, set: values })
      .returning();
    return row!;
  });
}
