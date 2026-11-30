// The promised Frost list's real code, taken from PaperStack's own UI package. The SDK's build turns
// this file into the code of its `/ui` components (`dist/ui/components.js`), so a plugin's types and
// tests work offline. Each one is held to the type the SDK promises (`src/ui/components.ts`), so
// the UI package can't change a promised component without this failing to type-check.
import { Alert as UIAlert } from '@paperstack/ui/components/alert';
import { Avatar as UIAvatar } from '@paperstack/ui/components/avatar';
import { Button as UIButton } from '@paperstack/ui/components/button';
import { ConfirmDialog as UIConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Fact as UIFact, Facts as UIFacts } from '@paperstack/ui/components/facts';
import { IconButton as UIIconButton } from '@paperstack/ui/components/icon-button';
import { InlineConfirm as UIInlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { LabelledSection as UILabelledSection } from '@paperstack/ui/components/labelled-section';
import { ListRow as UIListRow } from '@paperstack/ui/components/list-row';
import { Pill as UIPill } from '@paperstack/ui/components/pill';
import { ProgressBar as UIProgressBar } from '@paperstack/ui/components/progress-bar';
import { StatusList as UIStatusList, StatusRow } from '@paperstack/ui/components/status';
import { TextButton as UITextButton } from '@paperstack/ui/components/text-button';

import type * as promised from '../src/ui/components.js';
import { sectionUnderTest } from '../src/ui/section-under-test.js';

export const Alert: typeof promised.Alert = UIAlert;
export const Avatar: typeof promised.Avatar = UIAvatar;
export const Button: typeof promised.Button = UIButton;
export const ConfirmDialog: typeof promised.ConfirmDialog = UIConfirmDialog;
export const Fact: typeof promised.Fact = UIFact;
export const Facts: typeof promised.Facts = UIFacts;
export const IconButton: typeof promised.IconButton = UIIconButton;
export const InlineConfirm: typeof promised.InlineConfirm = UIInlineConfirm;
export const LabelledSection: typeof promised.LabelledSection = UILabelledSection;
export const ListRow: typeof promised.ListRow = UIListRow;
export const Pill: typeof promised.Pill = UIPill;
export const ProgressBar: typeof promised.ProgressBar = UIProgressBar;
export const Status: typeof promised.Status = StatusRow;
export const StatusList: typeof promised.StatusList = UIStatusList;
export const TextButton: typeof promised.TextButton = UITextButton;
// Outside PaperStack's page a toast is only recorded into the section under test, if any: in the
// page the web app's own `toast()` draws it.
export const toast: typeof promised.toast = (message) => {
  sectionUnderTest()?.toast(message);
};
// The same for a copy, with the "Copied" toast the page would show: in the page the web app's own
// `copyText()` writes the clipboard.
export const copyText: typeof promised.copyText = (text) => {
  sectionUnderTest()?.copy(text);
  sectionUnderTest()?.toast('Copied');
  return Promise.resolve();
};
