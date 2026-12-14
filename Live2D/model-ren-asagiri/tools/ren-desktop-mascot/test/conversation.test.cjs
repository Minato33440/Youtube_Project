const assert = require('node:assert/strict');
const test = require('node:test');
const { createConversationService } = require('../conversation.cjs');

test('diagnostic log limits fields and rotates within two 128 KiB files', async t => {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const {createDiagnostics} = require('../conversation-diagnostics.cjs');
  const profile = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'ren-log-'));
  t.after(() => fs.rm(profile,{recursive:true,force:true}));
  const log = createDiagnostics(profile);
  const folder = path.join(profile,'diagnostics');
  const file = path.join(folder,'conversation.log');
  await log('会話本文','live',true);
  await log('search','個人情報',false);
  await log('retry','live','APIキー');
  await assert.rejects(fs.stat(folder),{code:'ENOENT'});
  await log('listen','live',true,{query:'会話本文'});
  const line = await fs.readFile(file,'utf8');
  assert.match(line,/^[0-9T:.Z-]+ live continuous listen\n$/);
  for (const n of [1,2]) {
    await fs.writeFile(file,Buffer.alloc(128*1024,n));
    await log('search','aivis',false);
    assert.equal((await fs.readFile(file+'.1'))[0],n);
    assert.match(await fs.readFile(file,'utf8'),/^[0-9T:.Z-]+ aivis single search\n$/);
  }
  assert.equal((await fs.readdir(folder)).length,2);
});

test('Aivis uses one transcript, structured research request and one final answer', async () => {
  const calls = [];
  let transcribed = 0, voiced = 0;
  const question = '以前のカフェのこと覚えてる？';
  const service = createConversationService({ initialKey:'mock', synthesizeVoice: async () => { voiced++; return Buffer.from('wave'); },
    fetcher: async (url, request) => {
      if (url.includes('transcriptions')) {transcribed++; return Response.json({text:question});}
      const body = JSON.parse(request.body);
      calls.push(body);
      const action = body.text.format.schema.properties.action;
      return Response.json({status:'completed',output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify({...(action ? {action:'search_history'} : {}),reply:action?'':'最初はカフェの話だったよ。',expression:'neutral'})}]}]});
    } });
  const context = {autoSearch:true, messages:[{role:'user',content:'前回の質問'}]};
  const thread = {context:async()=>context};
  assert.deepEqual(await service.answerAivis({audio:new ArrayBuffer(128)}, thread),{action:'search_history',spoken:question});
  assert.equal(voiced,0);
  Object.assign(context,{researchScope:'冒頭・8/8往復', excerpt:'第1往復 あなた：カフェでの話 レン：いいね'});
  const result = await service.answerAivis({question},thread);
  assert.equal(calls.length,2);
  assert.equal(transcribed,1);
  assert.equal(voiced,1);
  assert.equal(result.spoken,question);
  assert.equal(calls[1].input.at(-1).content,question);
  assert.match(JSON.stringify(calls[1].input),/第1往復.*カフェ/);
  assert.doesNotMatch(JSON.stringify(calls[1].input),/前回の質問/);
  assert.equal(calls[1].text.format.schema.properties.action,undefined);
});

test('Live accepts startup memory as conversation history and never includes it in audition', async () => {
  const calls = [];
  const service = createConversationService({ initialKey: 'mock', fetcher: async (url, request) => {
    calls.push(JSON.parse(request.body).session);
    return Response.json({ transport: { type: 'webrtc', sdp: 'answer' } });
  } });
  const voice = { voice: 'shida', sdp: 'v=0' };
  const thread = { context: async () => ({ agent: 'キャラクター設定', profile: 'プロフィール', summary: '要約文', memo: 'メモ文',
    messages: [{ role: 'user', content: '前の質問' }, { role: 'assistant', content: 'うん、うん、うん、前の答え' }], excerpt: '承認済みの抜粋' }) };
  await service.openLive(voice, thread);
  await service.openLive({ ...voice, text: '試聴' }, thread);
  await service.openLive(voice, { context: async () => ({messages:[], recording:true,autoSearch:true}) });
  assert.equal(calls[2].delegation.type,'client');
  assert.match(calls[2].instructions, /"search_history":true/);
  assert.match(calls[0].instructions, /"search_history":false/);
  const [talk, preview] = calls;
  assert.equal(talk.wake_policy.type, 'speech');
  assert.match(talk.instructions, /キャラクター設定/);
  assert.doesNotMatch(talk.instructions, /メモ文/);
  assert.deepEqual(talk.input.map(entry => entry.role), ['user', 'user', 'assistant']);
  assert.equal(talk.input[2].content[0].type, 'output_text');
  assert.equal(talk.input[2].content[0].text, 'うん。前の答え');
  for (const marker of ['プロフィール', '要約文', 'メモ文', '承認済みの抜粋', '前の質問', '前の答え']) {
    assert(JSON.stringify(talk.input).includes(marker));
    assert(!JSON.stringify(preview).includes(marker));
  }
});
const { comparableLatency, median, normalizedTranscript } = require('../ui/conversation-timing.cjs');

test('the two measurements have consistent time bases and exclude overlapping speech', () => {
  assert.equal(comparableLatency(900, 1450), 550);
  assert.equal(comparableLatency(950, 1010), null);
  assert.equal(comparableLatency(undefined, 1000), null);
  assert.equal(median([550, 254, 700, 1300]), 625);
  assert.equal(median([]), null);
  assert.equal(normalizedTranscript('やあ。 僕はレン。'), normalizedTranscript('やあ、僕はレン'));
});

test('Aivis preview can run without a key and uses the named local voice', async () => {
  const voice = Buffer.from('test wave');
  const service = createConversationService({
    initialKey: '',
    fetcher: () => assert.fail('preview should not contact OpenAI'),
    synthesizeVoice: async (text) => {
      assert.equal(text, '朝霧レンです。');
      return voice;
    },
  });
  assert.deepEqual(await service.previewAivis('朝霧レンです。'), voice);
  await assert.rejects(service.openLive({ sdp: 'v=0\r\n', voice: 'shida' }), /APIキー/);
});

test('the two GPT-Live modes create different sessions and retain no audio on request', async () => {
  const connectionRequests = [];
  const service = createConversationService({
    initialKey: 'test-key',
    fetcher: async (url, request) => {
      assert.equal(url, 'https://api.openai.com/v1/live/sessions');
      assert.equal(request.redirect, 'error');
      assert.equal(request.headers.Authorization, 'Bearer test-key');
      connectionRequests.push(JSON.parse(request.body));
      return Response.json({ transport: { type: 'webrtc', sdp: 'test answer' } });
    },
  });
  await assert.rejects(service.openLive({ sdp: 'v=0\r\n', voice: 'sol' }), /音声を選択/);
  assert.equal(await service.openLive({ sdp: 'v=0\r\n', voice: 'shida', text: '朝霧レンです。' }), 'test answer');
  await service.openLive({ sdp: 'v=0\r\n', voice: 'cedar' });
  const [{ session: preview, transport }, { session: conversation }] = connectionRequests;
  assert.equal(preview.model, 'gpt-live-1.1');
  assert.equal(preview.store, false);
  assert.equal(preview.audio.output.voice, 'shida');
  assert.deepEqual(preview.client.data_channel, {
    allowed_client_events: ['session.close'],
    allowed_server_events: [
      { type: 'session.started' }, { type: 'session.closed' },
      { type: 'session.input_transcript.delta' }, { type: 'session.output_transcript.delta' },
      { type: 'error' },
    ],
  });
  assert.match(preview.input[0].content[0].text, /朝霧レンです/);
  assert.equal(preview.wake_policy, undefined);
  assert.equal(conversation.input, undefined);
  assert.deepEqual(conversation.wake_policy, { type: 'speech' });
  assert.deepEqual(conversation.client.data_channel.allowed_client_events, ['session.close', 'session.commentary.append']);
  assert.deepEqual(conversation.client.data_channel.allowed_server_events, [
    ...preview.client.data_channel.allowed_server_events,
    { type: 'session.delegation.created' }, { type: 'session.commentary.appended' },
  ]);
  assert.deepEqual(transport, { type: 'webrtc', sdp: 'v=0\r\n' });
});

test('the Aivis conversation transcribes, gets a bounded reply, and speaks it', async () => {
  const steps = [];
  const wave = Buffer.from('voice');
  const service = createConversationService({
    initialKey: 'test-key',
    fetcher: async (url, request) => {
      steps.push(new URL(url).pathname);
      if (steps.length === 1) {
        assert.equal(request.body.get('file').type, 'audio/webm');
        assert.equal(request.body.get('model'), 'gpt-transcribe');
        return Response.json({ text: '仕事が終わったよ' });
      }
      const body = JSON.parse(request.body);
      assert.equal(body.store, false);
      assert.equal(body.text.format.strict, true);
      assert.equal(body.input.at(-1).content, '仕事が終わったよ');
      assert(!body.input.some((item) => item.role === 'system'));
      return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: '{ "reply": "おつかれさま。", "expression": "soft_smile" }' }],
      }] });
    },
    synthesizeVoice: async (text) => {
      assert.equal(text, 'おつかれさま。');
      return wave;
    },
  });
  const result = await service.answerAivis({
    audio: new ArrayBuffer(100),
    history: [{ role: 'system', content: 'invalid role' }],
  });
  assert.deepEqual(steps, ['/v1/audio/transcriptions', '/v1/responses']);
  assert.deepEqual(result, { reply: 'おつかれさま。', expression: 'soft_smile', spoken: '仕事が終わったよ', wave });
});

test('GPT-Live sends a saved custom voice ID in both preview and conversation', async () => {
  const requests = [];
  const service = createConversationService({
    initialKey: 'test-key',
    fetcher: async (_url, request) => {
      requests.push(JSON.parse(request.body).session);
      return Response.json({ transport: { type: 'webrtc', sdp: 'test answer' } });
    },
  });
  const config = { sdp: 'v=0', voice: 'voice_test_123' };
  for (const voice of ['custom', 'voice_', 'voice_invalid!', 'voice_' + 'x'.repeat(123)]) {
    await assert.rejects(service.openLive({ ...config, voice }), /音声ID/);
  }
  assert.equal(requests.length, 0);
  await service.openLive({ ...config, text: '朝霧レンです。' });
  await service.openLive(config);
  assert.equal(requests.length, 2);
  for (const session of requests) assert.deepEqual(session.audio.output.voice, { id: config.voice });

  const inaccessible = createConversationService({
    initialKey: 'test-key',
    fetcher: async () => Response.json({ error: { message: 'internal error' } }, { status: 404 }),
  });
  await assert.rejects(inaccessible.openLive(config), /音声IDと.*プロジェクト/);
});

test('remote error bodies stay out of key setup errors and an in-flight request can be canceled', async () => {
  const service = createConversationService({
    initialKey: 'test-key',
    fetcher: async () => new Response('secret diagnostic in upstream body', { status: 401 }),
    synthesizeVoice: async (_text, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  });
  const config = { sdp: 'v=0', voice: 'shida' };
  await assert.rejects(service.openLive(config), (error) =>
    error.message.includes('401') && !error.message.includes('secret'));
  const request = service.previewAivis('レンです。');
  service.cancel();
  await assert.rejects(request, { name: 'AbortError' });
});

test('the live client reports only known rejected fields', async () => {
  const service = createConversationService({
    initialKey: 'test-key',
    fetcher: async () => Response.json({ error: {
      param: 'session.client.data_channel.allowed_server_events[0]',
      message: 'private request detail',
    } }, { status: 400 }),
  });
  await assert.rejects(service.openLive({ sdp: 'v=0', voice: 'shida' }), (error) =>
    error.message.includes('session.client.data_channel.allowed_server_events') &&
    !error.message.includes('private request detail'));
});
