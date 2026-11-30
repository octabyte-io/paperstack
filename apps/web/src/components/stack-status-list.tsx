import { StatusList, StatusRow } from '@paperstack/ui/components/status';
import {
  CircleCheck,
  Database,
  HardDrive,
  Layers,
  Monitor,
  Server,
  TriangleAlert,
} from 'lucide-react';
import { type StackStatus, stackProblem } from '@/stack-status';

/** One row per part of the stack: Web, API (with its version), Database, Storage and Queue server. */
export function StackStatusList({ stack }: { stack: StackStatus }) {
  return (
    <StatusList>
      <StatusRow data-check="Web" icon={Monitor} name="Web" status={stack.web} />
      <StatusRow
        data-check="API"
        icon={Server}
        name="API"
        status={stack.api}
        detail={stack.apiVersion && `Version ${stack.apiVersion}`}
      />
      <StatusRow data-check="Database" icon={Database} name="Database" status={stack.database} />
      <StatusRow data-check="Storage" icon={HardDrive} name="Storage" status={stack.storage} />
      <StatusRow data-check="Queue server" icon={Layers} name="Queue server" status={stack.queue} />
    </StatusList>
  );
}

const summaryTone = {
  ok: { icon: CircleCheck, box: 'border-success/30 bg-success/10', iconColor: 'text-success' },
  problem: { icon: TriangleAlert, box: 'border-danger/30 bg-danger/10', iconColor: 'text-danger' },
};

/** What the summary says: everything running, or what is wrong. */
function summaryOf(stack: StackStatus) {
  const problem = stackProblem(stack);
  if (problem === undefined) {
    return {
      tone: summaryTone.ok,
      title: 'Everything is running',
      text: 'All parts of PaperStack answered.',
    };
  }
  return { tone: summaryTone.problem, title: 'Something is wrong', text: problem };
}

/** The summary above the rows: everything running, or what is wrong. */
export function StackStatusSummary({ stack }: { stack: StackStatus }) {
  const { tone, title, text } = summaryOf(stack);
  const Icon = tone.icon;
  return (
    <div className={`flex items-start gap-3 rounded-panel border p-4 ${tone.box}`}>
      <Icon className={`size-5 shrink-0 ${tone.iconColor}`} strokeWidth={1.75} />
      <div>
        <div className="font-medium">{title}</div>
        <div className="text-sm text-ink-2">{text}</div>
      </div>
    </div>
  );
}
