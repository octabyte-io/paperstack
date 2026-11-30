'use client';

import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Lock } from 'lucide-react';
import { useState } from 'react';
import { RolePill } from '@/components/team/membership-facts';
import { RolePicker } from '@/components/team/role-picker';
import { changeRole, type RoleChangeStep, roleChangeStep } from '@/role-change';
import type { GivableRole } from '@/roles';
import type { Membership } from '@/team-list';

/**
 * A person's role on the Team page. The Owner's is locked for everyone (a lock and the role); your
 * own, and everyone's for someone who may not change roles, is a plain label. Otherwise it is the
 * role picker: raising sends the change at once, lowering first asks in a small pop-up listing
 * what they will lose. A change that fails leaves the old role and says why under the row.
 */
export function RoleControl({
  membership,
  isYou,
  canChangeRole,
  onChanged,
}: {
  membership: Membership;
  isYou: boolean;
  /** Whether the signed-in person may change roles (`team.changeRole`). */
  canChangeRole: boolean;
  /** Called with the role the api now holds for `membership`. */
  onChanged: (membership: Membership, role: Membership['role']) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [asking, setAsking] = useState<{ to: GivableRole; step: RoleChangeStep }>();

  if (membership.role === 'owner') {
    return (
      <div
        role="cell"
        className="flex items-center gap-1.5"
        title="The Owner's role can't be changed"
      >
        <RolePill role="owner" />
        <Lock role="img" aria-label="Locked" className="size-3.5 text-ink-3" />
      </div>
    );
  }
  if (isYou || !canChangeRole) {
    return (
      <div role="cell">
        <RolePill role={membership.role} />
      </div>
    );
  }

  const send = (to: GivableRole) => {
    setBusy(true);
    setFailure(undefined);
    void changeRole(membership.id, to).then((outcome) => {
      setBusy(false);
      setAsking(undefined);
      if (outcome.kind === 'changed') onChanged(membership, outcome.role);
      else setFailure(outcome.message);
    });
  };

  const pick = (to: GivableRole) => {
    const step = roleChangeStep(membership.name, membership.role, to);
    if (step.kind === 'send') send(to);
    else if (step.kind === 'confirm') setAsking({ to, step });
  };

  return (
    <>
      {/* The row opens the membership's details on a click or Enter; picking a role must not (the
          menu and pop-up are portalled, but their events still bubble through here). */}
      <div
        role="cell"
        onClick={(event) => {
          event.stopPropagation();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
        }}
      >
        <RolePicker
          value={membership.role}
          onChange={pick}
          label={`Role of ${membership.name}`}
          disabled={busy}
        />
        {asking?.step.kind === 'confirm' && (
          <ConfirmDialog
            open
            question={asking.step.question}
            confirmLabel={asking.step.confirmLabel}
            busy={busy}
            onConfirm={() => {
              send(asking.to);
            }}
            onCancel={() => {
              setAsking(undefined);
            }}
          >
            <p>{asking.step.lead}</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
              {asking.step.loses.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-3">It takes effect on their next click.</p>
          </ConfirmDialog>
        )}
      </div>
      {failure && (
        <p role="alert" className="order-last col-span-full mt-1 text-label text-danger">
          {failure}
        </p>
      )}
    </>
  );
}
