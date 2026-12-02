import type { ToolSpec } from '../../lib/agentTools';
import { isMenuEnabled } from '../../lib/builtinExtensions';
import { mediaPath, newMovie, shotPrompt, STEPS, type MediaKind } from './movie';
import { editMovie, movieMedia, reviewMovie } from './movieOps';
import {
  currentMovie, isMoviePath, movieFiles, moviePathFor, notifyMovieSaved, readMovie, saveMovie,
  saveMovieTimeline, showMovie, withMovieEditor,
} from './movieStore';

const pathInput = { type: 'string', description: 'Production path from movie_list. Omit to use the production open in The Movie.' };
const stepInput = { type: 'string', enum: STEPS.map(step => step.id) };
const pathOf = (input: Record<string, unknown>) => {
  const path = String(input.path ?? currentMovie()?.path ?? '').trim();
  if (!isMoviePath(path)) throw new Error('Open a production or use a path from movie_list.');
  return path;
};
const stepOf = (value: unknown) => {
  const step = STEPS.find(item => item.id === (value ?? 'story'));
  if (!step) throw new Error('Unknown production step.');
  return step.id;
};

function tool(
  name: string, description: string, properties: Record<string, unknown>,
  run: (input: Record<string, unknown>) => Promise<string>, required: string[] = [],
): ToolSpec {
  return {
    id: name, name, description, input_schema: { type: 'object', properties, required },
    run: async input => {
      if (!isMenuEnabled('the-movie')) return 'error: Enable The Movie in Settings first.';
      try { return await run(input); }
      catch (error) { return `error: ${error instanceof Error ? error.message : String(error)}`; }
    },
  };
}

export const MOVIE_TOOLS = [
  tool('movie_list', 'List saved productions and the currently open production.', {}, async () => {
    const current = currentMovie();
    const paths = (await movieFiles()).filter(isMoviePath);
    return JSON.stringify({ open: current?.path || null, unsaved: current?.dirty ?? false, productions: paths });
  }),
  tool('movie_read', 'Read a production and its IDs, including any unsaved changes visible in The Movie.', { path: pathInput }, async input => {
    const path = pathOf(input);
    const project = await readMovie(path);
    return JSON.stringify({ path, unsaved: currentMovie()?.path === path && currentMovie()?.dirty, project });
  }),
  tool('movie_create', 'Save a new film or series production and open its Story Bible.', {
    title: { type: 'string' }, kind: { type: 'string', enum: ['movie', 'series'] },
  }, input => withMovieEditor(async verifyWorkspace => {
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || (input.kind !== 'movie' && input.kind !== 'series')) throw new Error('Provide a title and movie or series format.');
    const path = moviePathFor(title);
    const project = newMovie(title, input.kind);
    await verifyWorkspace();
    await saveMovie(path, project);
    showMovie({ path, project, step: 'story', workspace: await verifyWorkspace() });
    return `Saved production at ${path}`;
  }), ['title', 'kind']),
  tool('movie_edit', 'Apply production edits atomically. Use movie_read for IDs. set edits title, logline, treatment, art, actOne, actTwo, actThree, script, postNotes, delivery and reviewed. episode_set edits title, arc, hook and cliffhanger. reference_set edits name, kind, notes, images and locked. shot_set edits episode, scene, seconds, action, camera, dialogue, effects, references, keyframe, approved, motion, takes, selectedTake, voice, lipSync, sfx and music. Each *_set updates or creates the specified ID. Use shot_order to reorder all shot IDs and *_remove to remove an item. Asset paths must exist in the workspace.',
    { path: pathInput, ops: { type: 'array', items: {
      type: 'object', required: ['op'], properties: {
        op: { type: 'string', enum: ['set', 'episode_set', 'episode_remove', 'reference_set', 'reference_remove', 'shot_set', 'shot_remove', 'shot_order'] },
        id: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } }, values: { type: 'object' },
      },
    } } }, input => withMovieEditor(async verifyWorkspace => {
      const path = pathOf(input);
      const original = await readMovie(path);
      const project = editMovie(original, input.ops);
      const files = new Set(await movieFiles());
      const oldMedia = movieMedia(original);
      const newMedia = movieMedia(project);
      for (const kind of Object.keys(newMedia) as MediaKind[]) {
        const existing = new Set(oldMedia[kind]);
        for (const asset of newMedia[kind]) {
          if (!existing.has(asset) && (!mediaPath(asset, kind) || !files.has(asset))) {
            throw new Error(`Unknown workspace ${kind}: ${asset}`);
          }
        }
      }
      await verifyWorkspace();
      await saveMovie(path, project);
      await verifyWorkspace();
      notifyMovieSaved(path, project);
      return `Updated ${path}. ${project.episodes.length} episodes, ${project.references.length} references, ${project.shots.length} shots.`;
    }), ['ops']),
  tool('movie_save', 'Save the active draft in The Movie. Call only when the user explicitly asks to save their changes.', {},
    () => withMovieEditor(async verifyWorkspace => {
      const current = currentMovie();
      if (!current?.path || !current.project) throw new Error('Open a production first.');
      if (!current.dirty) return 'The production is already saved.';
      await verifyWorkspace();
      await saveMovie(current.path, current.project);
      await verifyWorkspace();
      notifyMovieSaved(current.path, current.project);
      return `Saved ${current.path}.`;
    }, true)),
  tool('movie_open', 'Open a production at a workflow step in The Movie. Optionally expand a shot at script, frames, motion or sound.',
    { path: pathInput, step: stepInput, shot: { type: 'string' } },
    input => withMovieEditor(async verifyWorkspace => {
      const path = pathOf(input);
      const step = stepOf(input.step);
      const project = await readMovie(path);
      const shot = typeof input.shot === 'string' ? input.shot : undefined;
      if (shot && (!['script', 'frames', 'motion', 'sound'].includes(step) || !project.shots.some(item => item.id === shot))) {
        throw new Error('Choose a shot ID from movie_read and a step that displays shots.');
      }
      showMovie({ path, step, shot, project, workspace: await verifyWorkspace() });
      return `Opened ${path} at ${step}.`;
    })),
  tool('movie_media', 'List existing workspace assets that can be attached to references or shots.', {
    kind: { type: 'string', enum: ['image', 'video', 'audio'] }, query: { type: 'string' },
  }, async input => {
    if (input.kind !== 'image' && input.kind !== 'video' && input.kind !== 'audio') throw new Error('Choose image, video or audio.');
    const kind = input.kind;
    const query = String(input.query ?? '').toLowerCase();
    const assets = (await movieFiles()).filter(file => mediaPath(file, kind) && file.toLowerCase().includes(query));
    return JSON.stringify({ total: assets.length, assets: assets.slice(0, 100) });
  }, ['kind']),
  tool('movie_prompt', 'Build the same keyframe or motion prompt as The Movie for a given shot. Motion needs an approved starting frame.', {
    path: pathInput, shot: { type: 'string' }, kind: { type: 'string', enum: ['keyframe', 'motion'] },
  }, async input => {
    const project = await readMovie(pathOf(input));
    const shot = project.shots.find(item => item.id === input.shot);
    if (!shot) throw new Error('Use a shot ID returned by movie_read.');
    if (input.kind !== 'keyframe' && input.kind !== 'motion') throw new Error('Choose keyframe or motion.');
    if (input.kind === 'motion' && (!shot.approved || !shot.keyframe)) throw new Error('Approve the starting keyframe before generating a motion prompt.');
    return shotPrompt(project, shot, input.kind === 'motion');
  }, ['shot', 'kind']),
  tool('movie_review', 'Check story and shot readiness, missing media, placeholders, motion takes and dialogue recordings.', {
    path: pathInput,
  }, async input => {
    const project = await readMovie(pathOf(input));
    return JSON.stringify({ reviewed: project.reviewed, warnings: reviewMovie(project, new Set(await movieFiles())) });
  }),
  tool('movie_timeline', 'Build an animatic or rough cut as a Video Editor project. Optionally open it. Scope is a scene name for a movie or an episode ID for a series. Omit scope for all shots.', {
    path: pathInput, kind: { type: 'string', enum: ['animatic', 'rough_cut'] },
    scope: { type: 'string' }, open: { type: 'boolean' },
  }, input => withMovieEditor(async verifyWorkspace => {
    if (input.kind !== 'animatic' && input.kind !== 'rough_cut') throw new Error('Choose animatic or rough_cut.');
    const project = await readMovie(pathOf(input));
    const scope = String(input.scope ?? '').trim();
    const shots = scope ? project.shots.filter(shot => (
      project.kind === 'series' ? shot.episode === scope : shot.scene.trim() === scope
    )) : project.shots;
    const path = await saveMovieTimeline(project, shots, input.kind === 'rough_cut', input.open === true, verifyWorkspace);
    return `Saved ${shots.length}-shot timeline at ${path}. Use video_read and video_preview to review it.`;
  }), ['kind']),
];
