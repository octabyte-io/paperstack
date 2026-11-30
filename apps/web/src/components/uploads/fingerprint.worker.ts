import { fingerprint } from '@/file-fingerprint';

// The Web Worker that works out a picked file's fingerprint off the page, so scrolling and clicks
// stay quick while a big file is read. It gets the `File` (a handle, its bytes aren't copied) and
// answers its SHA-256, or nothing when the file couldn't be read.

addEventListener('message', (event: MessageEvent<File>) => {
  void fingerprint(event.data).then((sha256) => {
    postMessage(sha256);
  });
});
