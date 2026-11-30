import { BrandMark } from '@paperstack/ui/components/brand-mark';
import { Building2, KeyRound, type LucideIcon, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';

/** A shell command inside a sentence. */
function Command({ children }: { children: ReactNode }) {
  return <code className="rounded bg-hover px-1 font-mono text-xs text-ink">{children}</code>;
}

const steps: { icon: LucideIcon; title: string; text: ReactNode }[] = [
  {
    icon: KeyRound,
    title: 'Find the setup code',
    text: (
      <>
        Run <Command>docker compose logs api</Command> on the server and look for{' '}
        <span className="font-mono text-xs">Setup code:</span>. It keeps strangers from claiming
        your server.
      </>
    ),
  },
  {
    icon: Building2,
    title: 'Name your organization',
    text: 'The name of your team, family or household.',
  },
  {
    icon: UserRound,
    title: 'Create the owner account',
    text: 'That is you. Owners can do everything, including inviting the others.',
  },
];

/**
 * The glass panel beside the setup form: what setup does, in three numbered steps, and what the setup code
 * line in the api log looks like. The page never knows the real code; the sample is a placeholder.
 */
export function SetupGuide() {
  return (
    <aside className="rounded-panel border glass p-6 lg:p-8">
      <BrandMark size="lg" />
      <h2 className="mt-8 text-xl font-semibold tracking-tight">Welcome to your new PaperStack</h2>
      <p className="mt-2 text-sm text-ink-2">This server is fresh. One person sets it up, once.</p>
      <ol className="mt-6 space-y-4 text-sm">
        {steps.map(({ icon: Icon, title, text }, index) => (
          <li key={title} className="flex gap-3">
            <span className="relative grid size-8 shrink-0 place-items-center rounded-ctl bg-accent/12 text-accent">
              <Icon className="size-4" strokeWidth={1.75} />
              <span className="absolute -top-1.5 -left-1.5 grid size-4 place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-ink">
                {index + 1}
              </span>
            </span>
            <div>
              <div className="font-medium">{title}</div>
              <p className="mt-0.5 text-ink-2">{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-8 overflow-x-auto rounded-ctl border border-line bg-surface p-3 font-mono text-xs/relaxed text-ink-2">
        <div className="text-ink-3">$ docker compose logs api | grep &quot;Setup code&quot;</div>
        <div className="whitespace-nowrap text-ink">
          {'api-1  | {"level":"info",…,"message":"Setup code: '}
          <b className="text-accent">XXXX-XXXX</b>
          {' (enter it on the setup page; …)",…}'}
        </div>
        <div className="text-ink-3">The code differs on your server.</div>
      </div>
    </aside>
  );
}
