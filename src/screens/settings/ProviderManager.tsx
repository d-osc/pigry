/** AI provider manager — the Provider page of the Settings → Copilot section.
 *
 * Left rail: built-in and custom providers with readiness dots. Right pane:
 * connection config (base URL, wire format, key) plus the provider's model
 * list where each model can be tested, renamed, removed or toggled.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { aiChat, claudeUsage, launchApp, zcodePlanSubscription } from '../../lib/tauriClient';
import { detectZcodeGlm } from '../../lib/zcode';
import { useCliProviders } from '../../hooks/useCliProviders';
import { CLI_PROVIDERS_ENABLED } from '../../lib/featureFlags';
import {
  API_FORMAT_LABEL,
  activeProviderId,
  anthropicEndpoint,
  isCliProvider,
  loadProviders,
  matchModelSpec,
  maxOutputTokenPayload,
  newId,
  providerStatus,
  resolveContextWindow,
  resolveEndpoint,
  saveProviders,
  setActiveProvider,
  type AiApiFormat,
  type AiModelEntry,
  type AiProviderEntry,
} from '../../lib/aiProviders';
import { AddModelDialog } from './AddModelDialog';
import './ProviderManager.css';

type ModelTestState = 'running' | 'ok' | 'fail';

/** Auto-scan for installed AI apps — once per app session. */

export function ProviderManager() {
  const { notify } = useRepository();
  const cli = useCliProviders();
  const [store, setStore] = useState<{ list: AiProviderEntry[]; selectedId: string }>(() => {
    const list = loadProviders();
    const active = activeProviderId();
    const preferred =
      list.find((p) => p.id === active)?.id ??
      list.find((p) => p.kind === 'custom')?.id ??
      list[0]?.id ??
      '';
    return { list, selectedId: preferred };
  });
  const providers = store.list;
  const selectedId = store.selectedId;
  const [menuOpen, setMenuOpen] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);
  const [nameEditing, setNameEditing] = useState(false);
  /** Collapsed rail groups (persisted per machine). */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('pigry:provider-groups-v2');
      return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set<string>();
    }
  });
  /** Plan-subscription fetch state for the selected z.ai-family provider. */
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState('');
  /** 'new' = add dialog; an AiModelEntry = edit dialog prefilled with it. */
  const [modelDialog, setModelDialog] = useState<AiModelEntry | 'new' | null>(null);
  const [tests, setTests] = useState<Record<string, ModelTestState>>({});
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const reload = () => {
    const list = loadProviders();
    setStore({ list, selectedId });
    return list;
  };

  const selected = useMemo(
    () => providers.find((p) => p.id === selectedId) ?? null,
    [providers, selectedId],
  );

  /** z.ai coding-plan family — these expose the plan subscription API. */
  const isZaiFamily =
    selected?.type === 'zcode' ||
    selected?.type === 'zcode-cli' ||
    (selected?.zcodeProvider === true && selected?.baseUrl?.includes('api.z.ai'));

  // Auto-fetch once when a z.ai-family provider without plan data is selected.
  const planFetchRef = useRef('');

  const fetchPlan = async () => {
    if (!selected || planLoading) return;
    setPlanLoading(true);
    setPlanError('');
    try {
      let key = selected.apiKey;
      if (!key && selected.type === 'zcode-cli') {
        // The zcode CLI shares the desktop credential store's key.
        const zc = await detectZcodeGlm();
        key = zc?.apiKey ?? '';
      }
      const body =
        selected.type === 'claude-code' ? await claudeUsage() : await zcodePlanSubscription(key);
      // eslint-disable-next-line react-hooks/purity
      patch(selected.id, { planInfo: { fetchedAt: Date.now(), body } });
      notify(
        selected.type === 'claude-code' ? 'Usage scanned from Claude Code logs' : 'Plan subscription updated',
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setPlanError(message);
      notify('Plan fetch failed', 'error');
    } finally {
      setPlanLoading(false);
    }
  };

  const commit = (next: AiProviderEntry[]) => {
    setStore({ list: next, selectedId });
    saveProviders(next, activeProviderId() || next[0]?.id);
  };

  const patch = (id: string, changes: Partial<AiProviderEntry>) => {
    commit(providers.map((p) => (p.id === id ? { ...p, ...changes } : p)));
  };
  useEffect(() => {
    if (
      (isZaiFamily || selected?.type === 'claude-code') &&
      !selected?.planInfo &&
      planFetchRef.current !== selected?.id &&
      (selected?.apiKey || selected?.type === 'zcode-cli' || selected?.type === 'claude-code')
    ) {
      planFetchRef.current = selected.id;
      void fetchPlan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const patchModel = (providerId: string, modelId: string, changes: Partial<AiModelEntry>) => {
    const next = providers.map((p) => {
      if (p.id !== providerId) return p;
      const models = p.models.map((m) => (m.id === modelId ? { ...m, ...changes } : m));
      return {
        ...p,
        models,
        // Legacy mirror: the first enabled model stays what chat consumers use.
        model: models.find((m) => m.enabled)?.name ?? models[0]?.name ?? '',
      };
    });
    commit(next);
  };

  const addProvider = () => {
    const entry: AiProviderEntry = {
      id: newId('p'),
      name: 'New provider',
      kind: 'custom',
      type: 'custom',
      apiFormat: 'openai',
      baseUrl: '',
      apiKey: '',
      model: '',
      enabled: true,
      models: [],
    };
    commit([...providers, entry]);
    setStore((prev) => ({ ...prev, selectedId: entry.id }));
    setNameEditing(true);
    notify('Provider added', 'success');
  };

  const deleteProvider = (id: string) => {
    const entry = providers.find((p) => p.id === id);
    if (!entry || entry.kind === 'builtin') return;
    const next = providers.filter((p) => p.id !== id);
    commit(next);
    if (activeProviderId() === id) setActiveProvider(next[0]?.id ?? '');
    setStore({ list: next, selectedId: next[0]?.id ?? '' });
    notify(`Provider "${entry.name}" deleted`, 'success');
  };

  /** Dialog Save — appends a new model or replaces the edited one in place. */
  const saveModelDialog = (model: AiModelEntry) => {
    if (!selected) return;
    const previous = selected.models.find((m) => m.id === model.id);
    const models = previous
      ? selected.models.map((m) => (m.id === model.id ? model : m))
      : [...selected.models, model];
    const activeModel = !selected.model || previous?.name === selected.model ? model.name : selected.model;
    patch(selected.id, { models, model: activeModel });
    setModelDialog(null);
    notify(`Model "${model.name}" ${previous ? 'updated' : 'added'}`, 'success');
  };

  /** Sends a 1-token ping with this model through the provider's wire format. */
  const testModel = async (model: AiModelEntry) => {
    if (!selected) return;
    setTests((t) => ({ ...t, [model.id]: 'running' }));
    try {
      const isAnthropic = selected.apiFormat === 'anthropic';
      const raw = resolveEndpoint(selected);
      const endpoint = isAnthropic ? anthropicEndpoint(raw) : raw;
      const payload = {
        model: model.name,
        messages: [{ role: 'user', content: 'ping' }],
        ...maxOutputTokenPayload(selected.apiFormat, endpoint, 8),
        ...(isAnthropic ? {} : { stream: false }),
      };
      const result = await aiChat(
        endpoint,
        selected.apiKey,
        JSON.stringify(payload),
        isAnthropic ? 'anthropic' : 'bearer',
      );
      let ok = result.ok;
      if (ok) {
        try {
          const parsed = JSON.parse(result.body) as Record<string, unknown>;
          // Quota/throttle replies can arrive with HTTP 200 on some gateways.
          ok = !parsed?.error && !parsed?.code;
        } catch {
          ok = false;
        }
      }
      setTests((t) => ({ ...t, [model.id]: ok ? 'ok' : 'fail' }));
    } catch {
      setTests((t) => ({ ...t, [model.id]: 'fail' }));
    }
  };

  const detectZcode = async () => {
    try {
      const found = await detectZcodeGlm();
      if (!found) {
        notify('ZCode desktop not detected', 'error');
        return;
      }
      if (!selected) return;
      patch(selected.id, {
        name: selected.name === 'Z.ai' ? 'Z.ai' : found.name,
        type: 'zcode',
        apiFormat: 'openai',
        baseUrl: found.baseUrl,
        apiKey: found.apiKey,
        model: found.model,
        models:
          found.model && !selected.models.some((m) => m.name === found.model)
            ? [...selected.models, { id: newId('m'), name: found.model, vision: false, enabled: true }]
            : selected.models,
      });
      notify('Z.ai configured from ZCode desktop', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  // Focus the name field as soon as rename mode starts.
  useEffect(() => {
    if (nameEditing) nameInputRef.current?.focus();
  }, [nameEditing]);

  if (!selected && cli.providers.length === 0) {
    return (
      <div className="prov-mgr">
        <div className="prov-mgr__empty-state">
          <p className="prov-mgr__empty">No providers configured.</p>
          <p className="prov-mgr__empty-hint">
            Add an OpenAI-compatible or Anthropic-compatible endpoint, then pick it in the chat
            model picker.
          </p>
          <button type="button" className="prov-mgr__add" onClick={addProvider}>
            <Plus size={13} strokeWidth={1.75} />
            Add provider
          </button>
          {CLI_PROVIDERS_ENABLED && (
            <>
              <p className="prov-mgr__empty-hint" data-testid="cli-empty">
                {cli.scanning ? 'Scanning for Claude Code, Codex and Antigravity…' : 'No CLI (Claude Code, Codex, Antigravity) found yet.'}
              </p>
              <button type="button" className="prov-mgr__ghost-btn" disabled={cli.scanning} onClick={() => void cli.rescan()}>
                {cli.scanning ? 'Scanning…' : 'Rescan CLIs'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const builtins = providers.filter((p) => p.kind === 'builtin');
  // Claude family = flagged OR known claude provider types (flag-independent,
  // so entries created before the flag existed still group correctly).
  const customs = providers.filter((p) => p.kind !== 'builtin');

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem('pigry:provider-groups-v2', JSON.stringify([...next]));
      } catch {
        // session-only
      }
      return next;
    });
  };

  /** One collapsible rail group: clickable header + provider rows. */
  const renderGroup = (key: string, label: string, items: AiProviderEntry[]) => {
    const collapsed = collapsedGroups.has(key);
    return (
      <div key={key} className="prov-mgr__group-block">
        <button
          type="button"
          className="prov-mgr__group-btn"
          aria-expanded={!collapsed}
          onClick={() => toggleGroup(key)}
        >
          <span className="prov-mgr__group">{label}</span>
          <span className="prov-mgr__group-count">{items.length}</span>
          <ChevronDown size={12} strokeWidth={1.75} className={collapsed ? 'is-collapsed' : undefined} />
        </button>
        {!collapsed && items.map(renderRow)}
      </div>
    );
  };

  const renderRow = (entry: AiProviderEntry) => {
    const status = providerStatus(entry);
    return (
      <button
        key={entry.id}
        type="button"
        className={`prov-mgr__item${entry.id === selectedId ? ' prov-mgr__item--active' : ''}`}
        onClick={() => {
          setStore((prev) => ({ ...prev, selectedId: entry.id }));
          setKeyVisible(false);
          setMenuOpen(false);
        }}
        title={entry.name}
      >
        <span className={`prov-mgr__item-icon${entry.kind === 'builtin' ? ' prov-mgr__item-icon--letter' : ''}`}>
          {entry.kind === 'builtin' ? (
            entry.name.charAt(0).toUpperCase()
          ) : (
            <Box size={13} strokeWidth={1.5} />
          )}
        </span>
        <span className="prov-mgr__item-name">{entry.name}</span>
        <span className={`prov-mgr__dot prov-mgr__dot--${status}`} aria-hidden="true" />
      </button>
    );
  };

  const rescanButton = CLI_PROVIDERS_ENABLED && (
    <button type="button" className="prov-mgr__ghost-btn" disabled={cli.scanning} onClick={() => void cli.rescan().then(() => notify('CLI providers rescanned', 'success'))}>
      <RefreshCw size={12} strokeWidth={1.5} className={cli.scanning ? 'prov-mgr__spin' : undefined} />
      {cli.scanning ? 'Scanning…' : 'Rescan CLIs'}
    </button>
  );
  const cliGroup = !CLI_PROVIDERS_ENABLED ? null : cli.providers.length > 0
    ? renderGroup('cli', 'Provider CLI', cli.providers)
    : (
      <div key="cli" className="prov-mgr__group-block">
        <div className="prov-mgr__group-btn"><span className="prov-mgr__group">Provider CLI</span></div>
        <p className="prov-mgr__cli-note prov-mgr__cli-empty" data-testid="cli-empty">
          {cli.scanning ? 'Scanning for Claude Code, Codex and Antigravity…' : 'None found. Install a CLI and log in, then press Rescan CLIs.'}
        </p>
      </div>
    );
  const selectedCli = cli.providers.find((p) => p.id === store.selectedId) ?? (selected ? null : cli.providers[0] ?? null);
  if (!selected || selectedCli) {
    const current = selectedCli as AiProviderEntry;
    const scanned = cli.scannedAt ? new Date(cli.scannedAt).toLocaleString() : 'never';
    return (
      <div className="prov-mgr">
        <header className="prov-mgr__header">
          <p className="prov-mgr__intro">Manage custom model providers. Once configured, they can be selected during chat.</p>
          <div className="prov-mgr__header-actions">
            {rescanButton}
            <button type="button" className="prov-mgr__add" onClick={addProvider}>
              <Plus size={13} strokeWidth={1.75} />
              Add provider
            </button>
          </div>
        </header>
        <div className="prov-mgr__body">
          <aside className="prov-mgr__rail" aria-label="Provider list">
            {cliGroup}
            {renderGroup('providers', 'Providers', builtins)}
            {renderGroup('custom', 'Custom providers', customs)}
          </aside>
          <section className="prov-mgr__detail" aria-label={`${current.name} settings`}>
            <header className="prov-mgr__detail-head">
              <span className="prov-mgr__item-icon prov-mgr__item-icon--lg"><Box size={15} strokeWidth={1.5} /></span>
              <span className="prov-mgr__name">{current.name}</span>
              <button
                type="button"
                className="prov-mgr__ghost-btn"
                onClick={() => {
                  setActiveProvider(current.id);
                  notify(`${current.name} is now the chat provider`, 'success');
                }}
              >
                Use for chat
              </button>
            </header>
            <div className="prov-mgr__cli">
              <p className="prov-mgr__cli-status" data-testid="cli-status">
                <span className={`prov-mgr__dot prov-mgr__dot--${providerStatus(current)}`} aria-hidden="true" />
                {current.usable === false
                  ? `Not ready — log in first by running \`${current.type === 'claude-code' ? 'claude' : current.type}\` once in a terminal, then Rescan.`
                  : 'Ready — chats run through this CLI using its own login.'}
              </p>
              <p className="prov-mgr__cli-note">
                No API key is stored in Pigry: the CLI keeps your sign-in{current.type === 'claude-code' ? ' (your Claude subscription)' : ''}. Last scan: {scanned}. The result is cached, so the machine is not scanned on every start.
              </p>
              <h4 className="prov-mgr__cli-title">Models</h4>
              {current.models.length === 0 ? (
                <p className="prov-mgr__cli-note">This CLI uses its own default model (set it in the CLI itself).</p>
              ) : (
                <ul className="prov-mgr__cli-models">
                  {current.models.map((m) => (
                    <li key={m.id}>
                      <button type="button" className={m.name === current.model ? 'is-on' : undefined} onClick={() => cli.setModel(current.id, m.name)}>
                        {m.name}{m.name === current.model ? ' · default' : ''}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="prov-mgr__cli-note">
                Chats work like with an API provider: history, attached files, images, Pigry's tools, parallel agents and effort all go through this CLI as the model (its own built-in tools are switched off, so Pigry's guards apply). Each turn starts a CLI process, so replies take a few seconds longer. Every turn counts against your subscription's usage limits like running the CLI yourself, and extra usage may be billed if it is switched on in your account. At most 4 CLI processes run at once.
              </p>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="prov-mgr">
      <header className="prov-mgr__header">
        <p className="prov-mgr__intro">
          Manage custom model providers. Once configured, they can be selected during chat.
        </p>
        <div className="prov-mgr__header-actions">
          {rescanButton}
          <button
            type="button"
            className="prov-mgr__icon-btn"
            aria-label="Reload providers"
            title="Reload from saved configuration"
            onClick={() => {
              reload();
              notify('Providers reloaded', 'success');
            }}
          >
            <RefreshCw size={13} strokeWidth={1.5} />
          </button>
          <button type="button" className="prov-mgr__add" onClick={addProvider}>
            <Plus size={13} strokeWidth={1.75} />
            Add provider
          </button>
        </div>
      </header>

      <div className="prov-mgr__body">
        <aside className="prov-mgr__rail" aria-label="Provider list">
          {cliGroup}
          {renderGroup('providers', 'Providers', builtins)}
          {renderGroup('custom', 'Custom providers', customs)}
        </aside>

        <section className="prov-mgr__detail" aria-label={`${selected.name} settings`}>
          <header className="prov-mgr__detail-head">
            <span className={`prov-mgr__item-icon${selected.kind === 'builtin' ? ' prov-mgr__item-icon--letter' : ' prov-mgr__item-icon--lg'}`}>
              {selected.kind === 'builtin' ? (
                selected.name.charAt(0).toUpperCase()
              ) : (
                <Box size={15} strokeWidth={1.5} />
              )}
            </span>
            {nameEditing ? (
              <input
                ref={nameInputRef}
                className="prov-mgr__name-input"
                value={selected.name}
                onChange={(event) => patch(selected.id, { name: event.target.value })}
                onBlur={() => setNameEditing(false)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') setNameEditing(false);
                }}
                aria-label="Provider name"
                spellCheck={false}
              />
            ) : (
              <button
                type="button"
                className="prov-mgr__name"
                title="Click to rename"
                onClick={() => setNameEditing(true)}
              >
                {selected.name}
              </button>
            )}
            {selected.detected && selected.launchKind && selected.launchTarget && (
              <button
                type="button"
                className="prov-mgr__ghost-btn"
                title={`Launch ${selected.name}`}
                onClick={() => {
                  launchApp(selected.launchKind!, selected.launchTarget!)
                    .then((message) => notify(message, 'success'))
                    .catch((error) =>
                      notify(error instanceof Error ? error.message : String(error), 'error'),
                    );
                }}
              >
                <Zap size={12} strokeWidth={1.5} />
                Launch
              </button>
            )}
            <label className="prov-mgr__switch" title={selected.enabled ? 'Disable this provider' : 'Enable this provider'}>
              <input
                type="checkbox"
                checked={selected.enabled}
                onChange={(event) => patch(selected.id, { enabled: event.target.checked })}
              />
              <span />
            </label>
            {selected.kind === 'custom' && (
              <div className="prov-mgr__menu-wrap">
                <button
                  type="button"
                  className="prov-mgr__icon-btn"
                  aria-label="Provider actions"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <MoreHorizontal size={14} strokeWidth={1.5} />
                </button>
                {menuOpen && (
                  <div className="prov-mgr__menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="prov-mgr__menu-item prov-mgr__menu-item--danger"
                      onClick={() => {
                        setMenuOpen(false);
                        deleteProvider(selected.id);
                      }}
                    >
                      <Trash2 size={12} strokeWidth={1.5} />
                      Delete provider
                    </button>
                  </div>
                )}
              </div>
            )}
          </header>

          <label className="prov-mgr__field">
            <span className="prov-mgr__label">Base URL</span>
            <input
              className="prov-mgr__control"
              value={selected.baseUrl}
              onChange={(event) => patch(selected.id, { baseUrl: event.target.value })}
              placeholder={selected.apiFormat === 'anthropic' ? 'https://host/apps/anthropic' : 'https://api.openai.com/v1'}
              aria-label="Provider base URL"
              spellCheck={false}
            />
          </label>

          <label className="prov-mgr__field">
            <span className="prov-mgr__label">API format</span>
            <select
              className="prov-mgr__control"
              value={selected.apiFormat}
              onChange={(event) => patch(selected.id, { apiFormat: event.target.value as AiApiFormat })}
              aria-label="Provider API format"
            >
              <option value="openai">{API_FORMAT_LABEL.openai}</option>
              <option value="anthropic">{API_FORMAT_LABEL.anthropic}</option>
            </select>
          </label>

          <label className="prov-mgr__field">
            <span className="prov-mgr__label">API key</span>
            <div className="prov-mgr__key">
              <input
                className="prov-mgr__control"
                type={keyVisible ? 'text' : 'password'}
                value={selected.apiKey}
                onChange={(event) => patch(selected.id, { apiKey: event.target.value })}
                placeholder="sk-…"
                aria-label="Provider API key"
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                className="prov-mgr__icon-btn"
                aria-label={keyVisible ? 'Hide API key' : 'Show API key'}
                onClick={() => setKeyVisible((visible) => !visible)}
              >
                {keyVisible ? <EyeOff size={13} strokeWidth={1.5} /> : <Eye size={13} strokeWidth={1.5} />}
              </button>
            </div>
          </label>

          {(isZaiFamily || selected.type === 'claude-code') && (
            <div className="prov-mgr__plan">
              <div className="prov-mgr__plan-head">
                <span className="prov-mgr__label">
                  {selected.type === 'claude-code' ? 'Usage (from Claude Code logs)' : 'Plan subscription'}
                </span>
                <button
                  type="button"
                  className="prov-mgr__ghost-btn"
                  disabled={planLoading}
                  title="Fetch the coding-plan subscription/quota report"
                  onClick={() => void fetchPlan()}
                >
                  {planLoading ? <Loader2 size={12} className="prov-mgr__spin" /> : <RefreshCw size={12} strokeWidth={1.5} />}
                  {selected.type === 'claude-code' ? 'Scan usage' : 'Refresh'}
                </button>
              </div>
              {planError && <p className="prov-mgr__plan-error">{planError}</p>}
              {selected.planInfo ? (
                selected.type === 'claude-code' ? (
                  <ClaudeUsageView body={selected.planInfo.body} fetchedAt={selected.planInfo.fetchedAt} />
                ) : (
                  <PlanLimitsView body={selected.planInfo.body} fetchedAt={selected.planInfo.fetchedAt} />
                )
              ) : (
                <p className="prov-mgr__footnote">
                  {selected.type === 'claude-code'
                    ? 'No usage scanned yet — hit Scan usage.'
                    : 'No plan data fetched yet — hit Refresh.'}
                </p>
              )}
            </div>
          )}

          {selected.type === 'zcode' && (
            <div className="prov-mgr__hint-row">
              <button type="button" className="prov-mgr__ghost-btn" onClick={() => void detectZcode()}>
                <Sparkles size={12} strokeWidth={1.5} />
                Detect from ZCode desktop
              </button>
            </div>
          )}

          {isCliProvider(selected) && (
            <div className="prov-mgr__hint-row">
              <p className="prov-mgr__footnote">
                Runs through the installed{' '}
                {selected.type === 'claude-code' ? 'claude' : selected.type === 'copilot' ? 'copilot' : selected.type === 'zcode-cli' ? 'zcode' : 'codex'} CLI —
                uses that app's own login and subscription. Base URL and API key are not needed.
              </p>
            </div>
          )}

          {['claude-desktop', 'chatgpt-desktop', 'gemini-desktop'].includes(selected.type) && (
            <div className="prov-mgr__hint-row">
              <p className="prov-mgr__footnote">
                Desktop app detected — pigry lists it once installed. The app runs in its own
                window with its own login; it manages its model there. Disabled by default since
                chat can't be routed into the desktop app directly.
              </p>
            </div>
          )}

          <div className="prov-mgr__models-head">
            <span className="prov-mgr__label">Model list</span>
            <button
              type="button"
              className="prov-mgr__ghost-btn"
              onClick={() => setModelDialog('new')}
            >
              <Plus size={12} strokeWidth={1.75} />
              Add model
            </button>
          </div>

          <div className="prov-mgr__models">
            {selected.models.length === 0 &&
              (isCliProvider(selected) || selected.detected ? (
                <p className="prov-mgr__models-empty">
                  This app manages its own model inside the app — nothing to configure here.
                </p>
              ) : (
                <p className="prov-mgr__models-empty">No models — add one above.</p>
              ))}
            {selected.models.map((model) => {
              const test = tests[model.id];
              const spec = matchModelSpec(model.name);
              const context = resolveContextWindow(model.name, model);
              const output = model.maxOutputTokens ?? spec?.maxOutputTokens;
              const effort = model.defaultEffort ?? spec?.providerDefaultEffort ?? 'Provider default';
              return (
                <div key={model.id} className={`prov-mgr__model${model.enabled ? '' : ' prov-mgr__model--off'}`}>
                  <div className="prov-mgr__model-info">
                    <span className="prov-mgr__model-name" title={model.name}>{model.name}</span>
                    <div className="prov-mgr__model-metadata">
                      <span>Context window <strong>{context?.toLocaleString() ?? 'Unknown'}</strong></span>
                      <span>Max output tokens <strong>{output?.toLocaleString() ?? 'Unknown'}</strong></span>
                      <span>Default effort <strong>{effort}</strong></span>
                      {model.textOutputLanguage && <span>Text output <strong>{model.textOutputLanguage}</strong></span>}
                      {model.vision && <span className="prov-mgr__badge">Vision</span>}
                    </div>
                  </div>
                  <span className="prov-mgr__model-actions">
                    <button
                      type="button"
                      className="prov-mgr__model-btn"
                      title="Send a 1-token test request"
                      aria-label={`Test ${model.name}`}
                      disabled={test === 'running'}
                      onClick={() => void testModel(model)}
                    >
                      {test === 'running' ? (
                        <Loader2 size={12} className="prov-mgr__spin" />
                      ) : test === 'ok' ? (
                        <Check size={12} strokeWidth={2} className="prov-mgr__test-ok" />
                      ) : test === 'fail' ? (
                        <Zap size={12} strokeWidth={1.75} className="prov-mgr__test-fail" />
                      ) : (
                        <Zap size={12} strokeWidth={1.5} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="prov-mgr__model-btn"
                      title="Edit model settings"
                      aria-label={`Edit ${model.name}`}
                      onClick={() => setModelDialog(model)}
                    >
                      <Pencil size={12} strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      className="prov-mgr__model-btn"
                      title="Remove model"
                      aria-label={`Remove ${model.name}`}
                      onClick={() => {
                        const models = selected.models.filter((m) => m.id !== model.id);
                        patch(selected.id, {
                          models,
                          model: models.find((m) => m.enabled)?.name ?? models[0]?.name ?? '',
                        });
                      }}
                    >
                      <Trash2 size={12} strokeWidth={1.5} />
                    </button>
                    <label
                      className="prov-mgr__switch"
                      title={model.enabled ? 'Disable model' : 'Enable model'}
                    >
                      <input
                        type="checkbox"
                        checked={model.enabled}
                        onChange={(event) => patchModel(selected.id, model.id, { enabled: event.target.checked })}
                      />
                      <span />
                    </label>
                  </span>
                </div>
              );
            })}
          </div>

          <p className="prov-mgr__footnote">
            Keys stay on this machine (browser storage). The active provider for chat is selected in
            the AI agent panel; disabling a provider hides it from chat.
          </p>
        </section>
      </div>

      {modelDialog && (
        <AddModelDialog
          initial={modelDialog === 'new' ? null : modelDialog}
          onCancel={() => setModelDialog(null)}
          onSave={saveModelDialog}
        />
      )}
    </div>
  );
}

/** Parsed view of the z.ai coding-plan quota report. */
interface PlanLimit {
  type?: string;
  unit?: number;
  number?: number;
  currentValue?: number;
  remaining?: number;
  percentage?: number;
  nextResetTime?: number;
  usageDetails?: Array<{ modelCode?: string; usage?: number }>;
}


function parsePlanLimits(body: string): PlanLimit[] {
  try {
    return (JSON.parse(body)?.data?.limits ?? []) as PlanLimit[];
  } catch {
    return [];
  }
}

function planLimitLabel(limit: PlanLimit): string {
  if (limit.type === 'TIME_LIMIT') return '5-hour session quota';
  if (limit.type === 'TOKENS_LIMIT') return 'Monthly token quota';
  return limit.type ?? 'Quota';
}

function PlanLimitsView({ body, fetchedAt }: { body: string; fetchedAt: number }) {
  const limits = parsePlanLimits(body);
  if (limits.length === 0) {
    return <p className="prov-mgr__footnote">No quota limits in the report.</p>;
  }
  return (
    <div className="prov-mgr__plan-rows">
      {limits.map((limit, index) => (
        <div key={index} className="prov-mgr__plan-row">
          <span className="prov-mgr__plan-label">{planLimitLabel(limit)}</span>
          <span className="prov-mgr__plan-value">
            {typeof limit.percentage === 'number' ? `${limit.percentage}% used` : ''}
            {typeof limit.remaining === 'number' ? ` · ${limit.remaining} left` : ''}
          </span>
          {limit.nextResetTime ? (
            <span className="prov-mgr__plan-reset">
              resets {new Date(limit.nextResetTime).toLocaleString()}
            </span>
          ) : null}
          {limit.usageDetails && limit.usageDetails.length > 0 && (
            <span className="prov-mgr__plan-models">
              {limit.usageDetails.map((u) => `${u.modelCode}: ${u.usage}`).join(' · ')}
            </span>
          )}
        </div>
      ))}
      <p className="prov-mgr__footnote">Fetched {new Date(fetchedAt).toLocaleString()}</p>
    </div>
  );
}

/** Parsed view of Claude Code's own session-log usage aggregate. */
interface ClaudeModelUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  requests: number;
}

function ClaudeUsageView({ body, fetchedAt }: { body: string; fetchedAt: number }) {
  let report: { sessions?: number; models?: ClaudeModelUsage[] } | null = null;
  try {
    report = JSON.parse(body);
  } catch {
    // unparsable aggregate
  }
  const models = report?.models ?? [];
  if (models.length === 0) {
    return <p className="prov-mgr__footnote">No usage records found in Claude Code logs.</p>;
  }
  const tokens = (m: ClaudeModelUsage) => m.inputTokens + m.outputTokens + m.cacheReadTokens + m.cacheCreationTokens;
  return (
    <div className="prov-mgr__plan-rows">
      {models.map((m) => (
        <div key={m.model} className="prov-mgr__plan-row">
          <span className="prov-mgr__plan-label">{m.model}</span>
          <span className="prov-mgr__plan-value">
            {tokens(m).toLocaleString()} tokens · {m.requests} requests
          </span>
          <span className="prov-mgr__plan-models">
            in {m.inputTokens.toLocaleString()} · out {m.outputTokens.toLocaleString()} · cache read{' '}
            {m.cacheReadTokens.toLocaleString()} · cache write {m.cacheCreationTokens.toLocaleString()}
          </span>
        </div>
      ))}
      <p className="prov-mgr__footnote">
        {report?.sessions ?? 0} sessions · scanned {new Date(fetchedAt).toLocaleString()}
      </p>
    </div>
  );
}
