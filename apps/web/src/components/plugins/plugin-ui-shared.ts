'use client';

import { Alert } from '@paperstack/ui/components/alert';
import { Avatar } from '@paperstack/ui/components/avatar';
import { Button } from '@paperstack/ui/components/button';
import { ConfirmDialog } from '@paperstack/ui/components/confirm-dialog';
import { Fact, Facts } from '@paperstack/ui/components/facts';
import { IconButton } from '@paperstack/ui/components/icon-button';
import { InlineConfirm } from '@paperstack/ui/components/inline-confirm';
import { LabelledSection } from '@paperstack/ui/components/labelled-section';
import { ListRow } from '@paperstack/ui/components/list-row';
import { Pill } from '@paperstack/ui/components/pill';
import { ProgressBar } from '@paperstack/ui/components/progress-bar';
import { StatusList, StatusRow } from '@paperstack/ui/components/status';
import { TextButton } from '@paperstack/ui/components/text-button';
import { showToast } from '@paperstack/ui/components/toast';
import type * as sdkUI from '@octabyte-io/paperstack-plugin-sdk/ui';
import { copySectionText } from '@/components/plugins/copy-text';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';

// What the page hands a plugin UI file (ADR 0096, ADR 0102). A file is built with `paperstack build`'s
// build setting, which turns its `react`, `react/jsx-runtime` and `/ui` imports into reads from one known
// shared object on the page; the page fills it with its own copies before loading any file, so it
// only ever holds one React. The names here are the dev package's (`sharedObjectName`,
// `sharedModules`).

/**
 * The page's copy of the SDK's `/ui` entry: `defineUI`, the promised Frost list, `toast()` and
 * `copyText()`. It is held to that entry's type, so a component the SDK adds or drops fails the
 * web's type check.
 */
const uiEntry: typeof sdkUI = {
  defineUI: (ui) => ui,
  Alert,
  Avatar,
  Button,
  ConfirmDialog,
  Fact,
  Facts,
  IconButton,
  InlineConfirm,
  LabelledSection,
  ListRow,
  Pill,
  ProgressBar,
  Status: StatusRow,
  StatusList,
  TextButton,
  toast: showToast,
  copyText: copySectionText,
};

/** Puts the page's React, its JSX runtime and its `/ui` entry on the shared object. */
function fillSharedObject(): void {
  Reflect.set(globalThis, '__paperstackPluginUI', {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@octabyte-io/paperstack-plugin-sdk/ui': uiEntry,
  });
}

/** Loads the plugin UI file at `address`: the module it is, or a failure. */
export type LoadPluginFile = (address: string) => Promise<unknown>;

/** Loads a plugin UI file in the browser, after filling the shared object it reads from. */
export const loadPluginFile: LoadPluginFile = (address) => {
  fillSharedObject();
  return import(/* turbopackIgnore: true */ /* webpackIgnore: true */ address) as Promise<unknown>;
};
