// The section a plugin's test draws, as the `/ui` entry's `toast()` and `copyText()` find it outside
// PaperStack's page: `sectionProps()` (the `/testing` entry) puts its recorder here. The two entries are built
// apart, so they meet on a global under a registered symbol, never on a shared module.

/** What a section under test records of what it showed. */
export interface SectionUnderTest {
  toast(message: string): void;
  copy(text: string): void;
}

const key = Symbol.for('paperstack.section-under-test');

/** Makes `section` the section under test: the newest one made gets every toast and copy. */
export function setSectionUnderTest(section: SectionUnderTest): void {
  Reflect.set(globalThis, key, section);
}

/** The section under test, or nothing outside a test. */
export const sectionUnderTest = (): SectionUnderTest | undefined =>
  Reflect.get(globalThis, key) as SectionUnderTest | undefined;
