import assert from 'node:assert/strict';
import test from 'node:test';
import { announceChange, onChange } from '../src/lib/storedChange.ts';

test('a listener hears the key it listens for, and only that, until it stops listening', () => {
  const heard = [];
  const stop = onChange('pigry:hooks', () => heard.push('hooks'));
  onChange('pigry:tools', () => heard.push('tools'));

  announceChange('pigry:hooks');
  assert.deepEqual(heard, ['hooks']);

  stop();
  announceChange('pigry:hooks');
  announceChange('pigry:plugins');
  assert.deepEqual(heard, ['hooks']);
});

test('every listener of a key hears it, and a key nobody listens to is announced all the same', () => {
  const heard = [];
  onChange('pigry:agents', () => heard.push('first'));
  onChange('pigry:agents', () => heard.push('second'));

  announceChange('pigry:agents');
  assert.deepEqual(heard, ['first', 'second']);
  assert.doesNotThrow(() => announceChange('pigry:nobody'));
});
