import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { RolePill } from '@/components/team/membership-facts';
import type { SignedIn } from '@/signed-in';

/** The Profile's About you section: the user's name, email and role, read-only. */
export function AboutYou({ signedIn: { user, membership } }: { signedIn: SignedIn }) {
  return (
    <LabelledSection title="About you" help="Who you are signed in as in PaperStack.">
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt className="text-ink-3">Name</dt>
        <dd className="font-medium break-words">{user.name}</dd>
        <dt className="text-ink-3">Email</dt>
        <dd className="font-medium break-all">{user.email}</dd>
        <dt className="text-ink-3">Role</dt>
        <dd>
          <RolePill role={membership.role} />
        </dd>
      </dl>
    </LabelledSection>
  );
}
