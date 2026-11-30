'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
// Held at react-pdf 10.5 / pdfjs-dist 5.4: pdf.js 6 calls Map.prototype.getOrInsertComputed,
// which browsers about a year old (Chromium 141, say) lack.
import { Document, Page, pdfjs } from 'react-pdf';

// pdf.js parses in its own worker; its address is set here, beside the drawing, as react-pdf asks.
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

/**
 * Plain drawing only: pdf.js never evaluates strings from the file as code, and draws no XFA forms.
 * (PDF scripts only run in pdf.js's full viewer, which is never loaded.)
 */
const options = { isEvalSupported: false, enableXfa: false };

/** The widest a page is drawn, in CSS pixels; narrower windows draw it as wide as they are. */
const widest = 832;

/**
 * The PDF drawer: every page of the PDF in `data` drawn as a plain canvas, one under another, each
 * in a `[data-page]` box, as wide as the space allows. Only pictures of the pages: no text layer,
 * links or forms, and PDF scripts never run. Calls `onLoaded` with the page count once the file
 * opens, and `onFailed` if it can't be opened or a page can't be drawn. Browser only (pdf.js needs
 * a canvas); tests swap it for a stand-in.
 */
export default function PdfPages({
  data,
  onLoaded,
  onFailed,
}: {
  data: ArrayBuffer;
  onLoaded: (pages: number) => void;
  onFailed: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pages, setPages] = useState(0);
  // pdf.js takes over (detaches) the bytes it is given, so it gets its own copy.
  const file = useMemo(() => ({ data: new Uint8Array(data.slice(0)) }), [data]);

  useEffect(() => {
    const measured = box.current;
    if (!measured) return;
    const watch = new ResizeObserver(() => {
      setWidth(Math.min(measured.clientWidth, widest));
    });
    watch.observe(measured);
    return () => {
      watch.disconnect();
    };
  }, []);

  return (
    <div ref={box}>
      <Document
        file={file}
        options={options}
        loading={null}
        error={null}
        onLoadSuccess={(pdf) => {
          setPages(pdf.numPages);
          onLoaded(pdf.numPages);
        }}
        onLoadError={onFailed}
        onSourceError={onFailed}
        className="flex flex-col items-center gap-4 sm:gap-6"
      >
        {width > 0 &&
          Array.from({ length: pages }, (_, index) => (
            <div key={index} data-page={index + 1}>
              <Page
                pageNumber={index + 1}
                width={width}
                loading={null}
                error={null}
                renderTextLayer={false}
                renderAnnotationLayer={false}
                renderForms={false}
                onLoadError={onFailed}
                onRenderError={onFailed}
                className="bg-paper shadow-lg ring-1 ring-line"
              />
            </div>
          ))}
      </Document>
    </div>
  );
}
