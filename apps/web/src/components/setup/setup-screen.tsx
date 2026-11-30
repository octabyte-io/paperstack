import { Card } from '@paperstack/ui/components/card';
import { SetupForm } from '@/components/setup/setup-form';
import { SetupGuide } from '@/components/setup/setup-guide';

/** The guide beside the setup form; one column on phones, guide first. */
export function SetupScreen() {
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
      <SetupGuide />
      <Card className="flex flex-col justify-center p-6 shadow-xl sm:p-8">
        <SetupForm />
      </Card>
    </div>
  );
}
