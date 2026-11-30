'use client';

import { FilterTabs } from '@paperstack/ui/components/filter-tabs';
import { FloatingPanel } from '@paperstack/ui/components/floating-panel';
import { PageHeader } from '@paperstack/ui/components/page-header';
import { useRouter } from 'next/navigation';
import { type ReactNode, useCallback, useState } from 'react';
import { InviteDetails } from '@/components/team/invite-details';
import { InviteForm } from '@/components/team/invite-form';
import { AddInviteRow, InviteRow } from '@/components/team/invite-row';
import { MembershipDetails } from '@/components/team/membership-details';
import { MembershipRow } from '@/components/team/membership-row';
import { TeamTableHead } from '@/components/team/team-table';
import { type MadeInviteNote, madeInviteNote } from '@/invite-details';
import type { CreatedInvite } from '@/invite-form-state';
import { type Invite, type Membership, type TeamFilter, teamRows } from '@/team-list';

/** What the floating panel shows: a membership, an invite (with a note on top), or the invite form. */
type Panel =
  | { kind: 'membership'; membership: Membership }
  | { kind: 'invite'; invite: Invite; note?: MadeInviteNote }
  | { kind: 'add' };

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`;

/** What the panel's contents work with: the lists as shown, and what to do after a change. */
interface PanelContext {
  people: Membership[];
  invites: Invite[];
  onInvited: (invite: CreatedInvite) => void;
  onChanged: () => void;
  onCancelled: (id: string) => void;
  onSwitched: (membership: Membership) => void;
  yourMembershipId: string;
  canDeactivate: boolean;
  canSeeAccessTokens: boolean;
}

/** Everything the floating panel shows for one {@link Panel}. */
interface PanelView {
  /** Which row it shows: the same key the row has in the list. */
  key: string;
  /** Its short header. */
  title: string;
  /** Its accessible name. */
  label: string;
  contents: ReactNode;
}

/** The one place a panel's kind turns into its row key, header, accessible name and contents. */
function panelView(panel: Panel, context: PanelContext): PanelView {
  switch (panel.kind) {
    case 'membership': {
      // The freshest copy from the list (a role changed meanwhile); a gone one keeps its last.
      const membership =
        context.people.find(({ id }) => id === panel.membership.id) ?? panel.membership;
      return {
        key: membership.id,
        title: 'Person',
        label: `Details for ${membership.name}`,
        contents: (
          <MembershipDetails
            key={membership.id}
            membership={membership}
            isYou={membership.id === context.yourMembershipId}
            canDeactivate={context.canDeactivate}
            canSeeAccessTokens={context.canSeeAccessTokens}
            onSwitched={context.onSwitched}
            onChanged={context.onChanged}
          />
        ),
      };
    }
    case 'invite': {
      // The freshest copy from the list (a new link moves the expiry); a gone invite keeps its last.
      const invite = context.invites.find(({ id }) => id === panel.invite.id) ?? panel.invite;
      return {
        key: invite.id,
        title: 'Invite',
        label: `Invite for ${invite.email}`,
        contents: (
          <InviteDetails
            key={invite.id}
            invite={invite}
            note={panel.note}
            onChanged={context.onChanged}
            onCancelled={context.onCancelled}
          />
        ),
      };
    }
    case 'add':
      return {
        key: 'add',
        title: 'Invite',
        label: 'Invite someone by email',
        contents: <InviteForm onInvited={context.onInvited} />,
      };
  }
}

/**
 * The Team page's content: the heading with how many people and invites there are, the All /
 * People / Invites / Deactivated filter, and the list (people, then invites, then "+ Invite
 * someone by email"). Clicking a row opens it in the floating panel; after an invite is saved the
 * panel shows it. Someone who may not invite gets no invite row; someone who may change roles gets
 * a role picker on each row they may change; someone who may deactivate people gets Deactivate…
 * and Reactivate in the panel.
 */
export function TeamList({
  people: listedPeople,
  invites: listed,
  yourMembershipId,
  canInvite,
  canChangeRole,
  canDeactivate,
  canSeeAccessTokens,
}: {
  people: Membership[];
  invites: Invite[];
  /** The signed-in person's membership id, to tell their own row. */
  yourMembershipId: string;
  /** Whether the signed-in person may invite (`team.invite`). */
  canInvite: boolean;
  /** Whether the signed-in person may change roles (`team.changeRole`), for the role controls. */
  canChangeRole: boolean;
  /** Whether the signed-in person may deactivate people (`team.deactivate`), for the panel. */
  canDeactivate: boolean;
  /** Whether the signed-in person may see everyone's access tokens (`accessTokens.manageAll`). */
  canSeeAccessTokens: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<TeamFilter>('all');
  // Invites saved here, shown at once until the refreshed page lists them too.
  const [added, setAdded] = useState<Invite[]>([]);
  const [panel, setPanel] = useState<Panel>();
  const [panelOpen, setPanelOpen] = useState(false);
  const invites = [...added.filter(({ id }) => !listed.some((i) => i.id === id)), ...listed];
  // Roles changed here, shown at once while the list still has the role they were changed from.
  const [changed, setChanged] = useState<
    Record<string, { from: Membership['role']; to: Membership['role'] }>
  >({});
  // People deactivated or reactivated here, their rows as the api answered, shown while the list
  // still has the deactivatedAt they were switched from.
  const [switched, setSwitched] = useState<
    Record<string, { from: Membership['deactivatedAt']; row: Membership }>
  >({});
  const people = listedPeople.map((listed) => {
    const answer = switched[listed.id];
    const membership = answer?.from === listed.deactivatedAt ? answer.row : listed;
    const change = changed[membership.id];
    return change?.from === membership.role ? { ...membership, role: change.to } : membership;
  });

  const show = useCallback((next: Panel) => {
    setPanel(next);
    setPanelOpen(true);
  }, []);
  const openMembership = useCallback(
    (membership: Membership) => {
      show({ kind: 'membership', membership });
    },
    [show],
  );
  const openInvite = useCallback(
    (invite: Invite) => {
      show({ kind: 'invite', invite });
    },
    [show],
  );
  const onInvited = useCallback(
    ({ delivery, ...invite }: CreatedInvite) => {
      setAdded((current) => [invite, ...current]);
      show({ kind: 'invite', invite, note: madeInviteNote(invite.email, delivery) });
      router.refresh();
    },
    [router, show],
  );
  const onChanged = useCallback(() => {
    router.refresh();
  }, [router]);
  const onRoleChanged = useCallback(
    (membership: Membership, role: Membership['role']) => {
      setChanged((current) => ({
        ...current,
        [membership.id]: { from: membership.role, to: role },
      }));
      router.refresh();
    },
    [router],
  );
  const onSwitched = useCallback(
    (membership: Membership) => {
      const from = listedPeople.find(({ id }) => id === membership.id)?.deactivatedAt ?? null;
      setSwitched((current) => ({ ...current, [membership.id]: { from, row: membership } }));
      router.refresh();
    },
    [listedPeople, router],
  );
  const onCancelled = useCallback(
    (id: string) => {
      setAdded((current) => current.filter((invite) => invite.id !== id));
      setPanelOpen(false);
      router.refresh();
    },
    [router],
  );

  const rows = teamRows(people, invites, filter).filter((row) => canInvite || row.kind !== 'add');
  const view =
    panel &&
    panelView(panel, {
      people,
      invites,
      onInvited,
      onChanged,
      onCancelled,
      onSwitched,
      yourMembershipId,
      canDeactivate,
      canSeeAccessTokens,
    });
  const isOpen = (key: string) => panelOpen && view?.key === key;
  const description =
    invites.length === 0
      ? count(people.length, 'person', 'people')
      : `${count(people.length, 'person', 'people')} · ${count(invites.length, 'invite', 'invites')}`;

  return (
    <>
      <PageHeader title="Team" description={description} />
      <div className="px-4 pb-3 sm:px-5">
        <FilterTabs
          label="Show"
          tabs={[
            { value: 'all', label: 'All' },
            { value: 'people', label: 'People' },
            { value: 'invites', label: 'Invites' },
            { value: 'deactivated', label: 'Deactivated' },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>
      <div role="table" aria-label="Team" className="border-t border-line text-sm">
        <TeamTableHead />
        {rows.map((row) => {
          if (row.kind === 'membership') {
            return (
              <MembershipRow
                key={row.membership.id}
                membership={row.membership}
                open={isOpen(row.membership.id)}
                onOpen={openMembership}
                isYou={row.membership.id === yourMembershipId}
                canChangeRole={canChangeRole}
                canSeeAccessTokens={canSeeAccessTokens}
                onRoleChanged={onRoleChanged}
              />
            );
          }
          if (row.kind === 'invite') {
            return (
              <InviteRow
                key={row.invite.id}
                invite={row.invite}
                open={isOpen(row.invite.id)}
                onOpen={openInvite}
              />
            );
          }
          return (
            <AddInviteRow
              key="add"
              open={isOpen('add')}
              onOpen={() => {
                show({ kind: 'add' });
              }}
            />
          );
        })}
      </div>
      <FloatingPanel
        open={panelOpen && view !== undefined}
        onClose={() => {
          setPanelOpen(false);
        }}
        label={view?.label ?? 'Details'}
        title={view?.title ?? 'Details'}
        closeLabel="Close panel"
      >
        {view?.contents}
      </FloatingPanel>
    </>
  );
}
