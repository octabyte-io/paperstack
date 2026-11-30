import { describe, expect, it } from 'vitest';

import { sharpLibvipsDownloads } from './third-party-source-libvips.ts';

// Lines in the shapes sharp-libvips' build/posix.sh uses.
const posixSh = String.raw`
CURL="curl --silent --location --retry 3 --retry-max-time 30"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \
  $CURL https://github.com/frida/proxy-libintl/archive/${'${VERSION_PROXY_LIBINTL}'}.tar.gz | tar xzC ${'${DEPS}'}/proxy-libintl --strip-components=1
$CURL https://download.gnome.org/sources/glib/$(without_patch $VERSION_GLIB)/glib-${'${VERSION_GLIB}'}.tar.xz | tar xJC ${'${DEPS}'}/glib --strip-components=1
$CURL https://gist.github.com/kleisauke/284d/raw/bdad/glib-without-gregex.patch | patch -p1
$CURL https://github.com/freetype/freetype/archive/VER-${'${VERSION_FREETYPE//./-}'}.tar.gz | tar xzC ${'${DEPS}'}/freetype --strip-components=1
$CURL https://github.com/libexpat/libexpat/releases/download/R_${'${VERSION_EXPAT//./_}'}/expat-${'${VERSION_EXPAT}'}.tar.xz | tar xJC ${'${DEPS}'}/expat --strip-components=1
$CURL https://github.com/libvips/libvips/releases/download/v${'${VERSION_VIPS}'}/vips-$(without_prerelease $VERSION_VIPS).tar.xz | tar xJC ${'${DEPS}'}/vips --strip-components=1
$CURL -O https://raw.githubusercontent.com/lovell/sharp-libvips/main/THIRD-PARTY-NOTICES.md
`;
const versions =
  'VERSION_EXPAT=2.8.5\nVERSION_FREETYPE=2.14.3\nVERSION_GLIB=2.90.0\nVERSION_PROXY_LIBINTL=0.5\nVERSION_VIPS=8.18.7-rc1\n';

describe("sharp-libvips' downloads", () => {
  it('gives every address its build script downloads a source from, with the versions put in', () => {
    expect(sharpLibvipsDownloads(posixSh, versions)).toEqual([
      'https://github.com/frida/proxy-libintl/archive/0.5.tar.gz',
      'https://download.gnome.org/sources/glib/2.90/glib-2.90.0.tar.xz',
      'https://gist.github.com/kleisauke/284d/raw/bdad/glib-without-gregex.patch',
      'https://github.com/freetype/freetype/archive/VER-2-14-3.tar.gz',
      'https://github.com/libexpat/libexpat/releases/download/R_2_8_5/expat-2.8.5.tar.xz',
      'https://github.com/libvips/libvips/releases/download/v8.18.7-rc1/vips-8.18.7.tar.xz',
    ]);
  });

  it('fails on an address whose version it does not know', () => {
    expect(() =>
      sharpLibvipsDownloads('$CURL https://example.org/heif-${VERSION_HEIF}.tar.gz\n', versions),
    ).toThrow('build/posix.sh uses VERSION_HEIF, not in versions.properties');
  });
});
