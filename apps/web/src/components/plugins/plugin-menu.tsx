'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@paperstack/ui/components/dropdown-menu';
import {
  Download,
  type LucideIcon,
  PanelRight,
  Power,
  PowerOff,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { MoreMenuTrigger } from '@/components/more-menu-trigger';
import type { PluginStep } from '@/plugin-steps';

/** How each step shows in the menu; each opens a pop-up that asks first. */
const stepItems: Record<PluginStep, { label: string; Icon: LucideIcon }> = {
  install: { label: 'Install…', Icon: Download },
  enable: { label: 'Turn on…', Icon: Power },
  approve: { label: 'Approve new scopes…', Icon: ShieldCheck },
  disable: { label: 'Turn off…', Icon: PowerOff },
  uninstall: { label: 'Uninstall…', Icon: Trash2 },
};

/**
 * A plugin's ⋯ menu (glass, a frame element): the `steps` its state allows, then Details when
 * `onDetails` opens them (not on the plugin's own page). Its clicks stay in the menu, so opening it
 * doesn't also open the row's details. `size` is the ⋯ button's, `row` in a table.
 */
export function PluginMenu({
  name,
  steps,
  onStep,
  onDetails,
  size = 'row',
}: {
  name: string;
  steps: readonly PluginStep[];
  onStep: (step: PluginStep) => void;
  onDetails?: () => void;
  size?: 'row' | 'header';
}) {
  return (
    <span
      onClick={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
      }}
    >
      <DropdownMenu>
        <MoreMenuTrigger name={name} size={size} />
        <DropdownMenuContent align="end" className="min-w-36">
          {steps.map((step) => {
            const { label, Icon } = stepItems[step];
            return (
              <DropdownMenuItem
                key={step}
                onClick={() => {
                  onStep(step);
                }}
              >
                <Icon aria-hidden />
                {label}
              </DropdownMenuItem>
            );
          })}
          {onDetails && (
            <DropdownMenuItem onClick={onDetails}>
              <PanelRight aria-hidden />
              Details
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
