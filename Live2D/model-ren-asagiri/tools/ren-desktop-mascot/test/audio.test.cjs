const assert = require('node:assert/strict');
const test = require('node:test');
const { profile, measureRms, mouthOpening } = require('../ui/lip-sync.cjs');
const { aivisSpeech } = require('../speech.cjs');

test('all three sources use the same RMS gate and separate settings', () => {
  const settings = profile('file', { gain: 20, floor: -40 });
  assert.equal(profile('chat').gain, 7.5);
  assert.equal(profile('mic').gain, 10);
  assert.equal(settings.gain, 20);
  assert.equal(profile('file', { gain: Infinity, floor: -100, release: -1 }).floor, -65);
  assert.equal(profile('file', { gain: Infinity }).gain, 7.5);
  assert.equal(measureRms(Float32Array.of(0.5, -0.5, 0.5, -0.5)), 0.5);
  assert.equal(mouthOpening(0, 0.009, 0.025, settings), 0);
  assert(mouthOpening(0, 0.02, 0.025, settings) > 0);
});

test('attack and release are independent and silence eventually closes the mouth', () => {
  const fast = profile('mic', { attack: 20, release: 50 });
  const slow = profile('mic', { attack: 80, release: 160 });
  assert(mouthOpening(0, 0.1, 0.025, fast) > mouthOpening(0, 0.1, 0.025, slow));
  assert(mouthOpening(0.8, 0, 0.025, fast) < mouthOpening(0.8, 0, 0.025, slow));
  assert(mouthOpening(0, 1, 1, fast) <= 0.95);
  let opening = 0.95;
  for (let frame = 0; frame < 120; frame++) opening = mouthOpening(opening, 0, 1 / 60, slow);
  assert.equal(opening, 0);
});

test('Aivis finds the installed Nise style and applies only the agreed pitch', async () => {
  const wave = Buffer.alloc(48);
  wave.write('RIFF');
  wave.write('WAVE', 8);
  const calls = [];
  const signal = new AbortController().signal;
  const fetcher = async (address, options) => {
    calls.push([new URL(address), options]);
    assert.equal(options.signal, signal);
    assert.equal(options.redirect, 'error');
    if (calls.length === 1) {
      return Response.json([{ speaker_uuid: 'bf56410a-d8e6-430d-a477-f789e16206d3',
        styles: [{ name: 'ノーマル', id: 123456, type: 'talk' }] }]);
    }
    if (calls.length === 2) return Response.json({ pitchScale: 0, speedScale: 1, tempoDynamicsScale: 1 });
    return new Response(wave);
  };
  assert.deepEqual(await aivisSpeech('朝霧レンです。', signal, fetcher), wave);
  assert(calls.every(([url]) => url.origin === 'http://127.0.0.1:10101'));
  assert.equal(calls[1][0].searchParams.get('speaker'), '123456');
  assert.equal(calls[1][0].searchParams.get('text'), '朝霧レンです。');
  assert.deepEqual(JSON.parse(calls[2][1].body), { pitchScale: 0.08, speedScale: 1, tempoDynamicsScale: 1 });
});

test('Aivis refuses to select an arbitrary voice when Nise is absent', async () => {
  await assert.rejects(aivisSpeech('テスト', new AbortController().signal,
    async () => Response.json([{ speaker_uuid: 'some-other-model', styles: [] }])), /にせ/);
});
