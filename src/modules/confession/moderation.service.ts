import { withAiHighlights } from './ai-highlight.service';
import { withReactions } from './reaction.service';
import { withClassifications } from '../confession-categories/classification.service';

export const withModerationExtras = async <T extends { id: string }>(items: T[], userId: string) =>
  withReactions(await withAiHighlights(await withClassifications(items)), userId);
