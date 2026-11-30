import { z } from 'zod';

/** One table in a plugin's schema, counted for the caller's organization. */
const PluginTableSize = z
  .object({
    /** The table's name in the plugin's schema, such as `tagged_documents`. */
    name: z.string(),
    /** A readable name made from it, such as "Tagged documents". */
    label: z.string(),
    /** The organization's records in it. */
    records: z.number().int(),
    /** The whole table's size on disk in MB, indexes included; `null` on PaperStack Cloud. */
    sizeMb: z.number().nullable(),
  })
  .meta({ id: 'PluginTableSize' });

/** How much data a plugin keeps for the caller's organization, counted just now. */
export const PluginDataSize = z
  .object({
    /** Whether the plugin has tables at all; without any it keeps no data. */
    hasTables: z.boolean(),
    /** The organization's records in all its tables. */
    records: z.number().int(),
    /** All its tables' size on disk in MB; `null` on PaperStack Cloud, and with no tables. */
    sizeMb: z.number().nullable(),
    /** Each of its tables, by name. */
    tables: z.array(PluginTableSize),
  })
  .meta({ id: 'PluginDataSize' });

export type PluginDataSize = z.infer<typeof PluginDataSize>;

/**
 * The data a plugin uninstalled keeping its data still keeps in the caller's organization (a
 * "Kept" row, ADR 0082), listed even when the plugin's folder is gone.
 */
export const KeptPluginData = z
  .object({
    /** The plugin's fixed name. */
    name: z.string(),
    /** Its manifest's display name, or the last one its audit entries name when its folder is gone. */
    displayName: z.string(),
    /** How much data it keeps there, counted just now. */
    data: PluginDataSize,
  })
  .meta({ id: 'KeptPluginData' });

export type KeptPluginData = z.infer<typeof KeptPluginData>;
