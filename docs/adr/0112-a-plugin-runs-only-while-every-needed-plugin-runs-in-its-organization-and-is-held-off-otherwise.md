# A plugin runs only while every needed plugin runs in its organization, and is held off otherwise

A **dependent plugin** lists its **needed plugins** in its manifest's `requires`, each with a range (ADR 0069). We decided that a need is met only when the needed plugin is **running right now in the same organization**, and that an unmet need makes the dependent a **held-off plugin** ("Needs <plugin>"), worked out live from the plugins folder and the saved rows and never saved, like every other hold (ADR 0077). We chose a live hold over refusing steps or turning dependents off, because it keeps every step that already works (install, turn-off, restart) working, never loses the admin's own switch, and brings a dependent back by itself once its need is met again.

## What "met" means

A need is met when the needed plugin is installed in the dependent's organization, switched on, held off for no reason of its own (Missing, Can't be read, Doesn't fit, Update failed, Data is newer than this plugin, Needs settings, or a need of its own not met), and the version taken in fits the range, read like `paperstack` with prereleases counted. So holds pass down a chain. Another organization's plugins never count. "Needs approval" is **not** a hold: a plugin asking for new scopes keeps running on its old approval (ADR 0073), so it still meets its dependents' needs.

One module in the api's plugins area answers "does plugin P run in organization X, and if not, why?", and every place that decides it asks there: the api's plugin answers, the lifecycle steps, command runs, the worker's event handler and job workers, and the held-off token sweep at start-up. So the api, the worker and Settings → Plugins never disagree.

## Each step

- **Install** always works, whatever the needs. The plugin stays off and shows its unmet needs.
- **Turn-on** is refused while any need is unmet (`409 plugin_needs_plugins`), with one answer listing every unmet need and why. It is checked after the folder holds and before required settings and the scope approval, and a refusal writes nothing.
- **Turn-off** of a plugin that running plugins need first warns (`409 plugin_is_needed`), naming every dependent down the chain. Once the admin confirms (`holdOffDependents: true`) it goes off, since turning off always works (ADR 0077), and every dependent is held off at once: its tokens end and its waiting event marks are dropped. Its job runs wait rather than stop for good, because only a plugin's own turn-off stops them (ADR 0079).
- **Uninstall** of a plugin that any installed plugin needs, on or off, is refused (`409 plugin_has_dependents`), after the "turn it off first" refusal. There is no force flag.
- **Restart** still takes every new version in (ADR 0077). A dependent whose need is no longer met (the needed plugin's folder is gone, older, its update failed, or a new need was added) is held off "Needs <plugin>". No dependent's events, job items or commands run before every new version is taken in and the needs read again. This holds with no start-up order: a needed plugin whose folder holds a version not taken in yet (the worker may start on the new folder before the api takes it in, or its take-in failed) counts as held off for its dependents, and the start-up token sweep waits for every take-in before ending the tokens of plugins held off for a need.
- A dependent held off for a need may still be turned off (no hook runs) or uninstalled.

## No hooks and no entries for dependents

Being held off or coming back runs no hook of the dependent and writes no audit entry or event for it. Only the step the person took is written: one `plugin.disabled` entry and event, which lists the dependents it held off. The audit log shows what people and PaperStack did, not what followed from it.

## Considered Options

- **Refusing to install a plugin with unmet needs**: the admin could then only set things up in one order, and a needed plugin's folder can arrive later.
- **Turning dependents off, or uninstalling them, along with the needed plugin**: it would lose the admin's own switch and settings choice, and a dependent would not come back by itself.
- **Refusing to turn off a needed plugin**: a needed plugin that misbehaves could then never be stopped, which is what the off switch is for.
- **Counting "Needs approval" as a hold**: an approval prompt would then stop every plugin down the chain, though the needed plugin keeps running.
- **Saving the hold**: it would be one more state that can disagree with the folder and the rows, and it would need clearing at every step.
- **Hooks or entries for dependents**: an entry per dependent for one click clutters the log, and a hook on coming back would run plugin code the admin never asked for.
