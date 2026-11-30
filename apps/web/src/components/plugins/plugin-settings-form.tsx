'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Button } from '@paperstack/ui/components/button';
import { FormSection } from '@paperstack/ui/components/form-section';
import { Toast } from '@paperstack/ui/components/toast';
import { toneClasses } from '@paperstack/ui/lib/tones';
import { Loader2, LoaderCircle } from 'lucide-react';
import {
  type MouseEvent,
  type ReactNode,
  type SubmitEvent,
  useCallback,
  useEffect,
  useState,
} from 'react';
import { fieldsNeedFixing } from '@/form-problem';
import {
  changesOf,
  type Draft,
  loadPluginSettings,
  plainOf,
  type PluginSetting,
  type PluginSettings,
  type SecretDraft,
  savedDraft,
  savePluginSettings,
  secretChangesOf,
  secretsOf,
} from '@/plugin-settings';
import { PluginSecretField } from './plugin-secret-field';
import { PluginSettingField } from './plugin-setting-field';

/** What the form shows: loading, the settings as read, or that they couldn't be read. */
type Loaded = { kind: 'loading' } | { kind: 'loaded'; saved: PluginSettings } | { kind: 'failed' };

/** Reads plugin `name`'s settings once shown; key the form by `name` so another plugin starts afresh. */
function useSettings(name: string) {
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  useEffect(() => {
    let current = true;
    void loadPluginSettings(name).then((settings) => {
      if (current) setLoaded(settings ? { kind: 'loaded', saved: settings } : { kind: 'failed' });
    });
    return () => {
      current = false;
    };
  }, [name]);
  return [loaded, setLoaded] as const;
}

/** The id of setting `key`'s control on plugin `name`'s form, which the list of problems links to. */
const controlId = (name: string, key: string) => `plugin-setting-${name}-${key}`;

/** `labels` as words: "API key", "Signature and API key", "A, B and C". */
function listed(labels: readonly string[]): string {
  const last = labels.at(-1) ?? '';
  return labels.length < 2 ? last : `${labels.slice(0, -1).join(', ')} and ${last}`;
}

/** A setting of the form, marked when it must be filled in before the plugin can be turned on. */
function Needed({
  settingKey,
  on,
  children,
}: {
  settingKey: string;
  on: boolean;
  children: ReactNode;
}) {
  if (!on) return children;
  return (
    <div
      data-testid={`needed-${settingKey}`}
      className={`-mx-2 rounded-ctl border px-2 py-2 ${toneClasses.warning.box}`}
    >
      {children}
    </div>
  );
}

/**
 * The problems a refused save had, at the top of the form: how many need fixing, each one's
 * setting as a link to its control, then its message.
 */
function ProblemList({
  name,
  settings,
  fieldErrors,
}: {
  name: string;
  settings: readonly PluginSetting[];
  fieldErrors: Record<string, string>;
}) {
  const keys = Object.keys(fieldErrors);
  const known = settings.filter(({ key }) => key in fieldErrors);
  const others = keys.filter((key) => !settings.some((setting) => setting.key === key));
  const focus = (event: MouseEvent<HTMLAnchorElement>, key: string) => {
    event.preventDefault();
    document.getElementById(controlId(name, key))?.focus();
  };
  return (
    <Alert title={`Not saved: ${fieldsNeedFixing(keys.length)}`}>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {known.map((setting) => (
          <li key={setting.key}>
            <a
              href={`#${controlId(name, setting.key)}`}
              onClick={(event) => {
                focus(event, setting.key);
              }}
              className="text-accent hover:underline"
            >
              {setting.label}
            </a>
            : {fieldErrors[setting.key]}
          </li>
        ))}
        {others.map((key) => (
          <li key={key}>{fieldErrors[key]}</li>
        ))}
      </ul>
    </Alert>
  );
}

/**
 * The form with a plugin's settings, on its details in Settings → Plugins, laid out like
 * Organization settings: each plain setting in the manifest's order (its control, help, required
 * mark and "Default" or "Changed" tag, with "Use default" clearing a value of the person's own),
 * then the secrets in a "Secrets" group of their own (never shown back, only how each stands, with
 * Replace and, when optional, Clear), then one bar that sticks to the bottom with Discard and Save
 * changes. Save sends only the changed settings and the secrets typed in or cleared, all or nothing; a refused save lists every problem at the top, each linking to its
 * setting, and shows each message under its setting too. The api is the judge: the browser refuses
 * nothing itself. The `needed` settings (as turning it on was refused for) that are still empty
 * are marked, with a note at the top naming them, until they are saved. `onSaved` hears each
 * save's answer, so the list can show what the plugin still needs. Key it by `name`.
 */
export function PluginSettingsForm({
  name,
  displayName,
  needed = [],
  onSaved,
}: {
  name: string;
  displayName: string;
  needed?: readonly string[];
  onSaved?: (saved: PluginSettings) => void;
}) {
  const [loaded, setLoaded] = useSettings(name);
  const [draft, setDraft] = useState<Draft>();
  const [secretDraft, setSecretDraft] = useState<SecretDraft>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Counts saves, so each one shows a fresh toast.
  const [savedCount, setSavedCount] = useState(0);
  const closeToast = useCallback(() => {
    setSavedCount(0);
  }, []);

  if (loaded.kind === 'loading')
    return (
      <p className="inline-flex items-center gap-1.5 text-sm text-ink-3">
        <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
        Loading settings…
      </p>
    );
  if (loaded.kind === 'failed')
    return <p className="text-sm text-ink-3">Couldn’t load the settings just now.</p>;

  const { settings, missingRequired } = loaded.saved;
  if (settings.length === 0) return <p className="text-sm text-ink-3">None</p>;
  const marked = new Set(needed.filter((key) => missingRequired.includes(key)));
  const markedLabels = settings.filter(({ key }) => marked.has(key)).map(({ label }) => label);

  const plain = plainOf(settings);
  const secrets = secretsOf(settings);
  const shown = draft ?? savedDraft(plain);
  const changes = { ...changesOf(plain, shown), ...secretChangesOf(secretDraft) };
  const changed = Object.keys(changes).length;

  const discard = () => {
    setDraft(undefined);
    setSecretDraft({});
    setFieldErrors({});
    setProblem(undefined);
  };

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (changed === 0) return;
    setBusy(true);
    void savePluginSettings(name, changes).then((outcome) => {
      setBusy(false);
      if (outcome.kind === 'saved') {
        setLoaded({ kind: 'loaded', saved: outcome.settings });
        onSaved?.(outcome.settings);
        discard();
        setSavedCount((count) => count + 1);
        return;
      }
      setFieldErrors(outcome.kind === 'refused' ? outcome.fieldErrors : {});
      setProblem(outcome.kind === 'failed' ? outcome.problem : undefined);
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-label={`${displayName} settings`}>
      <div className="space-y-5">
        {Object.keys(fieldErrors).length > 0 && (
          <ProblemList name={name} settings={settings} fieldErrors={fieldErrors} />
        )}
        {problem !== undefined && <Alert title="Not saved">{problem}</Alert>}
        {markedLabels.length > 0 && (
          <Alert tone="warning" title="Needs settings">
            {`Fill in ${listed(markedLabels)} to turn ${displayName} on.`}
          </Alert>
        )}
        {plain.map((setting) => (
          <Needed key={setting.key} settingKey={setting.key} on={marked.has(setting.key)}>
            <PluginSettingField
              setting={setting}
              id={controlId(name, setting.key)}
              value={shown[setting.key] ?? null}
              error={fieldErrors[setting.key]}
              disabled={busy}
              onChange={(value) => {
                setDraft({ ...shown, [setting.key]: value });
              }}
            />
          </Needed>
        ))}
        {secrets.length > 0 && (
          <FormSection legend="Secrets">
            {secrets.map((secret) => (
              <Needed key={secret.key} settingKey={secret.key} on={marked.has(secret.key)}>
                <PluginSecretField
                  secret={secret}
                  id={controlId(name, secret.key)}
                  pending={secretDraft[secret.key]}
                  error={fieldErrors[secret.key]}
                  disabled={busy}
                  onChange={(pending) => {
                    const others = Object.fromEntries(
                      Object.entries(secretDraft).filter(([key]) => key !== secret.key),
                    );
                    setSecretDraft(
                      pending === undefined ? others : { ...others, [secret.key]: pending },
                    );
                  }}
                />
              </Needed>
            ))}
          </FormSection>
        )}
      </div>
      <div className="sticky bottom-0 -mx-4 mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-4 py-3">
        <p aria-live="polite" className="mr-auto text-xs text-ink-2">
          {changed === 0
            ? ''
            : `${String(changed)} unsaved ${changed === 1 ? 'change' : 'changes'}`}
        </p>
        <Button
          type="button"
          size="sm"
          onClick={discard}
          disabled={changed === 0 || busy}
          focusableWhenDisabled
        >
          Discard
        </Button>
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={changed === 0 || busy}
          focusableWhenDisabled
        >
          {busy && <LoaderCircle className="animate-spin motion-reduce:animate-none" />}
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
      {savedCount > 0 && (
        <Toast key={savedCount} onClose={closeToast}>
          {displayName} settings saved
        </Toast>
      )}
    </form>
  );
}
