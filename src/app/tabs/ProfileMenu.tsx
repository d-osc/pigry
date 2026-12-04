import { useEffect, useRef, useState } from 'react';
import { CircleUserRound, GitFork, LogIn, LogOut, Settings } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { ghAccountList, ghAuthStatus, ghLogout, ghSwitchAccount, isTauri } from '../../lib/tauriClient';
import { readCachedProfile, updateGhProfileFromAccounts } from '../../lib/ghProfile';
import type { GhAccount } from '../../types/repository';
import type { SectionId } from '../../screens/settings/AppSettingsScreen';
import './stripMenus.css';

const initialsOf = (name: string) => name.slice(0, 2).toUpperCase() || 'U';

interface ProfileMenuProps {
  /** Opens app settings; pass a section id to land there (account actions
   * use the Accounts section). */
  onOpenSettings: (section?: SectionId) => void;
}

/** The account button at the left end of the tab strip, with its menu. */
export function ProfileMenu({ onOpenSettings }: ProfileMenuProps) {
  const { repository, notify } = useRepository();

  // App-level sign-in state (local Git client — persisted locally).
  const [signedIn, setSignedIn] = useState(() => {
    try {
      return localStorage.getItem('pigry:signed-in') === '1';
    } catch {
      return false;
    }
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const profileWrapRef = useRef<HTMLSpanElement | null>(null);
  const [ghAccounts, setGhAccounts] = useState<GhAccount[]>([]);
  // The profile cache paints the avatar before gh has answered.
  const [cachedAvatar] = useState(() => readCachedProfile()?.avatarUrl ?? '');
  const activeAccount = ghAccounts.find((account) => account.active);
  const activeGh = activeAccount?.name ?? '';
  const activeAvatar = activeAccount?.avatarUrl || cachedAvatar;

  const markSignedIn = (value: boolean) => {
    try {
      if (value) localStorage.setItem('pigry:signed-in', '1');
      else localStorage.removeItem('pigry:signed-in');
    } catch {
      // storage unavailable — session-only sign-in
    }
    setSignedIn(value);
    window.dispatchEvent(new CustomEvent('pigry:auth-changed'));
  };

  const refreshAccounts = () => {
    ghAccountList()
      .then((list) => {
        setGhAccounts(list);
        // Keep the shared profile cache fresh for every other screen.
        updateGhProfileFromAccounts(list);
        const active = list.find((account) => account.active);
        if (active) markSignedIn(true);
      })
      .catch(() => setGhAccounts([]));
  };

  const toggleProfile = () => {
    const next = !profileOpen;
    setProfileOpen(next);
    if (next) refreshAccounts();
  };

  // Sign in: gh already logged in on this machine → just mark it; otherwise
  // send the user to Settings → Personal access token (token or terminal flow).
  const signIn = async () => {
    try {
      const status = await ghAuthStatus();
      if (status.loggedIn) {
        markSignedIn(true);
        setProfileOpen(false);
        notify('Signed in as ' + (status.account || 'gh account'), 'success');
        return;
      }
    } catch {
      // gh missing — fall through to Settings
    }
    setProfileOpen(false);
    onOpenSettings('accounts');
    notify('Sign in via gh in Settings → Personal access token', 'success');
  };

  // Real gh logout for the active account (also clears the local flag).
  const signOut = async () => {
    setProfileOpen(false);
    const active = ghAccounts.find((account) => account.active);
    if (active) {
      try {
        await ghLogout(active.name);
        notify('Signed out of ' + active.name, 'success');
      } catch {
        notify('gh logout failed', 'error');
      }
    } else {
      notify('Signed out', 'success');
    }
    markSignedIn(false);
    refreshAccounts();
  };

  // A second login adds another account (gh supports multiple): send the user
  // to the token/terminal flow in Settings.
  const addAccount = () => {
    setProfileOpen(false);
    onOpenSettings('accounts');
    notify('Add an account: save a token or run gh auth login --web', 'success');
  };

  const switchAccount = async (name: string) => {
    try {
      await ghSwitchAccount(name);
      notify('Switched to ' + name, 'success');
      refreshAccounts();
    } catch {
      notify('gh switch failed', 'error');
    }
  };

  // The App Settings page can flip auth too — stay in sync.
  useEffect(() => {
    const onAuth = () => {
      try {
        setSignedIn(localStorage.getItem('pigry:signed-in') === '1');
      } catch {
        // ignore
      }
    };
    window.addEventListener('pigry:auth-changed', onAuth);
    return () => window.removeEventListener('pigry:auth-changed', onAuth);
  }, []);

  // Check the real gh auth state at launch (and whenever the window regains
  // focus) so the account button reflects the machine — the localStorage flag
  // alone can go stale, e.g. after signing in or out from another app.
  useEffect(() => {
    if (!isTauri()) return;
    const check = () => {
      refreshAccounts();
      ghAuthStatus()
        .then((status) => setSignedIn(status.loggedIn))
        .catch(() => setSignedIn(false));
    };
    const t = window.setTimeout(check, 0);
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('focus', check);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Click anywhere outside the menu closes it (capture phase wins over any
  // stacking-context quirk — overlays alone proved unreliable in the webview).
  useEffect(() => {
    if (!profileOpen) return;
    const onDocMouseDown = (event: MouseEvent) => {
      if (profileWrapRef.current?.contains(event.target as Node)) return;
      setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    return () => document.removeEventListener('mousedown', onDocMouseDown, true);
  }, [profileOpen]);

  return (
    <span ref={profileWrapRef} className="profile-wrap">
      <button
        type="button"
        className={`profile-button${profileOpen ? ' profile-button--open' : ''}`}
        aria-label="Account"
        title="Account"
        aria-haspopup="menu"
        aria-expanded={profileOpen}
        onClick={toggleProfile}
      >
        {signedIn && activeAvatar ? (
          <img className="profile-button__img" src={activeAvatar} alt="" />
        ) : (
          <CircleUserRound size={18} strokeWidth={1.25} />
        )}
      </button>

      {profileOpen && (
        <div
          className="profile-menu"
          role="menu"
          aria-label="Account"
          onClick={() => setProfileOpen(false)}
        >
          {signedIn ? (
            <>
              <div className="profile-menu__account">
                {activeAvatar ? (
                  <img className="profile-menu__avatar profile-menu__avatar--img" src={activeAvatar} alt="" />
                ) : (
                  <span className="profile-menu__avatar">
                    {initialsOf(activeGh || repository?.account.name || 'U')}
                  </span>
                )}
                <span className="profile-menu__who">
                  <strong>{activeAccount?.fullName || activeGh || repository?.account.name || 'Signed in'}</strong>
                  <span>{activeGh || (repository?.account.email ?? '')}</span>
                </span>
              </div>
              {ghAccounts.filter((account) => !account.active).length > 0 && (
                <>
                  <p className="profile-menu__label">Switch account</p>
                  {ghAccounts
                    .filter((account) => !account.active)
                    .map((account) => (
                      <button
                        key={account.name}
                        type="button"
                        role="menuitem"
                        className="profile-menu__item"
                        onClick={() => void switchAccount(account.name)}
                      >
                        {account.avatarUrl ? (
                          <img className="profile-menu__item-img" src={account.avatarUrl} alt="" />
                        ) : (
                          <GitFork size={13} strokeWidth={1.5} />
                        )}
                        {account.fullName || account.name}
                      </button>
                    ))}
                </>
              )}
              <div className="profile-menu__sep" />
              <button
                type="button"
                role="menuitem"
                className="profile-menu__item"
                onClick={() => {
                  setProfileOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={13} strokeWidth={1.5} />
                Settings
              </button>
              <button
                type="button"
                role="menuitem"
                className="profile-menu__item"
                onClick={addAccount}
              >
                <CircleUserRound size={13} strokeWidth={1.5} />
                Add account
              </button>
              <button
                type="button"
                role="menuitem"
                className="profile-menu__item"
                onClick={() => void signOut()}
              >
                <LogOut size={13} strokeWidth={1.5} />
                Sign out
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className="profile-menu__item"
                onClick={() => {
                  setProfileOpen(false);
                  onOpenSettings();
                }}
              >
                <Settings size={13} strokeWidth={1.5} />
                Settings
              </button>
              <button
                type="button"
                role="menuitem"
                className="profile-menu__item"
                onClick={() => void signIn()}
              >
                <LogIn size={13} strokeWidth={1.5} />
                Sign in with gh
              </button>
            </>
          )}
        </div>
      )}
    </span>
  );
}
