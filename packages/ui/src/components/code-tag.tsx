const tag = 'rounded bg-hover px-1.5 py-0.5 font-mono text-xs whitespace-nowrap';

/**
 * A small tag naming something typed in a file or terminal, such as a setting (`SMTP_HOST`); with
 * `href`, a link to where it is managed.
 */
export function CodeTag({ children, href }: { children: string; href?: string | undefined }) {
  if (href !== undefined) {
    return (
      <a href={href} className={`${tag} text-accent hover:underline`}>
        {children}
      </a>
    );
  }
  return <code className={`${tag} text-ink-2`}>{children}</code>;
}
