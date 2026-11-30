'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { SheetDialog } from '@paperstack/ui/components/sheet-dialog';
import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { missingSettings, type Plugin, scopesToApprove } from '@/plugin-list';
import {
  type NeedsAnswer,
  type PluginStep,
  type StepChoices,
  type StepOutcome,
  takeStep,
} from '@/plugin-steps';
import { ApprovalDialog, GroupedScopes } from './approval-dialog';
import { PluginNeedsDialog } from './plugin-needs-dialog';
import { UninstallDialog } from './uninstall-dialog';

/**
 * A step picked for a plugin, waiting for its pop-up's answer; `needs` when the api already
 * answered it naming plugins it needs (a turn-on refused before its approval pop-up).
 */
export interface AskedStep {
  plugin: Plugin;
  step: PluginStep;
  needs?: NeedsAnswer | undefined;
}

/** How the approval pop-up asks, for turning on and for approving a newer version's scopes. */
const approvalFacts = {
  enable: {
    question: (name: string) => `Turn on ${name}?`,
    action: 'Approve and turn on',
    refused: 'Not turned on',
  },
  approve: {
    question: (name: string) => `Approve ${name}’s new scopes?`,
    action: 'Approve',
    refused: 'Not approved',
  },
};

/** How the plain pop-up of each other step asks, and what it says if refused. */
const confirmFacts: Record<
  Exclude<PluginStep, 'enable' | 'approve' | 'uninstall'>,
  { question: (name: string) => string; action: string; refused: string }
> = {
  install: { question: (name) => `Install ${name}?`, action: 'Install', refused: 'Not installed' },
  disable: {
    question: (name) => `Turn off ${name}?`,
    action: 'Turn off',
    refused: 'Not turned off',
  },
};

/** The title of the pop-up showing each of the api's answers naming plugins that need others. */
const needsTitles: Record<NeedsAnswer['code'], (name: string) => string> = {
  plugin_needs_plugins: () => 'Not turned on',
  plugin_is_needed: (name) => `Turn off ${name}?`,
  plugin_has_dependents: () => 'Not uninstalled',
};

/** What a plain pop-up says under its question. */
function ConfirmText({ asked: { plugin, step } }: { asked: AskedStep }) {
  if (step === 'install') {
    return plugin.scopes.length === 0 ? (
      <p className="text-sm text-ink-2">It asks for no scopes.</p>
    ) : (
      <>
        <p className="text-sm text-ink-2">
          When it is turned on, it will ask you to approve these scopes:
        </p>
        <GroupedScopes scopes={plugin.scopes} />
      </>
    );
  }
  return (
    <p className="text-sm text-ink-2">
      It stops at once, and its clean-up step runs. You can turn it on again later.
    </p>
  );
}

/** The plain pop-up's frame: centred on desktop, a bottom sheet on phones, solid content. */
function StepFrame({
  open,
  title,
  busy,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  busy: boolean;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <SheetDialog open={open} title={title} busy={busy} onClose={onClose} footer={footer}>
      <div className="mx-4 space-y-3 rounded-panel border border-line bg-surface p-4">
        {children}
      </div>
    </SheetDialog>
  );
}

/**
 * The pop-up for the step `asked` (open while `open`; it keeps its plugin while it slides away):
 * the approval pop-up for turning on and for approving a newer version's new scopes (listing only
 * those), the uninstall pop-up asking what becomes of its data, a plain confirm for the others.
 * It takes the step through the api and hands what came of it to `onDone`; a refused step stays open with the api's reason,
 * changing nothing. Turning off that leaves a clean-up warning shows it before closing. `onClose`
 * closes it, saving nothing when nothing was taken. Turning on refused because required settings
 * are empty closes it and hands their keys to `onNeedsSettings`, so their form can open instead.
 * A step the api answers naming plugins that need others (turning on refused while plugins it
 * needs aren't running, turning off while running plugins need it, uninstalling while installed
 * plugins need it) shows that answer in the api's words instead, each plugin of the list
 * (`listed`) it names a link that closes it and opens that plugin's details (`onOpenPlugin`);
 * turning off then asks again, and "Turn off and hold them off" turns it off holding them off.
 */
export function PluginStepDialog({
  asked,
  open,
  onClose,
  onDone,
  onNeedsSettings,
  listed,
  onOpenPlugin,
}: {
  asked: AskedStep | undefined;
  open: boolean;
  onClose: () => void;
  onDone: (outcome: Exclude<StepOutcome, { kind: 'failed' }>) => void;
  onNeedsSettings: (plugin: Plugin, keys: string[]) => void;
  /** The names of the plugins in the list, which an answer's links may open. */
  listed: ReadonlySet<string>;
  onOpenPlugin: (name: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [warning, setWarning] = useState<string>();
  const [needs, setNeeds] = useState(asked?.needs);
  const close = () => {
    if (!busy) onClose();
  };

  const take = (choices: StepChoices = {}) => {
    if (!asked) return;
    const approvedScopes = asked.step in approvalFacts ? scopesToApprove(asked.plugin) : [];
    setBusy(true);
    setProblem(undefined);
    void takeStep(asked.step, asked.plugin, { ...choices, approvedScopes }).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'failed' && outcome.needsSettings) {
        onClose();
        onNeedsSettings(asked.plugin, outcome.needsSettings);
        return;
      }
      if (outcome.kind === 'failed' && outcome.needs && !choices.holdOffDependents) {
        setNeeds(outcome.needs);
        return;
      }
      if (outcome.kind === 'failed') {
        setProblem(outcome.problem);
        return;
      }
      onDone(outcome);
      if (outcome.kind === 'done' && outcome.warning !== null) setWarning(outcome.warning);
      else onClose();
    });
  };

  const name = asked?.plugin.displayName ?? 'plugin';
  if (asked && needs && warning === undefined) {
    const warned = needs.code === 'plugin_is_needed';
    return (
      <PluginNeedsDialog
        open={open}
        title={needsTitles[needs.code](name)}
        answer={needs}
        subject={name}
        listed={listed}
        busy={busy}
        onClose={close}
        onOpenPlugin={(opened) => {
          if (busy) return;
          onClose();
          onOpenPlugin(opened);
        }}
        footer={
          warned ? (
            <>
              <Button disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                focusableWhenDisabled
                onClick={() => {
                  take({ holdOffDependents: true });
                }}
              >
                {busy && <LoaderCircle className="animate-spin" />}
                Turn off and hold them off
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          )
        }
      >
        {problem !== undefined && <Alert title={confirmFacts.disable.refused}>{problem}</Alert>}
      </PluginNeedsDialog>
    );
  }

  if (asked?.step === 'enable' || asked?.step === 'approve') {
    const { question, action, refused } = approvalFacts[asked.step];
    return (
      <ApprovalDialog
        open={open}
        plugin={asked.plugin}
        title={question(asked.plugin.displayName)}
        action={action}
        refused={refused}
        asking={scopesToApprove(asked.plugin)}
        busy={busy}
        problem={problem}
        missing={asked.step === 'enable' ? missingSettings(asked.plugin) : []}
        onApprove={() => {
          take();
        }}
        onCancel={close}
      />
    );
  }

  if (asked?.step === 'uninstall') {
    return (
      <UninstallDialog
        plugin={asked.plugin}
        open={open}
        busy={busy}
        problem={problem}
        onUninstall={(data) => {
          take({ data });
        }}
        onCancel={close}
      />
    );
  }

  if (warning !== undefined) {
    return (
      <StepFrame
        open={open}
        title={`${name} is off`}
        busy={false}
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <Alert tone="warning" title="Clean-up step failed">
          {warning}
        </Alert>
      </StepFrame>
    );
  }

  const facts = confirmFacts[asked?.step ?? 'install'];
  return (
    <StepFrame
      open={open}
      title={facts.question(name)}
      busy={busy}
      onClose={close}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            focusableWhenDisabled
            onClick={() => {
              take();
            }}
          >
            {busy && <LoaderCircle className="animate-spin" />}
            {facts.action}
          </Button>
        </>
      }
    >
      {asked && <ConfirmText asked={asked} />}
      {problem !== undefined && <Alert title={facts.refused}>{problem}</Alert>}
    </StepFrame>
  );
}
