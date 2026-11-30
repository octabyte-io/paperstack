'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { cn } from '@paperstack/ui/lib/cn';
import { toneClasses } from '@paperstack/ui/lib/tones';
import {
  Circle,
  Eye,
  LoaderCircle,
  type LucideIcon,
  Pencil,
  Radio,
  ShieldAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { type Scope, type ScopeReach, scopeWords } from '@/access-tokens';
import { fillInLine, type MissingSetting, type Plugin } from '@/plugin-list';
import { scopeGroups } from '@/plugin-steps';

/** How each group of scopes is titled and marked. */
const reachFacts: Record<ScopeReach, { title: string; Icon: LucideIcon; tone: string }> = {
  see: { title: 'It can see', Icon: Eye, tone: 'text-ink-2' },
  change: { title: 'It can change', Icon: Pencil, tone: 'text-accent' },
  undone: { title: 'It can do what can’t be undone', Icon: ShieldAlert, tone: 'text-danger' },
};

/** A titled part of the pop-up. */
function ApprovalPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 text-xs font-medium text-ink-3">{title}</h3>
      {children}
    </section>
  );
}

/** One group of scopes: each scope in words with its code; what can't be undone in a red box. */
function ScopeGroup({ reach, scopes }: { reach: ScopeReach; scopes: Scope[] }) {
  const { title, Icon, tone } = reachFacts[reach];
  const list = (
    <ul>
      {scopes.map((scope) => (
        <li key={scope} className="flex items-start gap-2.5 py-1 text-sm">
          <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', tone)} strokeWidth={1.75} />
          <span className="min-w-0">
            {scopeWords(scope)}
            <span className="ml-1.5 font-mono text-xs text-ink-3">{scope}</span>
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <ApprovalPart title={title}>
      {reach === 'undone' ? (
        <div className={cn('rounded-ctl border px-3 py-1.5', toneClasses.danger.box)}>
          {list}
          <p className="pb-1 text-xs text-danger">This can’t be undone.</p>
        </div>
      ) : (
        list
      )}
    </ApprovalPart>
  );
}

/** `scopes` grouped as what it can see, what it can change and what can't be undone. */
export function GroupedScopes({ scopes }: { scopes: readonly Scope[] }) {
  return scopeGroups(scopes).map((group) => (
    <ScopeGroup key={group.reach} reach={group.reach} scopes={group.scopes} />
  ));
}

/**
 * The approval pop-up (centred on desktop, a bottom sheet on phones): the scopes it asks to
 * approve (`asking`), grouped as what it can see, what it can change and what can't be undone;
 * then, for information, the events it hears and where it works. When nothing new is asked, it
 * shows the scopes approved before and says so. It asks `title`; its `action` button (such as
 * "Approve and turn on") calls `onApprove`; Cancel (or Esc, ×, a click outside) calls `onCancel`
 * unless `busy`. `problem` is why the last try was refused, under the `refused` title. `asking` may
 * be any scopes not approved yet, such as only those a newer version adds ("Needs approval").
 * `missing` are the required settings still empty, listed last, just above the button, as a
 * checklist of what to fill in before it can be turned on.
 */
export function ApprovalDialog({
  open,
  plugin,
  title,
  action,
  refused,
  asking,
  busy,
  problem,
  onApprove,
  onCancel,
  missing = [],
}: {
  open: boolean;
  plugin: Plugin | undefined;
  title: string;
  action: string;
  refused: string;
  asking: readonly Scope[];
  busy: boolean;
  problem: string | undefined;
  onApprove: () => void;
  onCancel: () => void;
  missing?: readonly MissingSetting[];
}) {
  const approvedBefore = plugin?.installed?.approvedScopes ?? [];
  const shown = asking.length > 0 ? asking : approvedBefore;
  return (
    <SheetDialog
      open={open}
      title={title}
      description={plugin && `Version ${plugin.version}`}
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <Button disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} focusableWhenDisabled onClick={onApprove}>
            {busy && <LoaderCircle className="animate-spin" />}
            {action}
          </Button>
        </>
      }
    >
      <div className="mx-4 space-y-4 rounded-panel border border-line bg-surface p-4">
        <p className="text-sm text-ink-2">
          {asking.length > 0
            ? 'It works for the whole organization, as itself, and asks you to approve:'
            : shown.length > 0
              ? 'You approved these before, so nothing new is asked:'
              : 'It asks for no scopes.'}
        </p>
        <GroupedScopes scopes={shown} />
        <ApprovalPart title="It hears when">
          {!plugin || plugin.events.length === 0 ? (
            <p className="text-sm text-ink-3">It hears no events.</p>
          ) : (
            <ul>
              {plugin.events.map((event) => (
                <li key={event} className="flex items-center gap-2.5 py-1 font-mono text-xs">
                  <Radio aria-hidden className="size-4 shrink-0 text-ink-2" strokeWidth={1.75} />
                  {event}
                </li>
              ))}
            </ul>
          )}
        </ApprovalPart>
        <ApprovalPart title="Where it works">
          <p className="text-sm text-ink-2">
            Every folder and document that isn’t limited. Limited folders and documents stay hidden
            from it.
          </p>
        </ApprovalPart>
        {missing.length > 0 && (
          <ApprovalPart title="Before turning it on">
            <ul aria-label="Before turning it on">
              {missing.map((setting) => (
                <li key={setting.key} className="flex items-center gap-2.5 py-1 text-sm">
                  <Circle aria-hidden className="size-4 shrink-0 text-warning" strokeWidth={1.75} />
                  {fillInLine(setting)}
                </li>
              ))}
            </ul>
          </ApprovalPart>
        )}
        {problem !== undefined && <Alert title={refused}>{problem}</Alert>}
      </div>
    </SheetDialog>
  );
}
