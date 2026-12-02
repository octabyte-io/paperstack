'use client';

import { Button } from '@paperstack/ui/components/button';
import { Download, type LucideIcon, Power, PowerOff } from 'lucide-react';
import type { Plugin } from '@/plugin-list';
import { type NextStep, nextStep } from '@/plugin-steps';

/** How each next step shows on its button; the primary look marks the steps towards running. */
const nextStepButtons: Record<NextStep, { label: string; Icon: LucideIcon; primary: boolean }> = {
  install: { label: 'Install', Icon: Download, primary: true },
  enable: { label: 'Turn on', Icon: Power, primary: true },
  disable: { label: 'Turn off', Icon: PowerOff, primary: false },
};

/**
 * One button for `plugin`'s next step (Install, Turn on or Turn off, as {@link nextStep} picks),
 * handing it to `onStep`, which opens the same pop-ups as the ⋯ menu's items. Nothing for a plugin
 * that can't take one of them.
 */
export function PluginNextStep({
  plugin,
  onStep,
}: {
  plugin: Plugin;
  onStep: (step: NextStep) => void;
}) {
  const step = nextStep(plugin);
  if (!step) return null;
  const { label, Icon, primary } = nextStepButtons[step];
  return (
    <Button
      variant={primary ? 'primary' : 'secondary'}
      onClick={() => {
        onStep(step);
      }}
    >
      <Icon aria-hidden />
      {label}
    </Button>
  );
}
