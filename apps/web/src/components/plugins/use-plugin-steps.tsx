'use client';

import { type Dispatch, type ReactNode, type SetStateAction, useState } from 'react';
import type { Plugin, PluginList } from '@/plugin-list';
import {
  type NeedsAnswer,
  type PluginStep,
  listAfterStep,
  listAfterUninstall,
  turnOnFirst,
  withPlugin,
} from '@/plugin-steps';
import { type AskedStep, PluginStepDialog } from './plugin-step-dialog';

/**
 * Taking a plugin's steps, as its ⋯ menu, its next-step button and the "Ready to run?" fixes do:
 * `ask` opens the step's pop-up (`dialog`, to draw once on the page), and a step taken shows at
 * once in `list` through `setList`: the plugin as the api answered it (and, when it needs others or
 * others need it, the list as the api then lists it), or after uninstalling, the list as the api
 * now lists it. Turning on a plugin whose needed plugins aren't running asks the api first, so a
 * refusal shows before any approval pop-up. Turning on refused for empty required settings hands
 * their keys to `onNeedsSettings`; a plugin an answer names is opened with `onOpenPlugin`.
 */
export function usePluginSteps({
  list,
  setList,
  onNeedsSettings,
  onOpenPlugin,
}: {
  list: PluginList;
  setList: Dispatch<SetStateAction<PluginList>>;
  onNeedsSettings: (plugin: Plugin, keys: string[]) => void;
  onOpenPlugin: (name: string) => void;
}): { ask: (plugin: Plugin, step: PluginStep) => void; dialog: ReactNode } {
  const [asked, setAsked] = useState<AskedStep>();
  const [asking, setAsking] = useState(false);
  // A fresh pop-up for each step picked, so nothing of the last one's answer is left in it.
  const [askCount, setAskCount] = useState(0);
  const openStep = (plugin: Plugin, step: PluginStep, needs?: NeedsAnswer) => {
    setAsked({ plugin, step, needs });
    setAsking(true);
    setAskCount((count) => count + 1);
  };
  const ask = (plugin: Plugin, step: PluginStep) => {
    if (step !== 'enable' || plugin.unmetNeeds.length === 0) {
      openStep(plugin, step);
      return;
    }
    void turnOnFirst(plugin).then((outcome) => {
      if (outcome?.kind === 'done') {
        setList((shown) => withPlugin(shown, outcome.plugin));
        void listAfterStep(list, outcome.plugin).then(setList);
      } else if (outcome?.kind === 'failed' && outcome.needsSettings)
        onNeedsSettings(plugin, outcome.needsSettings);
      else openStep(plugin, step, outcome?.kind === 'failed' ? outcome.needs : undefined);
    });
  };

  const dialog = (
    <PluginStepDialog
      key={askCount}
      asked={asked}
      open={asking}
      onClose={() => {
        setAsking(false);
      }}
      onNeedsSettings={onNeedsSettings}
      listed={new Set(list.plugins.map(({ name }) => name))}
      onOpenPlugin={onOpenPlugin}
      onDone={(outcome) => {
        if (outcome.kind === 'done') {
          setList((shown) => withPlugin(shown, outcome.plugin));
          void listAfterStep(list, outcome.plugin).then(setList);
        } else if (asked) {
          void listAfterUninstall(list, asked.plugin.name).then(setList);
        }
      }}
    />
  );
  return { ask, dialog };
}
