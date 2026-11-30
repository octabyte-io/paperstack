import { AppShell, hiddenWhileBarFilled } from '@paperstack/ui/components/app-shell';
import { BrandMark } from '@paperstack/ui/components/brand-mark';
import { NavItem } from '@paperstack/ui/components/nav-item';
import { NavSubList } from '@paperstack/ui/components/nav-sub-list';
import { OrganizationMark } from '@paperstack/ui/components/organization-mark';
import { ThemeSwitch } from '@paperstack/ui/components/theme-switch';
import { Clock, Files, Inbox, Settings, Star, Tags, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { SidebarFolders } from '@/components/folders/sidebar-folders';
import { SearchBox } from '@/components/search/search-box';
import { SearchTyping } from '@/components/search/search-typing';
import { SignedInUserMenu } from '@/components/signed-in-user-menu';
import { SoftRefresh } from '@/components/soft-refresh';
import { SidebarTags } from '@/components/tags/sidebar-tags';
import { VerifyStrip } from '@/components/verify-email/verify-strip';
import type { FolderLevel } from '@/levels';
import { mayOpenSettings, type SettingsSection, settingsSectionsFor } from '@/settings-sections';
import { can, seesEverything, type SignedIn } from '@/signed-in';

// Only the Documents, Tags, Trash, Team and Settings pages are built so far: the other places are shown
// as "Soon", not clickable.

/** A place in the sidebar that has a page. */
type Place = 'documents' | 'tags' | 'trash' | 'team' | 'settings';

/**
 * The top bar after the brand: for a signed-in person the search box (showing `searchWords`) and
 * their avatar menu, which hides while the phone search box fills the bar; on the public pages the
 * theme switch.
 */
function TopBar({ signedIn, searchWords }: { signedIn?: SignedIn; searchWords?: string }) {
  if (!signedIn) {
    return (
      <div className="ml-auto flex items-center">
        <ThemeSwitch />
      </div>
    );
  }
  return (
    <>
      {/* A new box for each address's words, so a phone's box closes once a search ran. */}
      <SearchBox key={searchWords} />
      <div className={`flex items-center sm:ml-auto ${hiddenWhileBarFilled}`}>
        <SignedInUserMenu signedIn={signedIn} />
      </div>
    </>
  );
}

function Sidebar({
  current,
  section,
  openFolderId,
  showsTags,
  showsFolders,
  managesFolders,
  deletesFolders,
  seesEverything,
  topLevel,
  showsTrash,
  showsTeam,
  showsSettings,
  settingsSections,
}: {
  current?: Place;
  section?: SettingsSection;
  /** The folder the page shows, highlighted in the folder tree. */
  openFolderId?: string;
  /** Whether the most-used tags are listed under the Tags link. */
  showsTags: boolean;
  /** Whether the organization's folder tree is shown. */
  showsFolders: boolean;
  /** Whether the folder tree offers "+" and ⋯ menus to make folders. */
  managesFolders: boolean;
  /** Whether each branch's ⋯ menu offers Delete. */
  deletesFolders: boolean;
  /** Whether the person sees everything (the Owner and Admins), so may move a folder to more people. */
  seesEverything: boolean;
  /** The person's level at the top, from `/me`, which with the role decides "+" at the top. */
  topLevel: FolderLevel;
  showsTrash: boolean;
  showsTeam: boolean;
  showsSettings: boolean;
  /** The Settings sections the person may open, listed while they are in Settings. */
  settingsSections: { section: SettingsSection; label: string; href: string }[];
}) {
  return (
    <>
      <nav className="shrink-0 space-y-0.5">
        <NavItem icon={Files} href="/" link={Link} current={current === 'documents'}>
          Documents
        </NavItem>
        <NavItem icon={Tags} href="/tags" link={Link} current={current === 'tags'}>
          Tags
        </NavItem>
        {showsTags && <SidebarTags />}
        <NavItem icon={Inbox}>Inbox</NavItem>
        <NavItem icon={Clock}>Recent</NavItem>
        <NavItem icon={Star}>Starred</NavItem>
      </nav>
      {showsFolders && (
        <SidebarFolders
          openId={openFolderId}
          canManage={managesFolders}
          canDelete={deletesFolders}
          seesEverything={seesEverything}
          topLevel={topLevel}
        />
      )}
      <nav className="mt-auto shrink-0 space-y-0.5 pt-5">
        {showsTrash && (
          <NavItem icon={Trash2} href="/trash" link={Link} current={current === 'trash'}>
            Trash
          </NavItem>
        )}
        {showsTeam && (
          <NavItem icon={Users} href="/team" link={Link} current={current === 'team'}>
            Team
          </NavItem>
        )}
        {showsSettings && (
          <NavItem
            icon={Settings}
            href="/settings/organization"
            link={Link}
            current={current === 'settings'}
          >
            Settings
          </NavItem>
        )}
        {showsSettings && current === 'settings' && (
          <NavSubList
            label="Settings sections"
            link={Link}
            sections={settingsSections.map(({ section: each, label, href }) => ({
              label,
              href,
              current: each === section,
            }))}
          />
        )}
      </nav>
    </>
  );
}

/**
 * PaperStack's app frame around one page. With `signedIn` the top bar shows the organization (its
 * logo tile and name), the search box and the person's avatar menu; without it (the public `/status` page) the
 * PaperStack mark and the theme switch, and nothing about any user. Under the top bar, a signed-in
 * person whose email isn't verified sees the verify strip. The sidebar lists the most-used tags
 * under Tags and the organization's folder tree under Starred, and shows Trash, Team and Settings only to a role that may open them. A signed-in
 * page soft-refreshes when its role no longer allows a call.
 */
export function AppFrame({
  signedIn,
  current,
  section,
  openFolderId,
  searchWords,
  children,
}: {
  signedIn?: SignedIn;
  /** The place in the sidebar this page is. */
  current?: Place;
  /** On a Settings page, the section it is. */
  section?: SettingsSection;
  /** On a folder's page, the folder it shows. */
  openFolderId?: string;
  /** On the results page, the search words the top-bar box shows. */
  searchWords?: string;
  children: ReactNode;
}) {
  const brand = (
    <Link href="/" className="flex min-w-0 items-center px-1.5 md:w-56.5 md:shrink-0">
      {signedIn ? (
        <OrganizationMark
          name={signedIn.organization.name}
          logoUrl={signedIn.organization.logoUrl}
        />
      ) : (
        <BrandMark />
      )}
    </Link>
  );
  return (
    <SearchTyping words={searchWords}>
      <AppShell
        brand={brand}
        topBar={<TopBar signedIn={signedIn} searchWords={searchWords} />}
        strip={signedIn && <VerifyStrip user={signedIn.user} />}
        sidebar={
          <Sidebar
            current={current}
            section={section}
            openFolderId={openFolderId}
            showsTags={can(signedIn, 'documents.view')}
            showsFolders={can(signedIn, 'documents.view')}
            managesFolders={can(signedIn, 'folders.manage')}
            deletesFolders={can(signedIn, 'folders.delete')}
            seesEverything={seesEverything(signedIn)}
            topLevel={signedIn?.topLevel ?? 'view'}
            showsTrash={can(signedIn, 'documents.delete')}
            showsTeam={can(signedIn, 'team.view')}
            showsSettings={mayOpenSettings(signedIn, 'organization')}
            settingsSections={settingsSectionsFor(signedIn)}
          />
        }
      >
        {signedIn && <SoftRefresh />}
        {children}
      </AppShell>
    </SearchTyping>
  );
}
