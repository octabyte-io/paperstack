# A command-line entry names the person given with --as and is marked as from the command line

`paperstack plugin install/enable/disable/remove` needs `--as <email>`, a flag only: no setting kept on the server and no falling back to the Owner, so the log never quietly carries the wrong name. The email (ignoring case) must be a user whose membership is active and whose role may manage plugins, the same check Settings → Plugins makes; a missing `--as`, an unknown email, a deactivated membership or a Member or Viewer each get one short line and change nothing. `plugin list` only reads, writes no entry and needs no `--as`. No password is asked: a shell in the api's container is the proof of trust (ADR 0087), so the name is only as trustworthy as that shell. None of the other apps we read (Mattermost, Nextcloud, Gitea) names a person for a server command, but our plugin rows must name a real person (ADR 0085), and the Owner should see who did what.

The doer is that person, exactly as if they had clicked; there is no command-line doer kind, as there is no token doer kind (ADR 0046). Every entry made from the server's command line also carries a mark saying so, shown as "Sara Khan · via the command line" in the log and "From where: the server's command line" in the details panel. Without it, an entry with no IP and no browser reads as "Done by PaperStack itself", which is untrue. `paperstack-admin reset-password` stays by System, with no `--as`, and carries the mark too. Events do not change, there is no filter by the mark, and the server's login name (nearly always `root` in the container) is not kept.

## Considered Options

- **A server setting naming who acts, or acting as the Owner when nobody is named**: less to type, but anyone with the shell would get that name without saying it.
- **The entry exactly as a click**: no new field, but the details panel would claim PaperStack did it itself.
- **A made-up user agent such as `paperstack-cli`**: no new field, but it misuses the browser column and reads as an unknown browser.

## Consequences

- Audit entries gain the mark, and so does each item of the public audit list.
