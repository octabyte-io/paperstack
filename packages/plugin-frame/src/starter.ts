// The frame starter code (ADR 0105): the first script of a sandboxed plugin's frame page, built
// into one file the api writes inside that page. The frame can load nothing, so it brings what a
// plugin UI file needs: its own React and the SDK's `/ui` entry (`defineUI` and the promised Frost
// components), put on the shared object the UI file reads them from, as our page does for a native
// section. Three of them differ in the frame: `toast()` asks our page to draw the toast,
// `copyText()` asks our page to write the clipboard (the frame has no clipboard rights), and
// `ConfirmDialog` is a box inside the frame. It catches every error the page doesn't, the UI file's
// own included, as a crash to report to our page. Once the page has run (the UI file after it), it
// starts the frame's half of the message bridge (ADR 0106).
import * as ui from '@octabyte-io/paperstack-plugin-sdk/ui';
import { sharedObjectName } from '@octabyte-io/paperstack-plugin-dev/ui-build';
import { bridgeVersion } from '@paperstack/limits';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { createRoot } from 'react-dom/client';
import { errorText, type Frame, startBridge } from './bridge.js';
import { ConfirmBox } from './confirm-box.js';

// It speaks our page's own bridge version: our page refuses a frame of another one.
const frame: Frame = {
  bridgeVersion,
  createRoot,
  ui: undefined,
  toast: () => undefined,
  copy: () => undefined,
  crash: (message) => {
    frame.crashed ??= message;
  },
  crashed: undefined,
};

window.addEventListener('error', (event) => {
  frame.crash(
    event.error === undefined || event.error === null ? event.message : errorText(event.error),
  );
});

// A plugin UI file is an ES module the page can't import, so the starter learns what it draws from
// the one call every UI file makes: its `defineUI`, which still returns what it is given.
const uiEntry: typeof ui = {
  ...ui,
  ConfirmDialog: ConfirmBox,
  toast: (message, options) => {
    frame.toast(message, options?.tone ?? 'success');
  },
  copyText: (text) => {
    frame.copy(text);
    return Promise.resolve();
  },
  defineUI: <U>(defined: U): U => {
    frame.ui = defined;
    return defined;
  },
};

Reflect.set(globalThis, '__paperstackFrame', frame);
Reflect.set(globalThis, sharedObjectName, {
  react: React,
  'react/jsx-runtime': jsxRuntime,
  '@octabyte-io/paperstack-plugin-sdk/ui': uiEntry,
});

// The UI file is a module script, which runs just before the page says it is loaded.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    startBridge(frame);
  });
} else {
  setTimeout(() => {
    startBridge(frame);
  }, 0);
}
