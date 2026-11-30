/** The open status page's line for a signed-in person who can't open Settings → System. */
export function TellAnAdmin({ organization }: { organization: string }) {
  return (
    <p className="text-sm text-ink-3">
      If something here is down, tell the Owner or an Admin of {organization}.
    </p>
  );
}
