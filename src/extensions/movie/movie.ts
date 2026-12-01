import { applyOps, emptyProject, MAX_DURATION, type Op } from '../videoeditor/video.ts';

export const MOVIE_DIR = '.pigry/movies/user/';
export const MOVIE_EXT = '.movie.json';

export const STEPS = [
  { id: 'story', label: 'Story Bible', hint: 'Define the story and art direction before making visual assets.' },
  { id: 'visual', label: 'Visual Identity', hint: 'Lock character, wardrobe and environment references for continuity across shots.' },
  { id: 'script', label: 'Script & Shot List', hint: 'Break scenes into short shots. Aim for 5–8 seconds and use shot / reverse shot for dialogue.' },
  { id: 'frames', label: 'Keyframes & Animatic', hint: 'Review stills against the locked references, then check the pacing with guide dialogue.' },
  { id: 'motion', label: 'Motion & Takes', hint: 'Use an approved keyframe as input and describe movement and camera direction. Compare takes before choosing one.' },
  { id: 'sound', label: 'Voice & Sound', hint: 'Track dialogue, lip-sync versions, effects and music separately.' },
  { id: 'post', label: 'Post-production', hint: 'Assemble the rough cut, review pacing and continuity, then prepare grade and delivery.' },
] as const;
export type StepId = typeof STEPS[number]['id'];

export interface Episode { id: string; title: string; arc: string; hook: string; cliffhanger: string }
export interface Reference { id: string; name: string; kind: 'character' | 'environment'; notes: string; images: string[]; locked: boolean }
export interface Shot {
  id: string; episode: string; scene: string; seconds: number; action: string; camera: string; dialogue: string;
  effects: string; references: string[]; keyframe: string; approved: boolean; motion: string;
  takes: string[]; selectedTake: string; voice: string; lipSync: string; sfx: string; music: string;
}
export interface MovieProject {
  version: 1; title: string; kind: 'movie' | 'series'; logline: string; treatment: string; art: string;
  actOne: string; actTwo: string; actThree: string; episodes: Episode[]; references: Reference[]; script: string;
  shots: Shot[]; postNotes: string; delivery: '1080p' | '4K'; reviewed: StepId[];
}

export function newMovie(title: string, kind: MovieProject['kind']): MovieProject {
  return {
    version: 1, title, kind, logline: '', treatment: '', art: '', actOne: '', actTwo: '', actThree: '',
    episodes: [], references: [], script: '', shots: [], postNotes: '', delivery: '1080p', reviewed: [],
  };
}

export function newShot(episode = ''): Shot {
  return {
    id: crypto.randomUUID(), episode, scene: '', seconds: 6, action: '', camera: '', dialogue: '', effects: '',
    references: [], keyframe: '', approved: false, motion: '', takes: [], selectedTake: '',
    voice: '', lipSync: '', sfx: '', music: '',
  };
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const fields = (value: Record<string, unknown>, keys: string[]) => keys.every(key => typeof value[key] === 'string');

export function parseMovie(text: string): MovieProject {
  const value: unknown = JSON.parse(text);
  if (!object(value) || value.version !== 1 || !fields(value, ['title', 'logline', 'treatment', 'art', 'actOne', 'actTwo', 'actThree', 'script', 'postNotes'])
    || (value.kind !== 'movie' && value.kind !== 'series') || (value.delivery !== '1080p' && value.delivery !== '4K')
    || !strings(value.reviewed) || !value.reviewed.every(id => STEPS.some(step => step.id === id))
    || !Array.isArray(value.episodes) || !value.episodes.every(ep => object(ep) && fields(ep, ['id', 'title', 'arc', 'hook', 'cliffhanger']))
    || !Array.isArray(value.references) || !value.references.every(ref => object(ref) && fields(ref, ['id', 'name', 'notes'])
      && (ref.kind === 'character' || ref.kind === 'environment') && typeof ref.locked === 'boolean' && strings(ref.images))
    || !Array.isArray(value.shots) || !value.shots.every(shot => object(shot)
      && fields(shot, ['id', 'episode', 'scene', 'action', 'camera', 'dialogue', 'effects', 'keyframe', 'motion', 'selectedTake', 'voice', 'lipSync', 'sfx', 'music'])
      && typeof shot.seconds === 'number' && shot.seconds >= 1 && shot.seconds <= 60 && typeof shot.approved === 'boolean'
      && strings(shot.references) && strings(shot.takes))) throw new Error('The Movie project format is invalid or unsupported.');
  return value as unknown as MovieProject;
}

const EXTENSIONS = {
  image: /\.(png|jpe?g|webp|gif|avif)$/i,
  video: /\.(mp4|webm|mov|m4v|ogv)$/i,
  audio: /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i,
};
export type MediaKind = keyof typeof EXTENSIONS;

export function mediaPath(path: string, kind: MediaKind): boolean {
  const parts = path.split('/');
  return parts.every(part => part && part !== '.' && part !== '..')
    && !/[:\\\x00-\x1f]/.test(path) && EXTENSIONS[kind].test(path);
}

export function shotPrompt(project: MovieProject, shot: Shot, motion: boolean): string {
  if (motion) {
    return [
      `Use this approved starting frame: ${shot.keyframe}`,
      `Duration: ${shot.seconds} seconds.`,
      shot.camera && `Camera: ${shot.camera}.`,
      shot.motion && `Motion: ${shot.motion}.`,
      'Preserve the composition, character identity, costume, and lighting of the starting frame.',
    ].filter(Boolean).join('\n');
  }
  const refs = project.references.filter(ref => ref.locked && shot.references.includes(ref.id));
  return [
    project.art && `Art direction: ${project.art}`,
    `Scene: ${shot.scene || 'Untitled scene'}. ${shot.action}`,
    shot.camera && `Framing and camera: ${shot.camera}`,
    ...refs.map(ref => `${ref.kind} reference: ${ref.name}. ${ref.notes} ${ref.images.join(', ')}`),
  ].filter(Boolean).join('\n');
}

/** Draft a sequence with approved stills or selected takes and separate audio tracks. */
export function buildMovieTimeline(title: string, shots: Shot[], roughCut: boolean, delivery: MovieProject['delivery']) {
  if (!shots.length) throw new Error('Add at least one shot to build a timeline.');
  if (shots.reduce((sum, shot) => sum + shot.seconds, 0) > MAX_DURATION) {
    throw new Error('Video Editor supports up to 15 minutes per timeline. Choose a scene or episode.');
  }
  const tracks = roughCut ? ['Dialogue', 'SFX / Foley', 'Music'] : ['Guide dialogue'];
  const ops: Op[] = tracks.map((name, index) => index === 0
    ? { op: 'track_set', track: 't4', name }
    : { op: 'track_add', kind: 'audio', name });
  const assets = new Map<string, string>();
  let start = 0;
  const add = (path: string, kind: MediaKind, track: string, duration: number, muted = false) => {
    if (!mediaPath(path, kind)) throw new Error(`Invalid ${kind} path: ${path}`);
    let asset = assets.get(path);
    if (!asset) {
      asset = `a${assets.size + 1}`;
      assets.set(path, asset);
      ops.push({ op: 'asset_add', kind, path });
    }
    ops.push({ op: 'clip_add', kind, asset, track, start, duration, muted });
  };
  shots.forEach((shot, index) => {
    const take = roughCut && (shot.lipSync || (shot.takes.includes(shot.selectedTake) && shot.selectedTake));
    if (take) add(take, 'video', 't1', shot.seconds, !!shot.voice && !shot.lipSync);
    else if (shot.approved && shot.keyframe) add(shot.keyframe, 'image', 't1', shot.seconds);
    else ops.push({ op: 'clip_add', kind: 'text', style: 'title', track: 't3', start, duration: shot.seconds,
      text: `Shot ${index + 1}\n${shot.action || shot.scene || 'Awaiting approved media'}`.slice(0, 130) });
    if (shot.voice && (!roughCut || !shot.lipSync)) add(shot.voice, 'audio', 't4', shot.seconds);
    if (roughCut && shot.sfx) add(shot.sfx, 'audio', 't5', shot.seconds);
    if (roughCut && shot.music) add(shot.music, 'audio', 't6', shot.seconds);
    ops.push({ op: 'marker_add', t: start, label: shot.scene || `Shot ${index + 1}` });
    start += shot.seconds;
  });
  const base = emptyProject(title, '16:9');
  const result = applyOps(roughCut && delivery === '4K' ? { ...base, width: 3840, height: 2160 } : base, ops);
  if (result.error) throw new Error(result.error);
  return result.project;
}
