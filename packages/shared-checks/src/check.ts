// What a shared check runs against, and how one is written. A side is either the test environment
// (in the plugin SDK's tests, Node only) or a real api (in the api's tests, on its Docker stack);
// each check reaches it only through the real api-client, as a person and as a plugin.
import type { PaperStack } from '@octabyte-io/paperstack-api-client';

/** One organization a check runs in. */
export interface Organization {
  /** The real api-client, signed in as the organization's Owner. */
  readonly person: PaperStack;
  /** The real api-client with a plugin's token, its approved scopes the ones the check asked for. */
  readonly plugin: PaperStack;
  /** Adds someone to the organization with `role`, answering the real api-client signed in as them. */
  addPerson(person: {
    readonly name: string;
    readonly role: 'admin' | 'member' | 'viewer';
  }): Promise<PaperStack>;
  /**
   * Puts the thumbnail of version `versionNumber` of document `documentId` in place, as PaperStack's
   * worker would make it; the test environment has a placeholder for every version already.
   */
  makeThumbnail(documentId: string, versionNumber: number): Promise<void>;
  /**
   * Gives the organization a logo, as an Owner does in PaperStack's own settings screen (no public
   * operation sets one).
   */
  makeLogo(): Promise<void>;
  /** Throws the organization away, when the side keeps one per check. */
  close?(): Promise<void>;
}

/** The PaperStack the shared checks run against. */
export interface Side {
  readonly name: 'test environment' | 'real api';
  /**
   * An organization for one check, its plugin approved for `pluginScopes`. A real api may hand
   * every check the same organization, so a check never counts on starting from an empty one.
   */
  organization(options: { readonly pluginScopes: readonly string[] }): Promise<Organization>;
}

/** One shared check. */
export interface Check {
  /** What holds, read after the group's name: "refuse a name another tag has …". */
  readonly name: string;
  /** The scopes the organization's plugin is approved for; none unless given. */
  readonly pluginScopes?: readonly string[];
  /**
   * Why the test environment keeps this simple on purpose: the check then runs only against a
   * real api. Every such difference is marked once, here, and listed in the author docs.
   */
  readonly differsOnPurpose?: string;
  run(organization: Organization): Promise<void>;
}

/** Checks of one area, run under its name. */
export interface CheckGroup {
  readonly name: string;
  readonly checks: readonly Check[];
}

/** A name no other check uses, so checks sharing one organization never meet. */
export const unique = (name: string): string => `${name} ${crypto.randomUUID().slice(0, 8)}`;
