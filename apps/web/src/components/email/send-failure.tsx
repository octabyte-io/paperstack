import { Alert } from '@paperstack/ui/components/alert';
import { CodeTag } from '@paperstack/ui/components/code-tag';
import type { SendFailure } from '@/test-email-result';

/**
 * The result box of a failed test email: the step that broke, one plain line, and the things to
 * try, each tagged with the `.env` setting (or command) to check.
 */
export function SendFailureBox({ failure }: { failure: SendFailure }) {
  return (
    <Alert title={failure.title}>
      {failure.step && (
        <p className="text-label font-medium text-ink">Stopped at: {failure.step}</p>
      )}
      <p>{failure.text}</p>
      <ul className="mt-2 space-y-1.5">
        {failure.tips.map((tip) => (
          <li key={tip.text} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span aria-hidden>•</span>
            <span className="min-w-48 flex-1">{tip.text}</span>
            {tip.settings.map((setting) => (
              <CodeTag key={setting}>{setting}</CodeTag>
            ))}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
