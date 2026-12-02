import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { Check, ChevronDown, ChevronRight, Clapperboard, Film, Plus, Save } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { readBinaryFile, writeWorktreeBinary } from '../../lib/tauriClient';
import { nameSlug } from '../../lib/ownedFiles';
import {
  mediaPath, MOVIE_EXT, newMovie, newShot, shotPrompt, STEPS,
  type MediaKind, type MovieProject, type Reference, type Shot, type StepId,
} from './movie';
import { isMoviePath, movieFiles, moviePathFor, readMovie, registerMovieEditor, saveMovie, saveMovieTimeline } from './movieStore';
import './MovieScreen.css';

const basename = (path: string) => path.split('/').pop() ?? path;
const uid = () => crypto.randomUUID();
const fileToBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

function Button({ children, primary, ...props }: ComponentProps<'button'> & { primary?: boolean }) {
  return <button type="button" className={primary ? 'mv-button mv-button--primary' : 'mv-button'} {...props}>{children}</button>;
}

function Field({ label, value, onChange, rows, placeholder, disabled }: {
  label: string; value: string; onChange: (value: string) => void; rows?: number; placeholder?: string; disabled?: boolean;
}) {
  return (
    <label className="mv-field">
      <span>{label}</span>
      {rows ? <textarea rows={rows} value={value} disabled={disabled} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
        : <input value={value} disabled={disabled} placeholder={placeholder} onChange={e => onChange(e.target.value)} />}
    </label>
  );
}

/** Loads only the asset the user asks to preview and releases its object URL when closed. */
function MediaPreview({ path, kind }: { path: string; kind: MediaKind }) {
  const [shown, setShown] = useState(false);
  const [loaded, setLoaded] = useState<{ url: string } | { error: string } | null>(null);
  useEffect(() => {
    if (!shown) return;
    let active = true;
    let url: string | undefined;
    readBinaryFile(path).then(({ data, mime }) => {
      if (!active) return;
      if (!data || !mime?.startsWith(`${kind}/`)) throw new Error('Unsupported or missing media.');
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: mime }));
      setLoaded({ url });
    }).catch(error => { if (active) setLoaded({ error: String(error) }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [shown, path, kind]);

  return (
    <div className="mv-media-preview">
      <Button aria-expanded={shown} onClick={() => { setLoaded(null); setShown(!shown); }}>{shown ? 'Close preview' : 'Preview'} · {basename(path)}</Button>
      {shown && (!loaded ? <p role="status">Loading media…</p> : 'error' in loaded ? <p role="alert">{loaded.error}</p> :
        kind === 'image' ? <img src={loaded.url} alt={basename(path)} />
          : kind === 'video' ? <video src={loaded.url} controls preload="metadata" aria-label={basename(path)} />
            : <audio src={loaded.url} controls preload="metadata" aria-label={basename(path)} />)}
    </div>
  );
}

type ImportMedia = (file: File, kind: MediaKind, attach: (path: string) => void) => Promise<void>;

function AssetPicker({ label, kind, options, onAttach, onImport }: {
  label: string; kind: MediaKind; options: string[]; onAttach: (path: string) => void; onImport: ImportMedia;
}) {
  return (
    <div className="mv-asset-picker">
      <label className="mv-field">
        <span>{label}</span>
        <select value="" onChange={event => { if (event.target.value) onAttach(event.target.value); }}>
          <option value="">Choose workspace file</option>
          {options.filter(path => mediaPath(path, kind)).map(path => <option value={path} key={path}>{path}</option>)}
        </select>
      </label>
      <label className="mv-upload">
        Import {kind}
        <input type="file" aria-label={`Import ${label}`} accept={`${kind}/*`} onChange={e => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (file) void onImport(file, kind, onAttach);
        }} />
      </label>
    </div>
  );
}

export function MovieScreen() {
  const { repository, state, mode } = useRepository();
  const workspace = state?.activePath ?? repository?.localPath;
  return (
    <div className="mv">
      <header className="mv-header">
        <Clapperboard size={24} aria-hidden="true" />
        <div><h2>The Movie</h2><p>Plan, produce and assemble a film or series.</p></div>
      </header>
      {workspace && mode === 'tauri' ? <MovieWorkspace key={workspace} workspace={workspace} />
        : <p className="mv-note">Open a workspace in PIGRY Desktop to create and save a production.</p>}
    </div>
  );
}

function MovieWorkspace({ workspace }: { workspace: string }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<string[] | null>(null);
  const [path, setPath] = useState('');
  const [project, setProject] = useState<MovieProject | null>(null);
  const [step, setStep] = useState<StepId>('story');
  const [shotFocus, setShotFocus] = useState<{ id?: string; revision: number }>({ revision: 0 });
  const [dirty, setDirty] = useState(false);
  const [pending, updatePending] = useState(false);
  const pendingRef = useRef(false);
  const setPending = useCallback((value: boolean) => {
    pendingRef.current = value;
    updatePending(value);
  }, []);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<MovieProject['kind']>('movie');
  const snapshot = useRef({ path, project, dirty });
  useLayoutEffect(() => { snapshot.current = { path, project, dirty }; }, [path, project, dirty]);
  useLayoutEffect(() => registerMovieEditor({
    workspace,
    snapshot: () => ({ ...snapshot.current, pending: pendingRef.current }),
    setPending,
    saved: (savedPath, data) => {
      setEntries(current => [...new Set([...(current ?? []), savedPath])]);
      if (snapshot.current.path === savedPath) {
        snapshot.current = { path: savedPath, project: data, dirty: false };
        setProject(data);
        setDirty(false);
        setMessage('Production updated by the agent.');
      }
    },
    open: (request) => {
      snapshot.current = { path: request.path, project: request.project, dirty: false };
      setEntries(current => [...new Set([...(current ?? []), request.path])]);
      setPath(request.path);
      setProject(request.project);
      setStep(request.step);
      setShotFocus(current => ({ id: request.shot, revision: current.revision + 1 }));
      setDirty(false);
      setError('');
      setMessage('');
    },
  }), [setPending, workspace]);

  useEffect(() => {
    let active = true;
    movieFiles().then(files => { if (active) setEntries(files); },
      err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [workspace, retry]);

  const open = async (next: string) => {
    if (pendingRef.current) return;
    setPending(true); setError(''); setMessage('');
    try {
      setProject(await readMovie(next)); setPath(next); setStep('story'); setShotFocus({ revision: 0 }); setDirty(false);
    } catch (err) { setError(String(err)); }
    finally { setPending(false); }
  };

  const create = async () => {
    if (!title.trim() || !entries || pendingRef.current) return;
    setPending(true); setError(''); setMessage('');
    const next = moviePathFor(title);
    const data = newMovie(title.trim(), kind);
    try {
      await saveMovie(next, data);
      setEntries(previous => [...(previous ?? []), next]);
      setPath(next); setProject(data); setStep('story'); setShotFocus({ revision: 0 }); setTitle(''); setDirty(false);
    } catch (err) { setError(String(err)); }
    finally { setPending(false); }
  };

  const save = async () => {
    if (!project || pendingRef.current) return;
    setPending(true); setError(''); setMessage('');
    try {
      await saveMovie(path, project);
      setDirty(false); setMessage('Production saved.');
    } catch (err) { setError(String(err)); }
    finally { setPending(false); }
  };

  const edit = (patch: Partial<MovieProject>) => {
    const current = snapshot.current.project;
    if (!current || pendingRef.current) return;
    snapshot.current = { path, project: { ...current, ...patch }, dirty: true };
    setProject(snapshot.current.project);
    setDirty(true); setMessage('');
  };

  const importMedia: ImportMedia = async (file, mediaKind, attach) => {
    if (pendingRef.current) return;
    setError(''); setMessage('');
    if (!mediaPath(file.name, mediaKind)) { setError(`Choose a supported ${mediaKind} file.`); return; }
    if (!file.size || file.size > 20_000_000) { setError('Imports must be between 1 byte and 20 MB.'); return; }
    const destination = `${path}.assets/${uid()}-${nameSlug(file.name)}.${file.name.split('.').pop()?.toLowerCase()}`;
    setPending(true);
    try {
      const data = await fileToBase64(file);
      if (!stageRef.current?.isConnected) return;
      await writeWorktreeBinary(destination, data);
      setEntries(previous => [...(previous ?? []), destination]);
      setPending(false);
      attach(destination);
    } catch (err) { setError(String(err)); }
    finally { setPending(false); }
  };

  const copy = async (prompt: string) => {
    setError('');
    try { await navigator.clipboard.writeText(prompt); setMessage('Prompt copied.'); }
    catch (err) { setError(`Could not copy the prompt. ${String(err)}`); }
  };

  const handoff = async (shots: Shot[], roughCut: boolean) => {
    if (!project || pendingRef.current) return;
    setPending(true); setError(''); setMessage('');
    try {
      if (dirty) {
        await saveMovie(path, project);
        setDirty(false);
      }
      if (!stageRef.current?.isConnected) return;
      await saveMovieTimeline(project, shots, roughCut, true);
    } catch (err) { setError(String(err)); }
    finally { setPending(false); }
  };

  const projects = entries?.filter(isMoviePath).sort() ?? [];
  const activeStep = STEPS.find(item => item.id === step)!;
  const nextStep = STEPS[STEPS.findIndex(item => item.id === step) + 1];

  return (
    <>
      <div className="mv-bar">
        <label className="mv-field"><span>Production</span>
          <select value={path} disabled={pending || dirty || !entries} onChange={e => {
            if (e.target.value) void open(e.target.value);
            else { setPath(''); setProject(null); setMessage(''); setError(''); }
          }}>
            <option value="">New production</option>
            {projects.map(file => <option key={file} value={file}>{file === path ? project?.title : basename(file).replace(MOVIE_EXT, '')}</option>)}
          </select>
        </label>
        <Button disabled={pending} onClick={() => { setError(''); setRetry(value => value + 1); }}>Refresh files</Button>
        {project && <><span className="mv-note">{dirty ? 'Unsaved changes' : project.kind === 'movie' ? 'Movie' : 'Series'}</span>
          <Button primary disabled={pending || !dirty} onClick={() => void save()}><Save size={14} /> Save production</Button></>}
      </div>
      {error && <p className="mv-error" role="alert">{error}</p>}
      {message && <p className="mv-note" role="status">{message}</p>}
      {!entries ? (error ? <Button onClick={() => { setError(''); setRetry(value => value + 1); }}>Try again</Button>
        : <p role="status">Loading productions…</p>) : !project ? (
        <form className="mv-create" onSubmit={e => { e.preventDefault(); void create(); }}>
          <h3>Create a production</h3>
          <Field label="Title" value={title} onChange={setTitle} disabled={pending} />
          <label className="mv-field"><span>Format</span><select value={kind} disabled={pending} onChange={e => setKind(e.target.value === 'series' ? 'series' : 'movie')}>
            <option value="movie">Movie</option><option value="series">Series</option>
          </select></label>
          <Button type="submit" primary disabled={pending || !title.trim()}><Plus size={14} /> Create production</Button>
        </form>
      ) : (
        <div className="mv-workspace" ref={stageRef}>
          <nav className="mv-steps" aria-label="Production workflow">
            {STEPS.map((item, index) => (
              <button type="button" key={item.id} aria-current={step === item.id ? 'step' : undefined} disabled={pending}
                onClick={() => { setStep(item.id); setMessage(''); setError(''); }}>
                <span className="mv-step-marker">{project.reviewed.includes(item.id) ? <Check size={15} aria-label="Reviewed" /> : index + 1}</span>
                {item.label}
              </button>
            ))}
          </nav>
          <fieldset className="mv-stage" disabled={pending}>
            <legend>{activeStep.label}</legend>
            <p className="mv-note">{activeStep.hint}</p>
            {step === 'story' && <Story project={project} edit={edit} />}
            {step === 'visual' && <References project={project} edit={edit} entries={entries} onImport={importMedia} />}
            {step === 'script' && <Field label="Script" rows={5} value={project.script} onChange={script => edit({ script })} />}
            {(step === 'script' || step === 'frames' || step === 'motion' || step === 'sound') && (
              <Shots key={`${step}:${shotFocus.revision}`} focusShot={shotFocus.id} step={step} project={project} edit={edit} entries={entries} onImport={importMedia} copy={copy} />
            )}
            {(step === 'frames' || step === 'post') && <Handoff project={project} edit={edit} roughCut={step === 'post'} onOpen={handoff} />}
            <div className="mv-step-footer">
              <label><input type="checkbox" checked={project.reviewed.includes(step)} onChange={e => edit({
                reviewed: e.target.checked ? [...project.reviewed, step] : project.reviewed.filter(item => item !== step),
              })} /> Mark reviewed</label>
              {nextStep && <Button onClick={() => { setStep(nextStep.id); setMessage(''); }}>Next: {nextStep.label}<ChevronRight size={14} /></Button>}
            </div>
          </fieldset>
        </div>
      )}
    </>
  );
}

type EditorProps = { project: MovieProject; edit: (patch: Partial<MovieProject>) => void };

function Story({ project, edit }: EditorProps) {
  return (
    <>
      <Field label="Production title" value={project.title} onChange={title => edit({ title })} />
      <Field label="Logline" rows={2} value={project.logline} onChange={logline => edit({ logline })} />
      <Field label={project.kind === 'series' ? 'Season arc / treatment' : 'Treatment'} rows={4} value={project.treatment} onChange={treatment => edit({ treatment })} />
      <Field label="Art direction" rows={3} value={project.art} onChange={art => edit({ art })}
        placeholder="Visual style, palette, lighting, lens and atmosphere" />
      {project.kind === 'movie' ? (
        <div className="mv-fields">
          <Field label="Act I · Setup" rows={3} value={project.actOne} onChange={actOne => edit({ actOne })} />
          <Field label="Act II · Conflict" rows={3} value={project.actTwo} onChange={actTwo => edit({ actTwo })} />
          <Field label="Act III · Resolution" rows={3} value={project.actThree} onChange={actThree => edit({ actThree })} />
        </div>
      ) : (
        <>
          <div className="mv-subhead"><h3>Episode breakdown</h3>
            <Button onClick={() => edit({ episodes: [...project.episodes, { id: uid(), title: `Episode ${project.episodes.length + 1}`, arc: '', hook: '', cliffhanger: '' }] })}><Plus size={14} /> Add episode</Button>
          </div>
          {project.episodes.map(episode => {
            const change = (patch: Partial<typeof episode>) => edit({ episodes: project.episodes.map(item => item.id === episode.id ? { ...item, ...patch } : item) });
            return (
              <div className="mv-card" key={episode.id}>
                <Field label="Episode title" value={episode.title} onChange={title => change({ title })} />
                <Field label="Episode arc & character development" rows={2} value={episode.arc} onChange={arc => change({ arc })} />
                <div className="mv-fields">
                  <Field label="Opening hook" value={episode.hook} onChange={hook => change({ hook })} />
                  <Field label="Ending & cliffhanger" value={episode.cliffhanger} onChange={cliffhanger => change({ cliffhanger })} />
                </div>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

function References({ project, edit, entries, onImport }: EditorProps & { entries: string[]; onImport: ImportMedia }) {
  const add = (kind: Reference['kind']) => edit({
    references: [...project.references, { id: uid(), name: '', notes: '', kind, images: [], locked: false }],
  });
  return (
    <>
      <div className="mv-subhead"><h3>Reference library</h3>
        <Button onClick={() => add('character')}><Plus size={14} /> Add character</Button>
        <Button onClick={() => add('environment')}><Plus size={14} /> Add environment</Button>
      </div>
      {project.references.length === 0 && <p className="mv-note">Add character sheets and establishing images to share across scenes and episodes.</p>}
      {project.references.map(ref => {
        const change = (patch: Partial<Reference>) => edit({ references: project.references.map(item => item.id === ref.id ? { ...item, ...patch } : item) });
        return (
          <div className="mv-card" key={ref.id}>
            <div className="mv-subhead"><h4>{ref.kind === 'character' ? 'Character sheet' : 'Environment sheet'}</h4>
              <label><input type="checkbox" checked={ref.locked} disabled={!ref.locked && (!ref.name.trim() || !ref.images.length)}
                onChange={e => change({ locked: e.target.checked })} /> Lock reference</label>
            </div>
            <Field label="Name" value={ref.name} disabled={ref.locked} onChange={name => change({ name })} />
            <Field label={ref.kind === 'character' ? 'Appearance, wardrobe & expressions' : 'Location, lighting & camera angles'} rows={3}
              disabled={ref.locked} value={ref.notes} onChange={notes => change({ notes })} />
            {!ref.locked && <AssetPicker label="Reference image" kind="image" options={entries} onImport={onImport}
              onAttach={image => { if (!ref.images.includes(image)) change({ images: [...ref.images, image] }); }} />}
            {ref.images.map(image => (
              <div key={image} className="mv-media-line">
                <MediaPreview path={image} kind="image" />
                {!ref.locked && <Button aria-label={`Detach ${basename(image)}`} onClick={() => change({ images: ref.images.filter(item => item !== image) })}>Detach</Button>}
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

type ShotStep = 'script' | 'frames' | 'motion' | 'sound';
type ShotMediaProps = { entries: string[]; onImport: ImportMedia };

function Shots({ step, project, edit, entries, onImport, copy, focusShot }: EditorProps & ShotMediaProps & {
  step: ShotStep; copy: (prompt: string) => Promise<void>; focusShot?: string;
}) {
  const [open, setOpen] = useState(focusShot ?? '');
  const [episode, setEpisode] = useState(() => project.shots.find(shot => shot.id === focusShot)?.episode ?? project.episodes[0]?.id ?? '');
  const currentEpisode = project.episodes.some(item => item.id === episode) ? episode : project.episodes[0]?.id ?? '';
  const shots = project.kind === 'series' ? project.shots.filter(shot => shot.episode === currentEpisode) : project.shots;

  const move = (index: number, by: number) => {
    const first = project.shots.indexOf(shots[index]);
    const second = project.shots.indexOf(shots[index + by]);
    const next = [...project.shots];
    [next[first], next[second]] = [next[second], next[first]];
    edit({ shots: next });
  };

  return (
    <>
      <div className="mv-subhead"><h3>Shot list <span className="mv-note">{shots.length} shots · {shots.reduce((seconds, shot) => seconds + shot.seconds, 0)}s</span></h3>
        {project.kind === 'series' && (
          <label className="mv-field"><span>Episode</span><select value={currentEpisode} onChange={e => setEpisode(e.target.value)}>
            {project.episodes.length === 0 && <option value="">Add an episode in Story Bible</option>}
            {project.episodes.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
        )}
        {step === 'script' && <Button disabled={project.kind === 'series' && !currentEpisode} onClick={() => {
          const shot = newShot(currentEpisode);
          edit({ shots: [...project.shots, shot] }); setOpen(shot.id);
        }}><Plus size={14} /> Add shot</Button>}
      </div>
      {shots.length === 0 && <p className="mv-note">Add shots in Script &amp; Shot List to continue.</p>}
      {shots.map((shot, index) => {
        const shown = open === shot.id;
        const Chevron = shown ? ChevronDown : ChevronRight;
        const change = (patch: Partial<Shot>) => edit({ shots: project.shots.map(item => item.id === shot.id ? { ...item, ...patch } : item) });
        return (
          <article className="mv-shot" key={shot.id}>
            <button type="button" className="mv-shot-toggle" aria-expanded={shown} onClick={() => setOpen(shown ? '' : shot.id)}>
              <Chevron size={15} aria-hidden="true" />
              <strong>Shot {index + 1}</strong>
              <span>{shot.scene || shot.action || 'Untitled shot'}</span>
              <small>{shot.seconds}s{shot.approved && step === 'frames' ? ' · Approved' : ''}</small>
            </button>
            {shown && (
              <div className="mv-card mv-shot-body">
                {step === 'script' && (
                  <>
                    <div className="mv-fields">
                      <Field label="Scene" value={shot.scene} onChange={scene => change({ scene })} />
                      <Field label="Camera & framing" value={shot.camera} onChange={camera => change({ camera })} />
                      <label className="mv-field"><span>Duration (seconds)</span>
                        <input type="number" min={1} max={60} step={1} value={shot.seconds}
                          onChange={e => { if (e.currentTarget.validity.valid && e.target.value) change({ seconds: Number(e.target.value) }); }} />
                      </label>
                    </div>
                    <Field label="On-screen action" rows={2} value={shot.action} onChange={action => change({ action })} />
                    <Field label="Dialogue" rows={2} value={shot.dialogue} onChange={dialogue => change({ dialogue })} />
                    <Field label="Sound cues / effects" rows={2} value={shot.effects} onChange={effects => change({ effects })} />
                    {project.references.length > 0 && (
                      <fieldset className="mv-reference-links"><legend>Visual references</legend>
                        {project.references.map(ref => (
                          <label key={ref.id}><input type="checkbox" checked={shot.references.includes(ref.id)}
                            onChange={e => change({ references: e.target.checked ? [...shot.references, ref.id] : shot.references.filter(id => id !== ref.id) })} />
                            {' '}{ref.name || ref.kind}{ref.locked ? '' : ' (draft)'}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    <div className="mv-subhead">
                      <Button disabled={index === 0} onClick={() => move(index, -1)}>Move shot up</Button>
                      <Button disabled={index === shots.length - 1} onClick={() => move(index, 1)}>Move shot down</Button>
                      <Button onClick={() => edit({ shots: project.shots.filter(item => item.id !== shot.id) })}>Remove shot</Button>
                    </div>
                  </>
                )}
                {step === 'frames' && (
                  <>
                    <Button onClick={() => void copy(shotPrompt(project, shot, false))}>Copy keyframe prompt</Button>
                    <ShotAsset label="Keyframe" kind="image" path={shot.keyframe} entries={entries} onImport={onImport}
                      change={keyframe => change({ keyframe, approved: false })} />
                    <label><input type="checkbox" checked={shot.approved} disabled={!shot.keyframe}
                      onChange={e => change({ approved: e.target.checked })} /> Approve keyframe</label>
                    <ShotAsset label="Guide dialogue" kind="audio" path={shot.voice} entries={entries} onImport={onImport}
                      change={voice => change({ voice })} />
                  </>
                )}
                {step === 'motion' && (
                  <>
                    <Field label="Motion direction" rows={2} value={shot.motion} onChange={motion => change({ motion })} />
                    <div className="mv-subhead">
                      <Button disabled={!shot.approved || !shot.keyframe} onClick={() => void copy(shotPrompt(project, shot, true))}>Copy motion prompt</Button>
                      {!shot.approved && <span className="mv-note">Approve a keyframe to prepare the motion prompt.</span>}
                    </div>
                    <AssetPicker label="Video take" kind="video" options={entries} onImport={onImport}
                      onAttach={take => { if (!shot.takes.includes(take)) change({ takes: [...shot.takes, take], selectedTake: shot.selectedTake || take }); }} />
                    {shot.takes.map(take => (
                      <div className="mv-media-line" key={take}>
                        <label><input type="radio" name={`take-${shot.id}`} checked={shot.selectedTake === take}
                          onChange={() => change({ selectedTake: take })} /> Use take</label>
                        <MediaPreview path={take} kind="video" />
                        <Button aria-label={`Detach ${basename(take)}`} onClick={() => {
                          const takes = shot.takes.filter(item => item !== take);
                          change({ takes, selectedTake: shot.selectedTake === take ? takes[0] ?? '' : shot.selectedTake });
                        }}>Detach</Button>
                      </div>
                    ))}
                  </>
                )}
                {step === 'sound' && (
                  <>
                    {shot.dialogue && <p className="mv-note">Dialogue · {shot.dialogue}</p>}
                    {shot.effects && <p className="mv-note">Sound cues · {shot.effects}</p>}
                    <ShotAsset label="Voice / guide dialogue" kind="audio" path={shot.voice} entries={entries} onImport={onImport} change={voice => change({ voice })} />
                    <ShotAsset label="Lip-sync clip with dialogue" kind="video" path={shot.lipSync} entries={entries} onImport={onImport} change={lipSync => change({ lipSync })} />
                    <ShotAsset label="SFX / Foley" kind="audio" path={shot.sfx} entries={entries} onImport={onImport} change={sfx => change({ sfx })} />
                    <ShotAsset label="Score / music" kind="audio" path={shot.music} entries={entries} onImport={onImport} change={music => change({ music })} />
                  </>
                )}
              </div>
            )}
          </article>
        );
      })}
    </>
  );
}

function ShotAsset({ label, kind, path, entries, onImport, change }: ShotMediaProps & {
  label: string; kind: MediaKind; path: string; change: (path: string) => void;
}) {
  return (
    <div className="mv-media-field">
      <AssetPicker label={label} kind={kind} options={entries} onImport={onImport} onAttach={change} />
      {path && <div className="mv-media-line">
        <MediaPreview key={path} path={path} kind={kind} />
        <Button aria-label={`Detach ${label}`} onClick={() => change('')}>Detach</Button>
      </div>}
    </div>
  );
}

function Handoff({ project, edit, roughCut, onOpen }: EditorProps & {
  roughCut: boolean; onOpen: (shots: Shot[], roughCut: boolean) => Promise<void>;
}) {
  const [scope, setScope] = useState('');
  const options = project.kind === 'series'
    ? project.episodes.map(({ id, title }) => ({ value: id, label: title }))
    : [...new Set(project.shots.map(shot => shot.scene.trim()).filter(Boolean))].map(scene => ({ value: scene, label: scene }));
  const selected = options.some(option => option.value === scope) ? scope : '';
  const shots = selected ? project.shots.filter(shot => project.kind === 'series' ? shot.episode === selected : shot.scene.trim() === selected) : project.shots;
  const placeholders = shots.filter(shot => !((roughCut && (shot.lipSync || shot.takes.includes(shot.selectedTake))) || (shot.approved && shot.keyframe))).length;
  return (
    <div className="mv-card">
      <h3>{roughCut ? 'Rough cut & delivery' : 'Animatic'}</h3>
      {roughCut && (
        <>
          <Field label="Edit, grade & upscale notes" rows={4} value={project.postNotes} onChange={postNotes => edit({ postNotes })}
            placeholder="Trim artifacts, match color and lighting, record export checks and grain settings." />
          <label className="mv-field"><span>Delivery resolution</span>
            <select value={project.delivery} onChange={e => edit({ delivery: e.target.value === '4K' ? '4K' : '1080p' })}>
              <option>1080p</option><option>4K</option>
            </select>
          </label>
        </>
      )}
      <label className="mv-field"><span>Timeline scope</span><select value={selected} onChange={e => setScope(e.target.value)}>
        <option value="">All shots</option>
        {options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select></label>
      <p className="mv-note">
        {shots.length} shots · {shots.reduce((total, shot) => total + shot.seconds, 0)}s
        {placeholders > 0 && ` · ${placeholders} will use placeholder cards`}
      </p>
      <Button primary disabled={!shots.length} onClick={() => void onOpen(shots, roughCut)}>
        <Film size={14} /> {roughCut ? 'Open rough cut in Video Editor' : 'Open animatic in Video Editor'}
      </Button>
    </div>
  );
}
