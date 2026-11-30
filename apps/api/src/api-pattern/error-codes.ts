import { megabytes, versionTextLimits } from '@paperstack/limits';

/** One error code: the HTTP status it is always sent with, and what it means in one line. */
interface ErrorCodeEntry {
  readonly status: number;
  readonly meaning: string;
}

/**
 * Every `code` the api sends in a problem-details answer, written once here. It feeds the Problem
 * schema's `code` enum in the OpenAPI document and the Errors table of the API docs guide, and
 * `ProblemException` only takes a code from it, at its listed status. Removing or renaming a code
 * breaks scripts that branch on it; adding one does not. No 1.x release removes or renames one,
 * except to close a security hole (the Developer guide's "New PaperStack versions" page).
 */
export const errorCodes = {
  // Any endpoint
  bad_request: { status: 400, meaning: 'The request could not be read, such as broken JSON.' },
  request_too_large: {
    status: 413,
    meaning: 'The request body is larger than the api reads (100 KB of JSON); nothing was done.',
  },
  validation_failed: {
    status: 400,
    meaning: 'Some input is wrong; `errors` lists every bad field and what is wrong with it.',
  },
  not_signed_in: { status: 401, meaning: 'The call needs a signed-in caller.' },
  not_allowed: { status: 403, meaning: "The caller's role doesn't allow this." },
  csrf_rejected: {
    status: 403,
    meaning:
      'A change sent from another site, or a read from another site signed in by cookie, was refused (cross-site request check).',
  },
  not_found: { status: 404, meaning: 'Nothing exists at this address.' },
  rate_limited: {
    status: 429,
    meaning: 'Too many calls in a short time (flood limit); wait for `Retry-After` seconds.',
  },
  too_many_attempts: {
    status: 429,
    meaning: 'Too many tries of a guarded step (brake); wait for `Retry-After` seconds.',
  },
  internal_error: { status: 500, meaning: 'Something went wrong on the server.' },
  storage_full: { status: 507, meaning: 'The server is out of storage space; nothing was saved.' },
  being_restored: {
    status: 503,
    meaning:
      'PaperStack is being restored from a backup; try again once it is done. Health and readiness still answer.',
  },

  // Setup, sign-in and sessions
  setup_already_done: { status: 409, meaning: 'Setup was already completed on this server.' },
  setup_code_invalid: {
    status: 403,
    meaning: "The setup code doesn't match the one in the api log.",
  },
  invalid_credentials: { status: 401, meaning: 'The email or password is incorrect.' },
  membership_deactivated: { status: 403, meaning: 'The person is deactivated on this team.' },
  session_not_found: { status: 404, meaning: 'No such session.' },
  session_is_current: {
    status: 409,
    meaning: "The session is the caller's own; sign out to end it.",
  },
  wrong_current_password: { status: 400, meaning: 'The current password is incorrect.' },
  reset_link_dead: { status: 404, meaning: 'The password reset link no longer works.' },
  already_verified: { status: 409, meaning: 'The email is already verified.' },
  verify_link_dead: { status: 404, meaning: 'The email verify link no longer works.' },

  // Documents and versions
  document_not_found: {
    status: 404,
    meaning: "The document doesn't exist or the caller can't see it (`documentIds` for several).",
  },
  document_file_missing: {
    status: 500,
    meaning: "The document's file could not be found in the server's storage.",
  },
  document_has_no_preview: { status: 409, meaning: 'This type of file has no preview.' },
  version_not_found: { status: 404, meaning: "The document's version doesn't exist." },
  version_is_current: { status: 409, meaning: 'The version is already the current one.' },
  text_too_large: {
    status: 413,
    meaning: `The plugin text sent is over ${megabytes(versionTextLimits.mostHandInBytes)}; nothing was saved.`,
  },
  thumbnail_not_found: { status: 404, meaning: "The thumbnail doesn't exist." },

  // Exports
  export_not_found: {
    status: 404,
    meaning: "The export doesn't exist or wasn't started by the caller.",
  },
  export_not_ready: {
    status: 409,
    meaning: "The export is not ready, so it can't be downloaded or deleted.",
  },
  export_expired: {
    status: 410,
    meaning:
      'The export was kept its 7 days and its ZIP is deleted, so it can no longer be downloaded.',
  },
  export_range_not_satisfiable: {
    status: 416,
    meaning: "The asked byte range starts past the end of the export's ZIP.",
  },
  export_not_live: {
    status: 409,
    meaning: "The export is no longer waiting or being built, so it can't be cancelled.",
  },
  export_in_progress: {
    status: 409,
    meaning: 'The caller already has an export waiting or being built; only one at a time.',
  },
  too_many_ready_exports: {
    status: 409,
    meaning: 'The caller already keeps 5 ready exports; one must be deleted or expire first.',
  },
  nothing_to_export: {
    status: 409,
    meaning: 'Every document the export covers is View-only for the caller, so none would go in.',
  },
  file_too_large: {
    status: 413,
    meaning: 'The file is larger than one upload may be; `maxSizeBytes` says the largest.',
  },
  file_type_not_allowed: {
    status: 415,
    meaning: "This type of file can't be uploaded; `detectedType` says what the bytes showed.",
  },
  upload_cut_off: {
    status: 400,
    meaning: 'The upload stopped before the whole file arrived; nothing was saved.',
  },
  people_would_lose_access: {
    status: 409,
    meaning:
      'Moving would take people off limited documents (`losingAccess`); resend with `trimAccess`.',
  },
  more_people_would_see: {
    status: 403,
    meaning: 'Only an Owner or Admin can make this move, because more people would see it.',
  },
  use_option_calls: {
    status: 400,
    meaning:
      "A multi-select field's options are added or removed one at a time on their own address.",
  },
  use_field_call: {
    status: 400,
    meaning: "A select field's one option is chosen or cleared on the field's own address.",
  },

  // Search
  search_words_not_understood: {
    status: 400,
    meaning: 'Some search words were not understood; `problems` lists each one.',
  },

  // Folders
  folder_not_found: {
    status: 404,
    meaning: "The folder doesn't exist or the caller can't see it.",
  },
  folder_name_taken: {
    status: 409,
    meaning: 'A folder with that name already exists in that place; `folder` is that folder.',
  },
  folder_too_deep: { status: 409, meaning: 'Folders can be nested only so deep.' },
  folder_inside_itself: {
    status: 409,
    meaning: "A folder can't go inside itself or one of its own folders.",
  },
  folder_holds_hidden: {
    status: 409,
    meaning: "The folder holds things the caller can't see, so the caller can't delete it.",
  },

  // Tags
  tag_not_found: {
    status: 404,
    meaning: "The tag doesn't exist or the caller can't see it (`tagIds` for several).",
  },
  tag_name_taken: {
    status: 409,
    meaning: 'A tag with that name already exists; `tag` is that tag, to use instead.',
  },
  too_many_tags: {
    status: 409,
    meaning: 'A document would have more tags than allowed (`documentIds` from a bulk change).',
  },

  // Fields
  field_not_found: {
    status: 404,
    meaning: "The field doesn't exist or the caller can't see it (`fieldIds` for several).",
  },
  field_name_taken: {
    status: 409,
    meaning: 'A field with that name already exists; `field` is that field, to use instead.',
  },
  too_many_fields: {
    status: 409,
    meaning: 'The organization already has the most fields allowed.',
  },
  field_has_no_options: {
    status: 400,
    meaning: 'Only select and multi-select fields have options.',
  },
  field_has_multiple_people: {
    status: 409,
    meaning: 'Some documents hold more than one person in the field (`documentCount`).',
  },
  option_not_found: {
    status: 404,
    meaning: "The option doesn't exist in its field (`optionIds` for several).",
  },
  option_name_taken: {
    status: 409,
    meaning: 'An option with that name already exists; `option` is that option, to use instead.',
  },
  too_many_options: { status: 409, meaning: 'The field already has the most options allowed.' },
  user_not_found: {
    status: 404,
    meaning: "The user doesn't exist or the caller can't see them (`userIds` for several).",
  },
  user_deactivated: {
    status: 409,
    meaning: "The person is deactivated and can't be newly added; `user` names them.",
  },

  // Access
  level_too_low: { status: 403, meaning: "The caller's level in the folder doesn't allow this." },
  cannot_see_parent: {
    status: 409,
    meaning: "The person can't see the folder this one sits in, so they can't be added here.",
  },
  always_every_level: { status: 409, meaning: 'The Owner and Admins always have every level.' },
  document_not_limited: {
    status: 409,
    meaning: 'The document follows its folder, so it names nobody; limit it first.',
  },
  not_in_folder: {
    status: 422,
    meaning: "The person can't see the document's folder, so they can't be added.",
  },
  level_above_folder: {
    status: 422,
    meaning: "A document can't give a person more than their role allows.",
  },

  // Team
  invite_not_found: { status: 404, meaning: "The invite doesn't exist any more." },
  invite_link_dead: { status: 404, meaning: 'The invite link no longer works.' },
  already_invited: {
    status: 409,
    meaning: 'The email is already invited; resend the invite instead.',
  },
  already_on_team: { status: 409, meaning: 'The email is already on the team.' },
  already_on_team_deactivated: {
    status: 409,
    meaning: 'The email is on the team but deactivated; reactivate them instead.',
  },
  membership_not_found: { status: 404, meaning: 'No such membership on the team.' },
  owner_protected: { status: 403, meaning: "The Owner's membership can't be changed this way." },
  own_role: { status: 403, meaning: "The caller can't change their own role." },
  own_membership: { status: 403, meaning: "The caller can't deactivate themselves." },

  // Organization and email
  logo_not_found: { status: 404, meaning: "The logo doesn't exist." },
  logo_too_large: { status: 413, meaning: 'The logo is larger than allowed.' },
  email_not_set_up: { status: 409, meaning: "Email isn't set up on this server." },
  email_send_failed: {
    status: 502,
    meaning: "The mail server didn't take the email; `reason` may say why.",
  },
  too_many_test_emails: {
    status: 429,
    meaning: 'Too many test emails; wait for `Retry-After` seconds.',
  },

  // Access tokens
  invalid_request: {
    status: 400,
    meaning: 'The Authorization header must be `Bearer <access token>`, sent once with one value.',
  },
  invalid_token: {
    status: 401,
    meaning: "The access token isn't valid: mistyped, made up, expired or revoked.",
  },
  insufficient_scope: {
    status: 403,
    meaning: "The access token doesn't have the scope this endpoint needs; the detail names it.",
  },
  not_for_access_tokens: {
    status: 403,
    meaning: 'This endpoint is only for the web app in a browser, never for an access token.',
  },
  not_for_plugins: {
    status: 403,
    meaning:
      'This endpoint is never for a plugin token: it is only for the web app in a browser, or about the person calling.',
  },
  plugin_only: {
    status: 403,
    meaning:
      'This endpoint is only for a plugin’s own plugin token: never a browser, a person’s access token or a call from a plugin screen.',
  },
  access_token_name_taken: {
    status: 409,
    meaning: 'The caller already has a working access token with that name, ignoring case.',
  },
  access_token_limit_reached: {
    status: 409,
    meaning: 'The caller already has the most working access tokens allowed (50).',
  },
  access_token_not_found: {
    status: 404,
    meaning:
      "No such access token of the caller's (or, for Owners and Admins, of the organization's): unknown, someone else's, a malformed id or (for a rename) ended.",
  },

  // Audit log
  audit_entry_not_found: {
    status: 404,
    meaning: "The audit entry doesn't exist or the caller can't see it.",
  },

  // Plugins
  plugin_not_found: {
    status: 404,
    meaning: 'No plugin of that name was found in the plugins folder, or its folder can’t be read.',
  },
  plugin_doesnt_fit: {
    status: 409,
    meaning:
      'The plugin needs another PaperStack version, so it can’t be installed, turned on or have its settings saved.',
  },
  plugin_already_installed: {
    status: 409,
    meaning: 'The plugin is installed in the organization already.',
  },
  plugin_not_installed: {
    status: 409,
    meaning:
      'The plugin isn’t installed in the organization, so it can’t be turned on or off or uninstalled.',
  },
  plugin_already_enabled: {
    status: 409,
    meaning: 'The plugin is on in the organization already.',
  },
  plugin_already_disabled: {
    status: 409,
    meaning: 'The plugin is off in the organization already.',
  },
  plugin_enabled: {
    status: 409,
    meaning: 'The plugin is on in the organization, so it can’t be uninstalled until it is off.',
  },
  plugin_has_dependents: {
    status: 409,
    meaning:
      'Plugins installed in the organization (on or off) need the plugin, so it can’t be uninstalled until they are; `dependents` lists each of them.',
  },
  plugin_held_off: {
    status: 409,
    meaning:
      'The plugin is held off: its folder is missing or can’t be read, or the update of its data failed, so it can’t be installed, turned on, have its scopes approved, its settings saved or its commands run until its folder is fixed and PaperStack restarted.',
  },
  plugin_data_newer: {
    status: 409,
    meaning:
      'The plugin’s data is newer than its folder (an older folder was put back), so it can’t be installed from it until the newer folder is back.',
  },
  plugin_needs_settings: {
    status: 409,
    meaning:
      'A required setting of the plugin is empty (or a required secret can’t be unlocked), so it can’t be turned on, nor its commands run, until it is filled in; `settings` lists the keys of each one.',
  },
  plugin_needs_plugins: {
    status: 409,
    meaning:
      'A plugin it needs isn’t running in the organization (not in the plugins folder, the wrong version, not installed, off or held off), so it can’t be turned on, nor its commands or calls run, until every one is; `needs` lists each of them and why.',
  },
  plugin_is_needed: {
    status: 409,
    meaning:
      'Plugins running in the organization need the plugin, directly or down a chain, so turning it off would hold them off; `dependents` lists every one. Nothing changed: send it again with `holdOffDependents` to turn it off anyway.',
  },
  plugin_scopes_not_approved: {
    status: 422,
    meaning:
      'Turning the plugin on, or approving its new scopes, needs every scope it asks for that isn’t approved yet, all at once, and no scope it doesn’t ask for.',
  },
  plugin_nothing_to_approve: {
    status: 409,
    meaning: 'Every scope the plugin asks for is approved already.',
  },
  plugin_change_in_progress: {
    status: 409,
    meaning: 'Someone else is changing this plugin right now; try again.',
  },
  plugin_step_failed: {
    status: 422,
    meaning: 'The plugin’s own step (such as its install step) failed, so nothing changed.',
  },
  plugin_step_timed_out: {
    status: 422,
    meaning:
      'The plugin’s own step took longer than its time limit and was stopped, so nothing changed.',
  },
  plugin_migration_failed: {
    status: 422,
    meaning:
      'One of the plugin’s migrations failed while its data was set up, so it wasn’t installed and nothing of it was kept.',
  },
  plugin_worker_down: {
    status: 503,
    meaning: 'The worker, where plugins run, isn’t answering, so nothing changed.',
  },
  plugin_off: {
    status: 409,
    meaning:
      'The plugin is off in the organization, so its commands and calls can’t run until it is on.',
  },
  plugin_not_enabled: {
    status: 403,
    meaning:
      'A request through a plugin screen named a plugin that isn’t installed, on and running in the organization; the same for every reason, so it never tells which plugins exist.',
  },
  plugin_command_not_found: {
    status: 404,
    meaning: 'The plugin’s manifest lists no command of that key.',
  },
  plugin_command_running: {
    status: 409,
    meaning: 'The command’s last run is still waiting or running, so it isn’t started again.',
  },
  plugin_too_many_runs: {
    status: 409,
    meaning:
      'The plugin has as many runs waiting or running in the organization as it may (1,000), so no other starts.',
  },
  plugin_job_run_not_found: {
    status: 404,
    meaning: 'The plugin has no job run of that id in the organization.',
  },
  plugin_job_run_ended: {
    status: 409,
    meaning: 'The job run has ended already, so it can’t be stopped.',
  },
  plugin_job_run_live: {
    status: 409,
    meaning:
      'The job run is still waiting or running, so its failed items can’t be tried again yet.',
  },
  plugin_job_run_no_failures: {
    status: 409,
    meaning: 'The job run has no failed items to try again.',
  },
  plugin_job_not_in_version: {
    status: 409,
    meaning:
      'The plugin’s version installed now no longer lists the job run’s job, so its failed items can’t be tried again.',
  },
  plugin_job_run_retrying: {
    status: 409,
    meaning: 'A run trying the failed items of this job run again is still waiting or running.',
  },
  plugin_call_not_found: {
    status: 404,
    meaning: 'The plugin’s manifest lists no call of that key.',
  },
  plugin_list_action_not_found: {
    status: 404,
    meaning: 'The plugin’s manifest lists no list action of that key.',
  },
  plugin_unavailable: {
    status: 503,
    meaning: 'The worker, where the plugin’s call runs, isn’t answering; try again.',
  },
  plugin_ui_file_not_found: {
    status: 404,
    meaning:
      'The plugin has no UI file at this address: an old or unknown fingerprint, or no such plugin.',
  },
  plugin_call_failed: {
    status: 502,
    meaning:
      'The plugin’s call failed, or answered more than 64 KB or something other than plain JSON; `detail` carries the plugin’s own message when it gave one.',
  },
  plugin_call_timed_out: {
    status: 504,
    meaning: 'The plugin’s call took longer than its 10 seconds.',
  },
  plugin_too_many_calls: {
    status: 429,
    meaning: 'The plugin has 20 calls running at once already; try again shortly.',
  },

  // Settings → System
  no_longer_failed: {
    status: 409,
    meaning:
      'The item is no longer failed (retried already, or cleaned up), so there is nothing to retry.',
  },
  queue_server_unreachable: {
    status: 503,
    meaning:
      'The queue server (Valkey) can’t be reached, so failed thumbnails and file texts can’t be listed or retried; nothing changed.',
  },
  delivery_plugin_off: {
    status: 409,
    meaning:
      'The failed event delivery is for a plugin that is off, held off or not installed, so it can’t be retried until the plugin runs again; `plugin` names it.',
  },
} as const satisfies Record<string, ErrorCodeEntry>;

/** A `code` the api may send. */
export type ErrorCode = keyof typeof errorCodes;

/** The HTTP status a code is always sent with. */
export type ErrorStatus<C extends ErrorCode> = (typeof errorCodes)[C]['status'];

/** Every error code, in the list's order, for the `code` enum. */
export const errorCodeNames = Object.keys(errorCodes) as [ErrorCode, ...ErrorCode[]];

/** One row of the error code table the API docs show: a code with its status and meaning. */
export interface ErrorCodeRow {
  readonly code: ErrorCode;
  readonly status: number;
  readonly meaning: string;
}

/**
 * The error code table, in the list's order, for the API docs guide's Errors section and the docs
 * page's refusal card.
 */
export function errorCodeTable(): ErrorCodeRow[] {
  return Object.entries(errorCodes).map(([code, { status, meaning }]) => ({
    code: code as ErrorCode,
    status,
    meaning,
  }));
}
