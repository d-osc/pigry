/**
 * What the command line asks for — `pigry [<folder>] [--<application>]` — and
 * the names the applications have there. Pure: the tab session and the tests
 * read it without a window.
 */
import { applications, isWorkspaceApp, type AppId } from './tabs/applications.ts';

/** The command line as the backend read it. */
export interface LaunchRequest {
  /** The folder as typed; null when none was given. */
  folder: string | null;
  /** The application as typed after `--`; null when none was given. */
  app: string | null;
}

/** `--<name>` of every application that opens from the command line: on a repository — except
 * the Browser, which needs none. */
const CLI_NAMES = new Map<string, AppId>([
  ['code', 'editor'],
  ['git', 'github'],
  ['chat', 'copilot'],
  ['diagram', 'diagram'],
  ['design', 'design'],
  ['drawing', 'drawing'],
  ['3d-model', 'model3d'],
  ['game-engine', 'gameengine'],
  ['the-movie', 'the-movie'],
  ['video-editor', 'videoeditor'],
  ['audio-editor', 'audioeditor'],
  ['sheet', 'sheet'],
  ['docs', 'docs'],
  ['slides', 'slides'],
  ['pdf', 'pdf'],
  ['pdf-editor', 'pdf'],
  ['note', 'notes'],
  ['novel-maker', 'novel'],
  ['restful-api', 'api'],
  ['board', 'board'],
  ['e2e-testing', 'e2e'],
  ['report', 'reports'],
  ['browser', 'browser'],
]);

/** Other spellings of the names above. */
const ALIASES = new Map<string, string>([
  ['notes', 'note'],
  ['reports', 'report'],
]);

/** The application `--<name>` names: by its command-line name, another
 * spelling of it, or its own id (`--model3d`); null when there is none. */
export function launchAppId(name: string): AppId | null {
  const named = CLI_NAMES.get(name) ?? CLI_NAMES.get(ALIASES.get(name) ?? '');
  if (named) return named;
  return applications.some((candidate) => candidate.id === name && isWorkspaceApp(candidate.id))
    ? (name as AppId)
    : null;
}

/** The names `pigry --<name>` takes, as one list for a message. */
export function launchNames(): string {
  return [...CLI_NAMES.keys()].join(', ');
}

/** The message of a command line that named no application there is. */
export function unknownAppMessage(name: string): string {
  return `Unknown application "--${name}". The applications are: ${launchNames()}.`;
}
