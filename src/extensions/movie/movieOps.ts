import { mediaPath, newShot, parseMovie, type MovieProject } from './movie.ts';

const fields = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
};

function patch<T extends object>(previous: T, values: Record<string, unknown>, excluded: string[] = []): T {
  for (const key of Object.keys(values)) {
    if (!Object.prototype.hasOwnProperty.call(previous, key) || excluded.includes(key)) throw new Error(`Unknown or immutable field "${key}".`);
  }
  return { ...previous, ...values };
}

const entities = {
  episode: 'episodes', reference: 'references', shot: 'shots',
} as const;

/** All operations are validated before the result is saved. */
export function editMovie(original: MovieProject, operations: unknown): MovieProject {
  if (!Array.isArray(operations) || !operations.length) throw new Error('Provide one or more edit operations.');
  let movie = structuredClone(original);
  for (const operation of operations) {
    const { op, id, ids, values } = fields(operation);
    if (op === 'set') {
      movie = patch(movie, fields(values), ['version', 'kind', ...Object.values(entities)]);
      continue;
    }
    if (op === 'shot_order') {
      const byId = new Map(movie.shots.map(shot => [shot.id, shot]));
      if (!Array.isArray(ids) || ids.length !== movie.shots.length || new Set(ids).size !== ids.length
        || !ids.every(key => byId.has(key))) throw new Error('shot_order needs every shot ID exactly once.');
      movie.shots = ids.map(key => byId.get(key)!);
      continue;
    }
    const match = typeof op === 'string' && /^(episode|reference|shot)_(set|remove)$/.exec(op);
    if (!match || typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) throw new Error('Invalid operation or entity ID.');
    const kind = match[1] as keyof typeof entities;
    const collection = entities[kind];
    const items = movie[collection];
    const current = items.find(item => item.id === id);
    if (current && 'locked' in current && current.locked) {
      const change = match[2] === 'set' ? fields(values) : {};
      if (Object.keys(change).length !== 1 || change.locked !== false) throw new Error(`Unlock reference "${id}" before changing it.`);
    }
    if (match[2] === 'remove') {
      if (!current) throw new Error(`Unknown ${kind} "${id}".`);
      Object.assign(movie, { [collection]: items.filter(item => item.id !== id) });
      continue;
    }
    const change = { ...fields(values) };
    const defaults = kind === 'shot' ? { ...newShot(), id }
      : kind === 'episode' ? { id, title: '', arc: '', hook: '', cliffhanger: '' }
        : { id, name: '', kind: 'character', notes: '', images: [], locked: false };
    if (kind === 'shot' && 'keyframe' in change && !('approved' in change)
      && (!current || ('keyframe' in current && current.keyframe !== change.keyframe))) {
      change.approved = false;
    }
    const next = patch(current ?? defaults, change, ['id']);
    Object.assign(movie, { [collection]: current ? items.map(item => item.id === id ? next : item) : [...items, next] });
  }
  movie = parseMovie(JSON.stringify(movie));
  if (!movie.title.trim()) throw new Error('The production needs a title.');
  if (movie.kind === 'movie' && movie.episodes.length) throw new Error('Episodes are only available in series.');
  const episodes = new Set(movie.episodes.map(episode => episode.id));
  const references = new Set(movie.references.map(ref => ref.id));
  for (const ref of movie.references) {
    if (ref.locked && (!ref.name.trim() || !ref.images.length)) throw new Error(`Locked reference "${ref.id}" needs a name and image.`);
  }
  for (const shot of movie.shots) {
    if (movie.kind === 'series' ? !episodes.has(shot.episode) : !!shot.episode) throw new Error(`Shot "${shot.id}" has an invalid episode.`);
    if (shot.references.some(id => !references.has(id))) throw new Error(`Shot "${shot.id}" uses an unknown reference.`);
    if (shot.approved && !shot.keyframe) throw new Error(`Shot "${shot.id}" has no keyframe to approve.`);
    if (shot.selectedTake && !shot.takes.includes(shot.selectedTake)) throw new Error(`Shot "${shot.id}" must select an attached take.`);
  }
  return movie;
}

export function movieMedia(project: MovieProject) {
  const image = [...project.references.flatMap(ref => ref.images), ...project.shots.map(shot => shot.keyframe)];
  const video = project.shots.flatMap(shot => [...shot.takes, shot.lipSync]);
  const audio = project.shots.flatMap(shot => [shot.voice, shot.sfx, shot.music]);
  return { image: image.filter(Boolean), video: video.filter(Boolean), audio: audio.filter(Boolean) };
}

export function reviewMovie(project: MovieProject, files: Set<string>): string[] {
  const warnings: string[] = [];
  if (!project.logline.trim()) warnings.push('Story Bible has no logline.');
  if (!project.script.trim()) warnings.push('Script is empty.');
  if (!project.shots.length) warnings.push('Shot list is empty.');
  for (const [kind, paths] of Object.entries(movieMedia(project))) {
    for (const path of new Set(paths)) {
      if (!mediaPath(path, kind as keyof ReturnType<typeof movieMedia>) || !files.has(path)) warnings.push(`Missing or invalid ${kind}: ${path}`);
    }
  }
  for (const shot of project.shots) {
    if (!shot.approved || !shot.keyframe) warnings.push(`Shot ${shot.id}: animatic uses a placeholder.`);
    if (!shot.lipSync && !shot.selectedTake) warnings.push(`Shot ${shot.id}: no selected motion take or lip-sync clip.`);
    if (shot.dialogue.trim() && !shot.voice && !shot.lipSync && !shot.selectedTake) warnings.push(`Shot ${shot.id}: dialogue has no attached recording.`);
  }
  return warnings;
}
