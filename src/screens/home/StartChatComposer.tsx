/** The New Tab page's chat box: the Copilot composer (markdown tools, images and files,
 * chat mode, context and model) whose message starts a Copilot chat. The model picked
 * here is the one the chat uses: both read and write the same provider settings. */
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  Bold,
  ChevronDown,
  Code,
  FileText,
  Heading2,
  ImageIcon,
  Italic,
  Link2,
  List,
  Paperclip,
  Quote,
  Strikethrough,
  Trash2,
  X,
} from 'lucide-react';
import { useCliProviders } from '../../hooks/useCliProviders';
import {
  activeProviderId,
  configuredModelEffort,
  loadProviders,
  providerStatus,
  saveProviders,
  type AiProviderEntry,
} from '../../lib/aiProviders';
import { builtinAgents, setAgentOverride, teamForScreen } from '../../lib/agentExtras';
import { CtxRing } from '../../lib/CtxRing';
import { detectZcodeGlm } from '../../lib/zcode';
import { cliEntry, ModelPickerDialog, type ChatMode } from '../explorer/AiAgentPanel';

export interface StartChatRequest {
  text: string;
  mode: ChatMode;
  /** Images as data URLs. */
  images: string[];
}

interface Attachment {
  name: string;
  /** An image (data URL) or a text file (its content). */
  kind: 'image' | 'file';
  data: string;
}

const MAX_ATTACHMENTS = 4;
const MAX_FILE_BYTES = 200_000;

/** The text sent: the draft, then every attached text file as a fenced block. */
function messageText(draft: string, attachments: Attachment[]): string {
  const files = attachments.filter((item) => item.kind === 'file');
  const blocks = files.map((file) => `Attached file \`${file.name}\`:\n\`\`\`\n${file.data}\n\`\`\``);
  return [draft.trim(), ...blocks].filter(Boolean).join('\n\n');
}

/** The provider and model the Copilot chat will answer with, and how to change them —
 * the same rules as the chat panel's model pill. */
function useCopilotModel() {
  const team = teamForScreen('ai-agent');
  const [providers, setProviders] = useState<AiProviderEntry[]>(() => loadProviders());
  const [activeId, setActiveId] = useState(() => activeProviderId());
  const [zcodeProvider, setZcodeProvider] = useState<AiProviderEntry | null>(null);
  const [, setOverrides] = useState(0);
  const { providers: cliProviders, setModel: setCliModel, setEffort: setCliEffort, rescan, scanning } = useCliProviders();

  useEffect(() => {
    const sync = () => {
      setProviders(loadProviders());
      const id = activeProviderId();
      if (id) setActiveId(id);
    };
    window.addEventListener('focus', sync);
    let cancelled = false;
    detectZcodeGlm()
      .then((provider) => {
        if (!cancelled && provider) {
          setZcodeProvider({
            ...cliEntry('zcode-cloud', provider.name, 'claude-code', provider.model),
            type: 'zcode',
            baseUrl: provider.baseUrl,
            apiKey: provider.apiKey,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      window.removeEventListener('focus', sync);
    };
  }, []);

  const allProviders = useMemo(
    () => [...cliProviders, ...(zcodeProvider ? [zcodeProvider] : []), ...providers],
    [cliProviders, zcodeProvider, providers],
  );
  const active = allProviders.find((provider) => provider.id === activeId) ?? allProviders[0] ?? null;
  const defaultAgent = builtinAgents().find(
    (agent) => agent.enabled && agent.tier === 'default' && agent.team === team,
  );
  const agentProvider = defaultAgent?.providerId
    ? allProviders.find((provider) => provider.id === defaultAgent.providerId) ?? null
    : null;
  const provider = agentProvider ?? active;
  const model = agentProvider ? defaultAgent?.model || agentProvider.model : active?.model ?? '';
  const label = provider ? `${provider.name || provider.type}${model ? ' · ' + model : ''}` : 'No provider';
  const effort = configuredModelEffort(provider?.models.find((entry) => entry.name === model)) ?? '';

  const pick = (providerId: string, modelName: string) => {
    if (cliProviders.some((entry) => entry.id === providerId)) {
      setCliModel(providerId, modelName);
      saveProviders(providers, providerId);
      setActiveId(providerId);
      if (defaultAgent) setAgentOverride({ ...defaultAgent, providerId, model: modelName, effort: undefined });
      setOverrides((count) => count + 1);
      return;
    }
    const list = providers.map((entry) =>
      entry.id === providerId
        ? { ...entry, model: modelName, models: entry.models.map((m) => ({ ...m, enabled: m.name === modelName ? true : m.enabled })) }
        : entry,
    );
    saveProviders(list, providerId);
    setProviders(list);
    setActiveId(providerId);
    if (defaultAgent) {
      const picked = list.find((entry) => entry.id === providerId)?.models.find((m) => m.name === modelName);
      const kept = defaultAgent.effort && picked?.reasoningLevels?.includes(defaultAgent.effort) ? defaultAgent.effort : undefined;
      setAgentOverride({ ...defaultAgent, providerId, model: modelName, effort: kept });
      setOverrides((count) => count + 1);
    }
  };

  const setEffort = (providerId: string, modelId: string, level: string | undefined) => {
    if (cliProviders.some((entry) => entry.id === providerId)) {
      const picked = cliProviders.find((entry) => entry.id === providerId)?.models.find((m) => m.id === modelId);
      if (picked) setCliEffort(providerId, picked.name, level);
      return;
    }
    const list = providers.map((entry) =>
      entry.id === providerId
        ? { ...entry, models: entry.models.map((m) => (m.id === modelId ? { ...m, effort: level } : m)) }
        : entry,
    );
    saveProviders(list, activeId);
    setProviders(list);
  };

  return { pickerProviders: [...cliProviders, ...providers], provider, model, label, effort, pick, setEffort, rescan, scanning };
}

export function StartChatComposer({ onStart }: { onStart: (request: StartChatRequest) => void }) {
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<ChatMode>('normal');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [attachError, setAttachError] = useState('');
  const [modelOpen, setModelOpen] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatModel = useCopilotModel();
  const canSend = Boolean(draft.trim()) || attachments.length > 0;

  // Grows with the text up to the composer's cap.
  useEffect(() => {
    const field = inputRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${Math.min(field.scrollHeight, 220)}px`;
  }, [draft]);

  const attach = (files: FileList | null, kind: 'image' | 'any') => {
    if (!files?.length) return;
    setAttachError('');
    Array.from(files).forEach((file) => {
      const image = file.type.startsWith('image/');
      if (kind === 'image' && !image) {
        setAttachError(`${file.name} is not an image`);
        return;
      }
      if (!image && file.size > MAX_FILE_BYTES) {
        setAttachError(`${file.name} is too large to attach (over ${MAX_FILE_BYTES / 1000} kB)`);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const item: Attachment = { name: file.name, kind: image ? 'image' : 'file', data: String(reader.result) };
        setAttachments((current) => (current.length >= MAX_ATTACHMENTS ? current : [...current, item]));
      };
      if (image) reader.readAsDataURL(file);
      else reader.readAsText(file);
    });
  };

  const edit = (next: string, selectStart: number, selectEnd: number) => {
    setDraft(next);
    requestAnimationFrame(() => {
      const field = inputRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(selectStart, selectEnd);
    });
  };

  /** Wraps the selection with markdown tokens (bold, code, link…). */
  const wrap = (before: string, after: string, placeholder: string) => {
    const field = inputRef.current;
    const start = field?.selectionStart ?? draft.length;
    const end = field?.selectionEnd ?? draft.length;
    const body = draft.slice(start, end) || placeholder;
    edit(draft.slice(0, start) + before + body + after + draft.slice(end), start + before.length, start + before.length + body.length);
  };

  /** Prefixes every selected line (lists, quotes, headings). */
  const prefixLines = (prefix: string) => {
    const field = inputRef.current;
    const start = field?.selectionStart ?? 0;
    const end = field?.selectionEnd ?? 0;
    const lineStart = draft.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const block = draft.slice(lineStart, end);
    const prefixed = block
      ? block.split('\n').map((line) => (line.startsWith(prefix) ? line : prefix + line)).join('\n')
      : prefix;
    edit(draft.slice(0, lineStart) + prefixed + draft.slice(end), lineStart, lineStart + prefixed.length);
  };

  const code = () => {
    const field = inputRef.current;
    const multi = draft.slice(field?.selectionStart ?? 0, field?.selectionEnd ?? 0).includes('\n');
    wrap(multi ? '```\n' : '`', multi ? '\n```' : '`', 'code');
  };

  const start = () => {
    const text = messageText(draft, attachments);
    if (!text && !attachments.length) return;
    onStart({
      text: text || 'Look at the attached images.',
      mode,
      images: attachments.filter((item) => item.kind === 'image').map((item) => item.data),
    });
    setDraft('');
    setAttachments([]);
    setAttachError('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    start();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = event.clipboardData?.files;
    if (files && Array.from(files).some((file) => file.type.startsWith('image/'))) {
      event.preventDefault();
      attach(files, 'image');
    }
  };

  return (
    <>
      <div className="ai-composer home__start-composer">
        <div className="ai-composer__mdtools" role="toolbar" aria-label="Markdown formatting">
          <button type="button" title="Bold **…**" onClick={() => wrap('**', '**', 'bold')}>
            <Bold size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Italic _…_" onClick={() => wrap('_', '_', 'italic')}>
            <Italic size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Strikethrough ~~…~~" onClick={() => wrap('~~', '~~', 'strike')}>
            <Strikethrough size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Code" onClick={code}>
            <Code size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Heading ##" onClick={() => prefixLines('## ')}>
            <Heading2 size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Link […](url)" onClick={() => wrap('[', '](https://)', 'link text')}>
            <Link2 size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Bullet list -" onClick={() => prefixLines('- ')}>
            <List size={12} strokeWidth={1.5} />
          </button>
          <button type="button" title="Quote >" onClick={() => prefixLines('> ')}>
            <Quote size={12} strokeWidth={1.5} />
          </button>
        </div>
        {attachments.length > 0 && (
          <div className="ai-composer__attachments" aria-label="Attachments">
            {attachments.map((item, index) => (
              <span key={`${item.name}:${index}`} className="ai-composer__sel-chip" title={item.name}>
                {item.kind === 'image' ? <ImageIcon size={11} strokeWidth={1.5} /> : <FileText size={11} strokeWidth={1.5} />}
                {item.name}
                <button
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}
                >
                  <X size={10} strokeWidth={1.75} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="ai-composer__input-wrap">
          <textarea
            ref={inputRef}
            className="ai-composer__input"
            rows={2}
            autoFocus
            aria-label="Start a chat with Copilot"
            placeholder="Ask Copilot… (markdown supported, paste images, @ agent, # skill)"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
        </div>
        {attachError && <p className="ai-composer__error">{attachError}</p>}
        <div className="ai-composer__bar">
          <div className="ai-composer__tools">
            <button type="button" className="ai-composer__tool" title="Attach image (PNG/JPG)" onClick={() => imageInputRef.current?.click()}>
              <ImageIcon size={12} strokeWidth={1.5} />
            </button>
            <button type="button" className="ai-composer__tool" title="Attach a file" onClick={() => fileInputRef.current?.click()}>
              <Paperclip size={12} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="ai-composer__tool"
              title="Clear the message and attachments"
              onClick={() => {
                setDraft('');
                setAttachments([]);
                setAttachError('');
                inputRef.current?.focus();
              }}
            >
              <Trash2 size={12} strokeWidth={1.5} />
            </button>
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => {
                attach(event.target.files, 'image');
                event.target.value = '';
              }}
            />
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                attach(event.target.files, 'any');
                event.target.value = '';
              }}
            />
          </div>
          <div className="ai-composer__right">
            <select
              aria-label="Chat mode"
              className="explorer-ai__model-pill"
              value={mode}
              onChange={(event) => setMode(event.target.value === 'goal' ? 'goal' : event.target.value === 'ask' ? 'ask' : 'normal')}
            >
              <option value="ask">Ask</option>
              <option value="normal">Normal</option>
              <option value="goal">Goal</option>
            </select>
            {chatModel.model && (
              <span className="ai-composer__ctx ai-ctx" title="Context usage — a new chat starts empty">
                <CtxRing pct={0} />
                0%
              </span>
            )}
            <button
              type="button"
              className="explorer-ai__model-pill"
              title={`Change provider or model — ${chatModel.label}${chatModel.effort ? ` · effort ${chatModel.effort}` : ''}`}
              onClick={() => setModelOpen(true)}
            >
              <span className={`explorer-ai__model-dot explorer-ai__model-dot--${chatModel.provider ? providerStatus(chatModel.provider) : 'warn'}`} />
              <span className="explorer-ai__model-pill-name">{chatModel.model || chatModel.label}</span>
              {chatModel.effort && <span className="explorer-ai__model-pill-effort">{chatModel.effort}</span>}
              <ChevronDown size={11} strokeWidth={1.75} />
            </button>
            <button type="button" className="ai-composer__send" aria-label="Start chat" title="Start chat (Enter)" disabled={!canSend} onClick={start}>
              <ArrowRight size={14} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
      {modelOpen && (
        <ModelPickerDialog
          providers={chatModel.pickerProviders}
          onRescan={() => void chatModel.rescan()}
          scanning={chatModel.scanning}
          activeId={chatModel.provider?.id ?? ''}
          activeModel={chatModel.model}
          onClose={() => setModelOpen(false)}
          onEffort={chatModel.setEffort}
          onPick={(providerId, modelName) => {
            chatModel.pick(providerId, modelName);
            setModelOpen(false);
          }}
        />
      )}
    </>
  );
}
