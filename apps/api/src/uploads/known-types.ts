/**
 * How a known type is recognised from a file's first bytes (ADR 0014):
 * - `signature`: by its signature alone.
 * - `zip`: an Office or OpenDocument file. By its signature, or a plain zip with this extension.
 * - `text`: no signature; valid UTF-8 with no zero bytes, named by the extension.
 */
type Rule = 'signature' | 'zip' | 'text';

/** One type the api can recognise from a file's bytes. */
export interface KnownType {
  /** The MIME type stored on the version and sent on download. */
  mimeType: string;
  /** Its extensions, lowercase and without the dot; aliases (`jpg` and `jpeg`) are one type. */
  extensions: readonly string[];
  rule: Rule;
}

const known = (mimeType: string, extensions: string[], rule: Rule = 'signature'): KnownType => ({
  mimeType,
  extensions,
  rule,
});

/**
 * Every type the api can recognise. An extension here is also how `file-type` names what it
 * detects, so a detected type is found by its extension.
 */
const knownTypes: readonly KnownType[] = [
  known('application/pdf', ['pdf']),
  // Images
  known('image/jpeg', ['jpg', 'jpeg']),
  known('image/png', ['png']),
  known('image/gif', ['gif']),
  known('image/webp', ['webp']),
  known('image/tiff', ['tiff', 'tif']),
  known('image/heic', ['heic', 'heif']),
  known('image/bmp', ['bmp']),
  // Microsoft Office and OpenDocument
  known('application/vnd.openxmlformats-officedocument.wordprocessingml.document', ['docx'], 'zip'),
  known('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ['xlsx'], 'zip'),
  known(
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ['pptx'],
    'zip',
  ),
  known('application/msword', ['doc']),
  known('application/vnd.ms-excel', ['xls']),
  known('application/vnd.ms-powerpoint', ['ppt']),
  known('application/vnd.oasis.opendocument.text', ['odt'], 'zip'),
  known('application/vnd.oasis.opendocument.spreadsheet', ['ods'], 'zip'),
  known('application/vnd.oasis.opendocument.presentation', ['odp'], 'zip'),
  // Text
  known('text/plain', ['txt'], 'text'),
  known('text/csv', ['csv'], 'text'),
  known('text/markdown', ['md', 'markdown'], 'text'),
  known('text/html', ['html', 'htm'], 'text'),
  known('image/svg+xml', ['svg'], 'text'),
  // Email
  known('message/rfc822', ['eml'], 'text'),
  known('application/vnd.ms-outlook', ['msg']),
  // Archives
  known('application/zip', ['zip']),
  known('application/x-7z-compressed', ['7z']),
  // Programs
  known('application/x-msdownload', ['exe', 'dll']),
  known('application/x-msi', ['msi']),
  known('application/vnd.android.package-archive', ['apk']),
  known('application/x-apple-diskimage', ['dmg']),
  known('application/vnd.debian.binary-package', ['deb']),
  known('application/x-rpm', ['rpm']),
  // Audio
  known('audio/mpeg', ['mp3']),
  known('audio/wav', ['wav']),
  known('audio/ogg', ['ogg', 'oga']),
  known('audio/opus', ['opus']),
  known('audio/flac', ['flac']),
  known('audio/mp4', ['m4a']),
  known('audio/aac', ['aac']),
  // Video
  known('video/mp4', ['mp4', 'm4v']),
  known('video/quicktime', ['mov']),
  known('video/webm', ['webm']),
  known('video/x-matroska', ['mkv']),
  known('video/vnd.avi', ['avi']),
  known('video/mpeg', ['mpg', 'mpeg']),
];

/** The known type with this extension (any capitals), if any. */
export function knownTypeOf(extension: string | undefined): KnownType | undefined {
  if (extension === undefined) return undefined;
  const lower = extension.toLowerCase();
  return knownTypes.find((type) => type.extensions.includes(lower));
}

/** One allowed type as clients are told it (`GET /api/v1/uploads/limits`). */
export interface AllowedTypeListing {
  mimeType: string;
  extensions: string[];
}

/** The types an upload may be: some known types, or any file at all (`*`). */
export class AllowedTypes {
  /** Any file at all (`*`). */
  static readonly any = new AllowedTypes(undefined);

  private constructor(private readonly types: ReadonlySet<KnownType> | undefined) {}

  /** These known types only, in this order; duplicates count once. */
  static of(types: Iterable<KnownType>): AllowedTypes {
    return new AllowedTypes(new Set(types));
  }

  /** Whether any file at all is allowed, of a known type or not. */
  get anyFile(): boolean {
    return this.types === undefined;
  }

  /** Whether a file of this known type may be uploaded. */
  allows(type: KnownType): boolean {
    return this.types?.has(type) ?? true;
  }

  /** The allowed types in order, as clients are told them; `null` when any file is allowed. */
  toList(): AllowedTypeListing[] | null {
    if (this.types === undefined) return null;
    return [...this.types].map(({ mimeType, extensions }) => ({
      mimeType,
      extensions: [...extensions],
    }));
  }
}

/** The types allowed when the install sets none. */
export const defaultAllowedTypes = AllowedTypes.of(
  [
    'pdf',
    'jpg',
    'png',
    'gif',
    'webp',
    'tiff',
    'heic',
    'bmp',
    'docx',
    'xlsx',
    'pptx',
    'doc',
    'xls',
    'ppt',
    'odt',
    'ods',
    'odp',
    'txt',
    'csv',
    'md',
  ].map((extension) => {
    const type = knownTypeOf(extension);
    if (!type) throw new Error(`No known type for the default extension ${extension}`);
    return type;
  }),
);
