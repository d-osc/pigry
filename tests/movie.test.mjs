import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMovieTimeline, mediaPath, newMovie, newShot, parseMovie, shotPrompt } from '../src/extensions/movie/movie.ts';

test('Movie project round-trips series metadata and gives shot prompts only locked references', () => {
  const movie = newMovie('The Last Signal', 'series');
  movie.art = 'Amber lights';
  movie.references = [
    { id: 'a', kind: 'character', name: 'Mira', notes: 'Blue coat', images: ['ref/mira.png'], locked: true },
    { id: 'b', kind: 'environment', name: 'Draft location', notes: '', images: [], locked: false },
  ];
  const shot = { ...newShot('ep-1'), scene: 'Station', references: ['a', 'b'], keyframe: 'stills/station.png', motion: 'Slow push in' };
  movie.shots.push(shot);
  assert.deepEqual(parseMovie(JSON.stringify(movie)), movie);
  assert.match(shotPrompt(movie, shot, false), /Mira.*ref\/mira\.png/);
  assert.doesNotMatch(shotPrompt(movie, shot, false), /Draft location/);
  assert.match(shotPrompt(movie, shot, true), /Slow push in/);
  assert.equal(mediaPath('../stills/station.png', 'image'), false);
  assert.throws(() => parseMovie('{}'), /invalid or unsupported/);
});

test('animatic and rough cut preserve shot timing and build separate audio tracks', () => {
  const shots = [
    { ...newShot(), scene: 'Station', seconds: 5, keyframe: 'stills/a.png', approved: true,
      takes: ['takes/a.webm'], selectedTake: 'takes/a.webm', voice: 'audio/voice.wav', sfx: 'audio/rain.wav' },
    { ...newShot(), scene: 'Street', seconds: 7, keyframe: 'stills/a.png', approved: true,
      lipSync: 'takes/dialogue.mp4', voice: 'audio/voice.wav', music: 'audio/music.wav' },
  ];
  const animatic = buildMovieTimeline('Animatic', shots, false, '4K');
  assert.equal(animatic.width, 1920);
  assert.equal(animatic.assets.filter(asset => asset.path === 'stills/a.png').length, 1);
  assert.deepEqual(animatic.tracks[0].clips.map(clip => [clip.kind, clip.start, clip.duration]), [['image', 0, 5], ['image', 5, 7]]);
  assert.equal(animatic.tracks[3].clips.length, 2);
  assert.deepEqual(animatic.markers.map(marker => marker.label), ['Station', 'Street']);

  const cut = buildMovieTimeline('Rough cut', shots, true, '4K');
  assert.equal(cut.width, 3840);
  assert.deepEqual(cut.tracks[0].clips.map(clip => clip.kind), ['video', 'video']);
  assert.deepEqual(cut.tracks.slice(3).map(track => [track.name, track.clips.length]), [['Dialogue', 1], ['SFX / Foley', 1], ['Music', 1]]);
  assert.throws(() => buildMovieTimeline('Long cut', Array(151).fill(shots[1]), false, '1080p'), /15 minutes/);
});
