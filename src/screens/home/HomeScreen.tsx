import { ArrowLeft } from 'lucide-react';
import { PigryMark } from '../../app/PigryMark';
import { AppIcon } from '../../app/tabs/AppIcon';
import { applications, type AppDefinition, type AppId } from '../../app/tabs/applications';
import { EXTENSIONS_GROUP_LABEL } from '../../app/navigation';
import { useDisabledMenus } from '../../hooks/useExtensions';
import { RepositorySelect } from './RepositorySelect';
import { StartChatComposer, type StartChatRequest } from './StartChatComposer';
import './HomeScreen.css';

interface HomeScreenProps {
  /** Present only while an application tab is already open behind this page. */
  onBackToWorkspace?: () => void;
  /** Opens an application in this tab, in the repository chosen for it. */
  onOpenApp: (app: AppId) => void;
  /** Applications that already have a tab in this window. */
  openApps?: readonly AppId[];
  /** A message from the start-a-chat box: Copilot opens in this tab's place and sends it. */
  onStartChat?: (request: StartChatRequest) => void;
  /** The repository the applications open in — see RepositorySelect. */
  workspace?: string;
  /** Recent repositories the repository select offers. */
  recent?: readonly string[];
  /** A workspace is being prepared for the application that is opening. */
  busy?: boolean;
  onWorkspaceChange: (workspace: string | undefined) => void;
  /** "Choose folder…" of the repository select. */
  onChooseFolder: () => void;
  /** "Connect to a server…" of the repository select. */
  onConnectServer: () => void;
}

/**
 * The new-tab page: a box that starts a Copilot chat, then a grid of every
 * application (Workspace apps and every enabled Extensions-group app). The
 * repository they open in is chosen at the top of the page: the user's own
 * workspace until another one is picked.
 */
export function HomeScreen({
  onBackToWorkspace,
  onOpenApp,
  openApps = [],
  onStartChat,
  workspace,
  recent,
  busy = false,
  onWorkspaceChange,
  onChooseFolder,
  onConnectServer,
}: HomeScreenProps) {
  const disabledMenus = useDisabledMenus();

  const visibleApps = applications.filter(
    (app) => !(app.builtinExtension && disabledMenus.has(app.id)),
  );
  const workspaceApps = visibleApps.filter((app) => app.category === 'workspace');
  const extensionApps = visibleApps.filter((app) => app.category === 'extension');

  const renderTile = (app: AppDefinition) => {
    const open = openApps.includes(app.id);
    const isExtension = app.category === 'extension';
    return (
      <button
        key={app.id}
        type="button"
        className={`home__app${isExtension ? ' home__app--extension' : ''}`}
        onClick={() => onOpenApp(app.id)}
        disabled={busy}
        data-app={app.id}
        data-category={app.category}
        data-open={open || undefined}
      >
        <span className={`home__app-icon home__app-icon--${app.id}${isExtension ? ' home__app-icon--extension' : ''}`}>
          <AppIcon app={app.id} size={isExtension ? 22 : 26} />
          {open && <span className="home__app-open" aria-hidden="true" />}
        </span>
        <span className="home__app-label">{app.label}</span>
        <span className="home__app-text">{app.description}</span>
      </button>
    );
  };

  return (
    <div className="home">
      <div className="home__wrap">
        <header className="home__brand">
          <h1 className="home__brand-name">
            <span className="home__brand-mark" aria-hidden="true">
              <PigryMark size={24} />
            </span>
            PIGRY <span className="home__brand-chip">GIT</span>
          </h1>
          <div className="home__bar">
            <RepositorySelect
              value={workspace}
              recent={recent}
              busy={busy}
              onChange={onWorkspaceChange}
              onChooseFolder={onChooseFolder}
              onConnectServer={onConnectServer}
            />
            {onBackToWorkspace && (
              <button
                type="button"
                className="outline-button home__back"
                onClick={onBackToWorkspace}
              >
                <ArrowLeft size={12} strokeWidth={1.5} />
                Back to workspace
              </button>
            )}
          </div>
        </header>

        <section className="home__chat" aria-label="Start a chat">
          <StartChatComposer onStart={(request) => onStartChat?.(request)} />
          <p className="home__chat-hint">Enter starts a Copilot chat · Shift+Enter adds a line</p>
        </section>

        <section className="home__apps" aria-label="Applications" aria-busy={busy || undefined}>
          <div className="home__apps-heading">
            <h2>Applications</h2>
            <p>Choose what this tab opens.</p>
          </div>

          <div className="home__section">
            <div className="home__section-head">
              <span className="home__section-title">Workspace</span>
              <span className="home__section-count">{workspaceApps.length}</span>
            </div>
            <div className="home__grid home__grid--workspace">
              {workspaceApps.map(renderTile)}
            </div>
          </div>

          {extensionApps.length > 0 && (
            <div className="home__section">
              <div className="home__section-head">
                <span className="home__section-title">{EXTENSIONS_GROUP_LABEL}</span>
                <span className="home__section-count">{extensionApps.length}</span>
              </div>
              <div className="home__grid home__grid--extensions">
                {extensionApps.map(renderTile)}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
