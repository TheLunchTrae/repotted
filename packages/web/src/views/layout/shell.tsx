import type { ComponentChildren, JSX, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { PendingButton } from './pending-button.js';

import type { Account, User } from '../../app/account/account.js';
import { repottedAppInstallUrl } from '../../app/account/github-app.js';
import type { Router } from '../../app/navigation/router.js';
import { definitionTypes } from '../../app/profiles/definition-types.js';
import { DocsLink } from './docs-link.js';
import { Link } from './link.js';
import { usePhone } from './phone.js';
import { stickyHeaderClass } from './sticky-header.js';

const pages = [{ path: '/', title: 'Repositories' }, { path: '/profiles', title: 'Profiles' }, ...definitionTypes];
const settingsPage = { path: '/settings', title: 'Settings' };

export function useModal(): RefObject<HTMLDialogElement | null> {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return dialog;
}

export function useDismissibleMenu(): RefObject<HTMLDetailsElement | null> {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event): void => {
      const element = menu.current;
      if (element?.open !== true) {
        return;
      }
      // Escape is the menu's only while the keyboard is in it; elsewhere it belongs to the field in use.
      const inside = event.composedPath().includes(element);
      if (event instanceof KeyboardEvent ? event.key === 'Escape' && inside : !inside) {
        element.open = false;
        if (event instanceof KeyboardEvent) {
          element.querySelector('summary')?.focus();
        }
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', close);
    };
  }, []);
  return menu;
}

/**
 * A change of layout, such as crossing the phone width, adds or removes some
 * of a menu's items, which can take the focused one with them, so an open menu
 * closes and gives the focus back to its button.
 */
export function useMenuClosedWhenLayoutChanges(menu: RefObject<HTMLDetailsElement | null>, layout: boolean): void {
  const previousLayout = useRef(layout);
  useEffect(() => {
    const element = menu.current;
    if (previousLayout.current === layout || element === null) {
      return;
    }
    previousLayout.current = layout;
    if (element.open) {
      // The focused item may already be unmounted by this render.
      const focusLost = document.activeElement === document.body || element.contains(document.activeElement);
      element.open = false;
      if (focusLost) {
        element.querySelector('summary')?.focus();
      }
    }
  }, [layout, menu]);
}

type CancelButtonProps = Pick<JSX.IntrinsicElements['button'], 'autofocus' | 'children' | 'class' | 'disabled'> & {
  readonly dialog: RefObject<HTMLDialogElement | null>;
};

export function CancelButton({ dialog, children = 'Cancel', ...props }: CancelButtonProps): JSX.Element {
  return (
    <button
      class="button button-quiet"
      type="button"
      onClick={() => {
        dialog.current?.close('cancel');
      }}
      {...props}
    >
      {children}
    </button>
  );
}

interface AccountMenuProps extends Omit<ShellProps, 'children' | 'status'> {
  readonly holdsPageLinks: boolean;
}

function AccountMenu({ account, user, router, onSignOut, holdsPageLinks }: AccountMenuProps): JSX.Element {
  const menu = useDismissibleMenu();
  // A phone's button shows only the avatar, so its menu names who's signed in even without a display name.
  const signedIn = user.name ?? (holdsPageLinks ? user.login : null);
  useMenuClosedWhenLayoutChanges(menu, holdsPageLinks);
  return (
    <details class="menu account-menu" ref={menu}>
      <summary aria-label={holdsPageLinks ? `Menu: ${user.login}` : `Account: ${user.login}`}>
        <img
          class="avatar"
          src={`https://avatars.githubusercontent.com/${encodeURIComponent(user.login)}?size=64`}
          alt=""
          width="28"
          height="28"
        />
        {holdsPageLinks ? (
          <svg class="menu-icon" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16" />
          </svg>
        ) : (
          <span>{user.login}</span>
        )}
      </summary>
      <div
        class="menu-panel menu-panel-end"
        onClick={(event) => {
          // Following a link in the menu closes it; sign-out keeps it open for what it reports.
          if (event.target instanceof HTMLAnchorElement && menu.current !== null) {
            menu.current.open = false;
          }
        }}
      >
        {holdsPageLinks && (
          <nav class="menu-pages" aria-label="Pages">
            {[...pages, settingsPage].map(({ path, title }) => (
              <Link key={path} class="menu-item" router={router} to={path} marksCurrentPage opensPage>
                {title}
              </Link>
            ))}
          </nav>
        )}
        <p class="menu-heading">
          {signedIn !== null && <strong>{signedIn}</strong>}
          <span class="muted">Signed in with the Repotted App</span>
        </p>
        {!holdsPageLinks && (
          <Link class="menu-item" router={router} to={settingsPage.path} marksCurrentPage opensPage>
            {settingsPage.title}
          </Link>
        )}
        {holdsPageLinks && (
          <DocsLink class="menu-item" href="https://docs.repotted.dev">
            Docs
          </DocsLink>
        )}
        <a class="menu-item" href={repottedAppInstallUrl} target="_blank" rel="noreferrer">
          Add repositories
        </a>
        <PendingButton pending={account.signingOut.value} class="menu-item" type="button" onClick={onSignOut}>
          Sign out
        </PendingButton>
        {account.signOutError.value !== undefined && (
          <p class="menu-note" role="alert">
            {account.signOutError.value}
          </p>
        )}
      </div>
    </details>
  );
}

interface ShellProps {
  /** What the header shows between the pages and the account: the queued applies and the sync button. */
  readonly status: ComponentChildren;
  readonly account: Account;
  readonly user: User;
  readonly router: Router;
  readonly onSignOut: () => void;
  readonly children: ComponentChildren;
}

export function Shell({ status, account, user, router, onSignOut, children }: ShellProps): JSX.Element {
  const onPhone = usePhone('(max-width: 1200px)');
  return (
    <div class="shell">
      <header class={`shell-bar ${stickyHeaderClass}`}>
        <Link class="wordmark" router={router} to="/" opensPage>
          Repotted
        </Link>
        {!onPhone && (
          <nav aria-label="Pages">
            {pages.map(({ path, title }) => (
              <Link key={path} class="nav-link" router={router} to={path} marksCurrentPage opensPage>
                {title}
              </Link>
            ))}
          </nav>
        )}
        <div class="shell-bar-end">
          {!onPhone && (
            <DocsLink class="nav-link" href="https://docs.repotted.dev">
              Docs
            </DocsLink>
          )}
          {status}
          <AccountMenu account={account} user={user} router={router} onSignOut={onSignOut} holdsPageLinks={onPhone} />
        </div>
      </header>
      <main class="shell-main">{children}</main>
    </div>
  );
}
