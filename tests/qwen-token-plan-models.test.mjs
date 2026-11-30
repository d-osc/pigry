import test from 'node:test';
import assert from 'node:assert/strict';
import { KNOWN_MODEL_IDS, effortPayloadFragment, isChatModel, matchModelSpec } from '../src/lib/aiProviders.ts';

const CHAT_MODELS = [
  'qwen4-max', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus', 'qwen3.7-max', 'qwen3.6-flash',
  'deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017', 'deepseek-v4-pro', 'deepseek-v4-pro-0813', 'deepseek-v4-flash-0731',
  'glm-5.3', 'glm-5.2',
];

test('every Qwen Cloud Token Plan chat model is known, with a 1M context', () => {
  for (const id of CHAT_MODELS) {
    assert.ok(KNOWN_MODEL_IDS.includes(id), `${id} is offered in Add model`);
    assert.equal(matchModelSpec(id)?.contextWindow, 1_000_000, `${id} context window`);
  }
});

test('limits, inputs and effort levels match the Token Plan', () => {
  const qwen4 = matchModelSpec('qwen4-max');
  assert.equal(qwen4.maxOutputTokens, 262_144);
  assert.deepEqual(qwen4.inputTypes, ['text', 'image']);
  assert.deepEqual(qwen4.reasoningLevels, ['none', 'low', 'high', 'xhigh']);
  assert.deepEqual(effortPayloadFragment('xhigh', qwen4.reasoningMapping), { reasoning_effort: 'xhigh' });

  assert.deepEqual(matchModelSpec('qwen3.8-flash').reasoningLevels, ['low', 'medium', 'xhigh']);
  assert.equal(matchModelSpec('qwen3.8-max').maxOutputTokens, 131_072);

  // the 3.7 / 3.6 models switch thinking on and off instead of taking an effort
  const plus = matchModelSpec('qwen3.7-plus');
  assert.equal(plus.maxOutputTokens, 65_536);
  assert.deepEqual(effortPayloadFragment('low', plus.reasoningMapping), { enable_thinking: false });
  assert.deepEqual(matchModelSpec('qwen3.7-max').inputTypes, ['text']);

  const flash = matchModelSpec('deepseek-v4.1-flash-1017');
  assert.deepEqual(flash.inputTypes, ['text', 'image']);
  assert.deepEqual(flash.reasoningLevels, ['low', 'high', 'max']);
  assert.deepEqual(matchModelSpec('deepseek-v4-pro-0813').reasoningLevels, ['high', 'max']);
  assert.equal(matchModelSpec('deepseek-v4-flash-0731').maxOutputTokens, 384_000);
});

test('"auto" is the Qwen Cloud router: known as a plain chat model, but only under its bare id', () => {
  const auto = matchModelSpec('auto');
  assert.deepEqual(auto, { inputTypes: ['text'] });
  assert.equal(auto.reasoningLevels, undefined, 'auto takes no thinking budget');
  assert.equal(matchModelSpec('openrouter/auto'), null, "another provider's auto is left alone");
  assert.equal(isChatModel({ name: 'auto' }), true);
});

test('image, video and speech models are known but never offered for chat', () => {
  const MEDIA = {
    'qwen-image-3.0-pro': 'image-generation', 'wan2.7-image': 'image-generation', 'wan2.7-image-pro': 'image-generation',
    'wan3.0-video': 'video-generation', 'happyhorse-1.1-t2v': 'video-generation', 'happyhorse-1.1-i2v': 'video-generation', 'happyhorse-1.1-r2v': 'video-generation',
    'qwen-audio-3.0-asr-flash': 'speech-recognition', 'qwen-audio-3.0-realtime-plus': 'realtime-voice', 'qwen-audio-3.0-tts-plus': 'text-to-speech',
  };
  for (const [id, capability] of Object.entries(MEDIA)) {
    assert.ok(KNOWN_MODEL_IDS.includes(id), `${id} is offered in Add model`);
    assert.deepEqual(matchModelSpec(id).capabilities, [capability]);
    assert.equal(isChatModel({ name: id }), false, `${id} stays out of the chat pickers`);
  }
  // chat models stay pickable; a capability set by hand on an unknown model counts too
  assert.equal(isChatModel({ name: 'qwen3.8-max' }), true);
  assert.equal(isChatModel({ name: 'my-own-model' }), true);
  assert.equal(isChatModel({ name: 'my-own-model', capabilities: ['image-generation'] }), false);
});
