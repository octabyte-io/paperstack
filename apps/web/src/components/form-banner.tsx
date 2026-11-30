import { Alert } from '@paperstack/ui/components/alert';
import type { Banner } from '@/form-problem';

/** A form's one banner spot, under its heading: nothing when there is no banner. */
export function FormBanner({ banner }: { banner: Banner | undefined }) {
  if (!banner) return null;
  return (
    <div className="mt-5">
      <Alert tone={banner.tone} title={banner.title}>
        {banner.text}
      </Alert>
    </div>
  );
}
