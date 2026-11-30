/**
 * A number as the viewer's locale writes it ("1,500" in English; the browser's own locale when
 * `locale` is left out), with `options` such as one decimal place for a size.
 */
export const formatNumber = (
  value: number,
  { locale, ...options }: Intl.NumberFormatOptions & { locale?: string } = {},
): string => new Intl.NumberFormat(locale, options).format(value);
