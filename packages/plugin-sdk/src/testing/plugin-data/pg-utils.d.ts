// node-postgres's own helper that turns a query value into the text it sends, which its types
// don't declare.
declare module 'pg/lib/utils.js' {
  const utils: { prepareValue(value: unknown): string | Buffer | null | undefined };
  export default utils;
}
