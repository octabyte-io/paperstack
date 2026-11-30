/** The columns of the Team table from `md` up; phones show two lines per row instead. */
const teamColumns = 'md:grid-cols-[minmax(0,1fr)_110px_130px_150px]';

/** The grid every row of the Team table lays its cells on: membership and invite rows alike. */
export const teamRowGrid = `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 ${teamColumns}`;

/** The Team table's column headings, from `md` up (phones show no headings). */
export function TeamTableHead() {
  return (
    <div
      role="row"
      className={`hidden gap-x-4 border-b border-line px-5 py-2 text-xs font-medium text-ink-2 md:grid ${teamColumns}`}
    >
      <span role="columnheader">Name</span>
      <span role="columnheader">Role</span>
      <span role="columnheader">Joined</span>
      <span role="columnheader">Last sign-in</span>
    </div>
  );
}
