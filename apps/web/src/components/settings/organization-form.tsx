'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { TextField } from '@paperstack/ui/components/text-field';
import { Toast } from '@paperstack/ui/components/toast';
import { LoaderCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type SubmitEvent, useCallback, useState } from 'react';
import { DefaultLevelField } from '@/components/settings/default-level-field';
import { LogoField } from '@/components/settings/logo-field';
import { loweringQuestion } from '@/default-level';
import {
  hasUnsavedChanges,
  logoPickProblem,
  type OrganizationDraft,
  type OrganizationFormState,
  type OrganizationSettings,
  saveOrganization,
} from '@/organization-form-state';

const noProblems: OrganizationFormState = { fieldErrors: {} };

/** The draft that matches what is saved: nothing changed. */
const draftOf = ({ name, slug, defaultLevel }: OrganizationSettings): OrganizationDraft => ({
  name,
  slug,
  defaultLevel,
  logo: { kind: 'kept' },
});

/**
 * The organization's settings form: the logo (pick, replace or remove, held in the browser until
 * saved, with a light and dark preview), the name, the slug and the Default level for everyone, and
 * a bar at the bottom with Save changes and Discard. Save sends only what changed, the logo last; a
 * lower Default level asks first ("Lower the default level to Can view?"), a higher one doesn't. On
 * success a toast says so and the page refreshes its server data, so the frame shows the new name
 * and logo at once. The browser only gets HTML hints (`noValidate`) and an early warning about a
 * file over 5 MB: the api is the judge.
 */
export function OrganizationForm({ saved: savedAtLoad }: { saved: OrganizationSettings }) {
  const router = useRouter();
  const [saved, setSaved] = useState(savedAtLoad);
  const [draft, setDraft] = useState(() => draftOf(savedAtLoad));
  const [problems, setProblems] = useState(noProblems);
  const [busy, setBusy] = useState(false);
  const [askingToLower, setAskingToLower] = useState(false);
  // Counts saves, so each one shows a fresh toast.
  const [savedCount, setSavedCount] = useState(0);
  const closeToast = useCallback(() => {
    setSavedCount(0);
  }, []);

  const unsaved = hasUnsavedChanges(saved, draft);

  const lowering = loweringQuestion(saved.defaultLevel, draft.defaultLevel);

  const save = () => {
    setAskingToLower(false);
    setBusy(true);
    void saveOrganization(saved, draft).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'failed') {
        setProblems(outcome.state);
        // The name, slug or Default level was saved before the logo failed: the logo stays a draft.
        if (outcome.organization) {
          setSaved(outcome.organization);
          router.refresh();
        }
        return;
      }
      setSaved(outcome.organization);
      setDraft(draftOf(outcome.organization));
      setProblems(noProblems);
      setSavedCount((count) => count + 1);
      router.refresh();
    });
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!unsaved) return;
    if (lowering) setAskingToLower(true);
    else save();
  };

  const discard = () => {
    setDraft(draftOf(saved));
    setProblems(noProblems);
  };

  const pickLogo = (file: File) => {
    const tooLarge = logoPickProblem(file);
    setProblems({ ...problems, fieldErrors: { ...problems.fieldErrors, logo: tooLarge } });
    if (tooLarge !== undefined) return;
    // Read as a `data:` address for the preview: nothing to release later, unlike a blob address.
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      if (typeof reader.result !== 'string') return;
      const previewUrl = reader.result;
      setDraft((current) => ({ ...current, logo: { kind: 'picked', file, previewUrl } }));
    });
    reader.readAsDataURL(file);
  };

  const { banner, fieldErrors } = problems;
  return (
    <form noValidate onSubmit={onSubmit} className="border-t border-line">
      <div className="max-w-xl space-y-5 p-5">
        {banner && (
          <Alert tone={banner.tone} title={banner.title}>
            {banner.text}
          </Alert>
        )}
        <LogoField
          name={draft.name}
          savedLogoUrl={saved.logoUrl}
          logo={draft.logo}
          onPick={pickLogo}
          onChange={(logo) => {
            setDraft({ ...draft, logo });
          }}
          error={fieldErrors.logo}
          disabled={busy}
        />
        <TextField
          name="name"
          label="Name"
          hint="Shown in the top bar for everyone. 1 to 100 characters."
          value={draft.name}
          onChange={(event) => {
            setDraft({ ...draft, name: event.target.value });
          }}
          error={fieldErrors.name}
          disabled={busy}
          required
          maxLength={100}
          autoComplete="organization"
        />
        <TextField
          name="slug"
          label="Slug"
          hint="A short, web-friendly name for your organization. Lowercase letters, numbers and dashes. Not used anywhere yet; kept for future features."
          value={draft.slug}
          onChange={(event) => {
            setDraft({ ...draft, slug: event.target.value });
          }}
          error={fieldErrors.slug}
          disabled={busy}
          mono="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <DefaultLevelField
          value={draft.defaultLevel}
          onChange={(defaultLevel) => {
            setDraft({ ...draft, defaultLevel });
          }}
          error={fieldErrors.defaultLevel}
          disabled={busy}
        />
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface px-5 py-3">
        <p aria-live="polite" className="mr-auto text-sm text-ink-2">
          {unsaved ? 'You have unsaved changes.' : ''}
        </p>
        <Button type="button" onClick={discard} disabled={!unsaved || busy} focusableWhenDisabled>
          Discard
        </Button>
        <Button type="submit" variant="primary" disabled={!unsaved || busy} focusableWhenDisabled>
          {busy && <LoaderCircle className="animate-spin" />}
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
      <ConfirmDialog
        open={askingToLower && lowering !== undefined}
        question={lowering?.question ?? ''}
        confirmLabel="Lower it"
        onConfirm={save}
        onCancel={() => {
          setAskingToLower(false);
        }}
      >
        {lowering?.text}
      </ConfirmDialog>
      {savedCount > 0 && (
        <Toast key={savedCount} onClose={closeToast}>
          Organization settings saved
        </Toast>
      )}
    </form>
  );
}
