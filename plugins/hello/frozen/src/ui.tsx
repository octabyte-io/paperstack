// The frozen Hello's UI file: its "Hello" section in a document's details panel. It draws plain
// text, so it needs no React of its own.
import { defineUI, type SectionProps } from '@octabyte-io/paperstack-plugin-sdk/ui';

const HelloSection = ({ person }: SectionProps) => `Hello from the frozen Hello, ${person.name}!`;

export default defineUI({ sections: { hello: HelloSection } });
