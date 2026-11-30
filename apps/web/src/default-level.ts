import type { RuleCheck } from '@paperstack/ui/components/rule-checklist';
import { andList } from '@/and-list';
import type { components } from '@/lib/api/schema.gen';
import { folderLevels, levelWords, reaches } from '@/levels';

/**
 * What everyone gets in a folder that doesn't name them, and at the top: View to Delete, never
 * Manage access. The Owner and Admins choose it on Organization settings.
 */
export type DefaultLevel = components['schemas']['DefaultLevel'];

/** The Default level's choices, lowest first, with their on-screen words ("Can view"). */
export const defaultLevelChoices: readonly { level: DefaultLevel; words: string }[] = folderLevels
  .filter((level): level is DefaultLevel => level !== 'manage')
  .map((level) => ({ level, words: levelWords[level] }));

/** Each level, and the line it adds to the checklist; its value is also its verb ("view"). */
const allows: readonly { level: DefaultLevel; label: string }[] = [
  { level: 'view', label: 'Open and preview documents' },
  { level: 'download', label: 'Download files' },
  { level: 'upload', label: 'Upload new documents' },
  {
    level: 'edit',
    label: 'Rename and change details, upload new versions, make subfolders',
  },
  { level: 'delete', label: 'Move documents out and send them to the trash' },
];

/**
 * The "Everyone can…" checklist under the Default level choice: the five things a level may allow,
 * ticking those `level` allows and leaving the rest unticked.
 */
export function everyoneCan(level: DefaultLevel): RuleCheck[] {
  return allows.map(({ level: needed, label }) => ({ label, met: reaches(level, needed) }));
}

/**
 * The confirm shown before saving a lower Default level ("Lower the default level to Can view?"),
 * with what everyone keeps; `undefined` when `chosen` is not lower than `saved`, which saves
 * without asking.
 */
export function loweringQuestion(
  saved: DefaultLevel,
  chosen: DefaultLevel,
): { question: string; text: string } | undefined {
  if (reaches(chosen, saved)) return undefined;
  const kept = allows.filter(({ level }) => reaches(chosen, level)).map(({ level }) => level);
  return {
    question: `Lower the default level to ${levelWords[chosen]}?`,
    text: `Everyone not named on a folder will only be able to ${andList(kept)} in open folders and at the top.`,
  };
}
