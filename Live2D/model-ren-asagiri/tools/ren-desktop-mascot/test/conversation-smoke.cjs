const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen, shell } = require('electron');

const checkCable = process.argv.includes('--real-cable');
const realLive = process.argv.includes('--real-live');
const liveLimit = !realLive && process.argv.includes('--live-limit');
const automatic = process.argv.includes('--auto-end');
const continuous = process.argv.includes('--continuous');
const nativeShortcut = process.argv.includes('--native-shortcut');
const historyArgument = process.argv.indexOf('--history-root');
const historyRoot = realLive ? fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'ren-voice-check-'))
  : historyArgument < 0 ? null : path.resolve(process.argv[historyArgument + 1]);
const useAivis = checkCable || process.argv.includes('--real-aivis');
const capture = process.argv.includes('--screenshot');
const packageArgument = process.argv.indexOf('--app-root');
const packaged = packageArgument !== -1;
const appRoot = packaged ? path.resolve(process.argv[packageArgument + 1]) : path.resolve(__dirname, '..');
const cache = path.resolve(__dirname, '../../../.cache/ren-conversation-smoke');
fs.mkdirSync(cache, { recursive: true });
process.env.REN_MASCOT_PROFILE = path.join(cache, `${packaged ? 'packaged' : 'dev'}-v3-${automatic ? 'auto' : 'manual'}-${process.pid}`);
delete process.env.OPENAI_API_KEY;
if (!packaged) process.argv.push('--conversation');

// Give the actual Chromium capture/recording path a repeatable microphone signal.
const file = path.join(cache, automatic ? 'mic-auto.wav' : 'mic.wav');
const sampleRate = 48000;
const bytes = sampleRate * 3 * 2;
const wave = Buffer.alloc(44 + bytes);
wave.write('RIFF', 0);
wave.writeUInt32LE(wave.length - 8, 4);
wave.write('WAVEfmt ', 8);
wave.writeUInt32LE(16, 16);
wave.writeUInt16LE(1, 20);
wave.writeUInt16LE(1, 22);
wave.writeUInt32LE(sampleRate, 24);
wave.writeUInt32LE(sampleRate * 2, 28);
wave.writeUInt16LE(2, 32);
wave.writeUInt16LE(16, 34);
wave.write('data', 36);
wave.writeUInt32LE(bytes, 40);
for (let frame = 0; frame < sampleRate * 2.6; frame++) {
  const amplitude = 0.24 * (0.7 + 0.3 * Math.sin(frame * 12 / sampleRate));
  wave.writeInt16LE(Math.round(32767 * amplitude * Math.sin(frame * 2 * Math.PI * 360 / sampleRate)), 44 + frame * 2);
}
if (!checkCable) {
  let microphoneWave = wave;
  if (automatic) {
    const frames = 6 * sampleRate;
    microphoneWave = Buffer.alloc(44 + 2 * frames);
    wave.copy(microphoneWave, 0, 0, 44);
    microphoneWave.writeUInt32LE(microphoneWave.length - 8, 4);
    microphoneWave.writeUInt32LE(2 * frames, 40);
    wave.copy(microphoneWave, 44 + sampleRate, 44, 44 + sampleRate * 2);
    wave.copy(microphoneWave, 44 + Math.round(sampleRate * 2.45) * 2, 44, 44 + sampleRate * 2);
  }
  fs.writeFileSync(file, microphoneWave);
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', file);
}
dialog.showErrorBox = (title, message) => {
  console.error(title, message);
  app.exit(1);
};
let openedHistoryFile;
let searchCount = 0;
let lookupCount = 0;
let nextTranscript;
let researchRequests = 0;
let latestLive;
if (historyRoot) {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => handle(channel, (event, ...args) => {
    if (channel === 'ren:history' && args[0] === 'search') searchCount++;
    if (channel === 'ren:conversation' && args[0] === 'research') lookupCount++;
    return listener(event, ...args);
  });
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [historyRoot] });
  shell.openPath = async (file) => { openedHistoryFile = file; return ''; };
}
app.on('browser-window-created', (_event, window) => {
  if (liveLimit) window.hide();
  if (!checkCable) window.webContents.setAudioMuted(true);
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error('Renderer:', event.message);
  });
});

let control;
let liveRequests = 0;
const testVoiceId = 'voice_test_saved_ren';
const expectedVoice = automatic ? { id: testVoiceId } : 'shida';
let transcriptionRequests = 0;
let openAiRequests = 0;
let summaryRequests = 0;
let lastAnswerInput;
const realFetch = globalThis.fetch;
const testKey = 'sk-local-test-key-unused-by-api';
const shortcuts = new Map();
if (continuous) {
  const nativeRegister = globalShortcut.register.bind(globalShortcut);
  globalShortcut.register = (accelerator, callback) => {
    const registered = nativeRegister(accelerator, callback);
    if (registered) shortcuts.set(accelerator, callback);
    return registered;
  };
}
if (!realLive) globalThis.fetch = async (address, request) => {
  const url = new URL(address);
  if (url.origin === 'http://127.0.0.1:10101') {
    assert.equal(request.headers?.Authorization, undefined);
    if (useAivis) return realFetch(address, request);
    if (url.pathname === '/speakers') return Response.json([{
      speaker_uuid: 'bf56410a-d8e6-430d-a477-f789e16206d3',
      styles: [{ type: 'talk', name: 'ノーマル', id: 1 }],
    }]);
    if (url.pathname === '/audio_query') return Response.json({ pitchScale: 0 });
    if (url.pathname === '/synthesis') return new Response(wave);
  }
  assert.equal(url.origin, 'https://api.openai.com');
  openAiRequests++;
  assert.equal(request.headers.Authorization, 'Bearer ' + testKey);
  if (url.pathname === '/v1/audio/transcriptions') {
    transcriptionRequests++;
    assert(request.body.get('file').size > 64);
    // Keep the local fake turn outside the overlap-detection window.
    await pause(160);
    const text = nextTranscript ?? '今日は仕事が終わったよ。';
    nextTranscript = undefined;
    return Response.json({ text });
  }
  if (url.pathname === '/v1/responses') {
    const body = JSON.parse(request.body);
    if (body.text?.format?.name === 'ren_evidence') {
      researchRequests++;
      const { turns, question } = JSON.parse(body.input);
      assert.equal(body.store, false);
      assert.equal(body.model, 'gpt-6-luna');
      assert.match(question, /以前/);
      assert.equal(turns[0].spoken, '古い記録');
      await pause(600);
      const hits = [{ id: turns[0].id, quote: '古い記録' }];
      return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify({ hits }) }] }] });
    }
    if (typeof body.input === 'string') {
      summaryRequests++;
      assert.equal(body.store, false);
      const input = JSON.parse(body.input);
      assert(input.newTurns.some((turn) => turn.spoken.includes('仕事')));
      return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: '動作確認用の会話を記録しました。' }],
      }] });
    }
    lastAnswerInput = body.input;
    if (body.text?.format?.schema?.properties?.action && body.input.at(-1).content.includes('以前')) {
      return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: '{"action":"search_history","reply":"","expression":"neutral"}' }],
      }] });
    }
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: '{"reply":"おつかれさま。ゆっくり休もう。","expression":"soft_smile"}' }],
    }] });
  }
  assert.equal(url.pathname, '/v1/live/sessions');
  liveRequests++;
  const { transport, session } = JSON.parse(request.body);
  latestLive = session;
  assert.deepEqual(session.audio.output.voice, expectedVoice);
  // Terminate the browser's actual offer in a local peer. Only the OpenAI backend is replaced.
  const answer = await control.webContents.executeJavaScript(
    `window.mockLiveAnswer(${JSON.stringify(transport.sdp)}, ${!session.wake_policy})`,
  );
  return Response.json({ transport: { type: 'webrtc', sdp: answer } });
};

require(path.join(appRoot, 'main.cjs'));

async function until(check, description, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await pause(45);
  }
  const status = control && !control.isDestroyed()
    ? await control.webContents.executeJavaScript('document.getElementById("activity")?.textContent') : '';
  throw new Error(`Timed out: ${description}. ${status}`);
}

// This code runs in the test renderer and sends real audio over a local WebRTC track.
async function createMockLivePeer(offer, preview) {
  const peer = new RTCPeerConnection();
  const context = new AudioContext();
  await context.resume();
  const destination = context.createMediaStreamDestination();
  const signal = context.createOscillator();
  const volume = context.createGain();
  volume.gain.value = 0;
  signal.connect(volume).connect(destination);
  signal.start();
  peer.addTrack(destination.stream.getAudioTracks()[0], destination.stream);
  const carrier = new Audio();
  carrier.muted = true;
  peer.ontrack = ({ track }) => {
    const meter = context.createAnalyser();
    carrier.srcObject = new MediaStream([track]);
    void carrier.play();
    context.createMediaStreamSource(carrier.srcObject).connect(meter);
    const frames = new Float32Array(meter.fftSize);
    window.mockIncoming = () => {
      meter.getFloatTimeDomainData(frames);
      return frames.some((sample) => Math.abs(sample) > 0.012);
    };
  };
  peer.ondatachannel = ({ channel }) => {
    window.mockRecent = (delegated, question, late = false) => {
      window.updates = [];
      const send = (event) => channel.send(JSON.stringify(event));
      const delegation = { type: 'session.delegation.created', delegation: { target: 'client', id: 'lookup_1' } };
      window.sendLateId = () => { send(delegation); send(delegation); };
      if (window.lookupCase === 'early' || window.lookupCase === 'silent') {
        const early = window.lookupCase === 'early';
        setTimeout(() => {
          send({type:'session.output_transcript.delta', delta:early ? '最初は旅行の話だったよ。' : 'ちょっと思い出すね。'});
          volume.gain.setValueAtTime(0.14, context.currentTime + 0.08);
          volume.gain.setValueAtTime(0, context.currentTime + 0.49);
        },380);
      }
      if (delegated) send(delegation);
      if (question && late) setTimeout(() => send({ type: 'session.input_transcript.delta', delta: question }), 470);
      else if (question) send({ type: 'session.input_transcript.delta', delta: question });
      else {
        send({ type: 'session.input_transcript.delta', delta: 'いいよ、直近の' });
        send({ type: 'session.input_transcript.delta', delta: '内容をちょっと話してくれれば。' });
      }
      if (delegated) send(delegation);
    };
    window.mockSpeak = () => {
      const text = window.nextReply || (preview ? 'やあ、はじめまして。僕は朝霧レン。君のデスクトップの隅っこにいてもいいかな？' : 'やったね。おつかれさま。');
      window.nextReply = '';
      if (!preview) channel.send(JSON.stringify({ type: 'session.input_transcript.delta', delta: '仕事が終わったよ。' }));
      channel.send(JSON.stringify({ type: 'session.output_transcript.delta', delta: text }));
      volume.gain.setValueAtTime(0.14, context.currentTime + 0.19);
      volume.gain.setValueAtTime(0, context.currentTime + 1.25);
    };
    channel.onopen = () => {
      channel.send(JSON.stringify({ type: 'session.started', session: { id: 'local-test' } }));
      if (preview) setTimeout(window.mockSpeak, 380);
    };
    channel.onmessage = ({ data }) => {
      const update = JSON.parse(data);
      if (update.type === 'session.commentary.append') {
        window.updates.push(update);
        channel.send(JSON.stringify({ type: 'session.commentary.appended', client_event_id: update.event_id }));
        const research = update.content.startsWith('{') && JSON.parse(update.content);
        if (research && ['early','silent'].includes(window.lookupCase)) return;
        if (research && window.lookupCase === 'late' && !update.delegation_id) {
          setTimeout(window.sendLateId, 300);
          return;
        }
        if (research && window.lookupCase === 'retry' && window.updates.length === 1) return;
        if (research || update.content.includes('港の散歩')) {
          const reply = research ? '古い記録について話したね。' : '港の散歩について話していたね。';
          channel.send(JSON.stringify({ type: 'session.output_transcript.delta', delta: reply }));
          volume.gain.setValueAtTime(0.14, context.currentTime + 0.19);
          volume.gain.setValueAtTime(0, context.currentTime + 1.25);
        }
        return;
      }
      if (JSON.parse(data).type !== 'session.close') return;
      window.mockClosed = (window.mockClosed ?? 0) + 1;
      channel.send(JSON.stringify({ type: 'session.closed' }));
      setTimeout(() => {
        carrier.pause();
        carrier.srcObject = null;
        peer.close();
        context.close();
      }, 100);
    };
  };
  await peer.setRemoteDescription({ type: 'offer', sdp: offer });
  await peer.setLocalDescription(await peer.createAnswer());
  if (peer.iceGatheringState !== 'complete') await new Promise((resolve) => {
    peer.onicegatheringstatechange = () => {
      if (peer.iceGatheringState === 'complete') resolve();
    };
  });
  return peer.localDescription.sdp;
}

app.whenReady().then(async () => {
  control = await until(() => BrowserWindow.getAllWindows().find((window) =>
    window.webContents.getURL().endsWith('/conversation.html')), 'conversation window');
  const interact = (code) => control.webContents.executeJavaScript(code);
  const click = (id) => interact(`document.getElementById(${JSON.stringify(id)}).click()`);
  const text = (id) => interact(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const activity = (fragment) => async () => (await text('activity')).includes(fragment);
  const phase = (label) => async () => (await text('talk-state')) === label;
  const levels = () => interact(`['talk-input-level', 'talk-output-level'].map((id) => document.getElementById(id).value)`);
  const moving = (opening) => async () => {
    if (packaged) return opening ? activity('再生中')() : !(await activity('再生中')());
    const state = await interact('window.ren.state()');
    return opening ? state.mouth > 0.1 : state.mouth === 0;
  };
  const savePanel = async (name) => {
    if (capture) {
      const png = await control.webContents.capturePage();
      fs.writeFileSync(path.join(cache, name), png.toPNG());
    }
  };
  await until(async () => {
    const state = await interact('window.ren.state()');
    if (state.error) throw new Error(state.error);
    if (packaged) return state.externalViewer && interact(`!document.getElementById('external-viewer').hidden`);
    return state.status === 'ready' && state.model === 'Ren_basic';
  }, 'conversation panel ready');
  if (packaged) {
    assert.equal(BrowserWindow.getAllWindows().length, 1);
    assert.equal(await interact(`document.getElementById('choose-model').hidden`), true);
    assert.equal(await interact(`document.getElementById('desktop-settings').hidden`), false);
  }
  await click('listen-tab');
  await interact(`document.getElementById('settings').open = true`);
  if (realLive) {
    assert(packaged && !checkCable && !capture);
    const { aivisSpeech } = require(path.join(appRoot, 'speech.cjs'));
    const clips = [];
    for (const line of ['以前、旅行の行き先はどこに決めたか覚えてる？']) {
      clips.push((await aivisSpeech(line, AbortSignal.timeout(30000))).toString('base64'));
    }
    await click('history-choose');
    await until(async () => (await text('history-current')) === '日常会話', 'new private test thread');
    await click('history-research');
    await until(async () => (await text('history-status')).includes('オンにしました'), 'enable auto search');
    await interact(`(async () => {
      const id = document.getElementById('history-list').value;
      for (const phrase of ['旅行の行き先は金沢に決めたよ。', '今日は晴れだね。', 'お昼はカレーだよ。', '散歩してきたよ。', '紅茶を飲むよ。']) {
        await window.ren.history('append', {id, spoken: phrase, reply: 'いいね。'});
      }
      const clips = ${JSON.stringify(clips)};
      const ctx = new AudioContext();
      navigator.mediaDevices.getUserMedia = async () => {
        if (!clips.length) throw new Error('No more test audio');
        await ctx.resume();
        const destination = ctx.createMediaStreamDestination();
        const source = ctx.createBufferSource();
        source.buffer = await ctx.decodeAudioData(Uint8Array.from(atob(clips.shift()), c => c.charCodeAt(0)).buffer);
        source.connect(destination);
        source.start(ctx.currentTime + 0.8);
        return destination.stream;
      };
      document.title = 'GPT-Live 実接続テスト（合成音声・テスト履歴）';
      document.getElementById('auto-end').checked = true;
      document.getElementById('api-key').scrollIntoView({block:'center'});
      document.getElementById('api-key').focus();
    })()`);
    console.log('READY for key entry in the isolated GPT-Live test window');
    await until(() => interact("window.ren.conversation('hasKey')"), 'key entry', 240000);
    await click('talk-tab');
    await interact("document.querySelector('input[name=provider][value=live]').click()");
    await click('talk');
    await until(() => lookupCount === 1, 'automatic lookup', 65000);
    await until(phase('待機中'), 'Live answers after search', 65000);
    assert.match(await text('history-memory'), /検索結果/);
    assert.match(await text('ren-transcript'), /金沢|かなざわ|カナザワ/);
    console.log('PASS real Live automatic answer from earlier history');
    return app.exit(0);
  }
  if (checkCable) {
    await click('scan-devices');
    await until(activity('音声機器を取得しました'), 'hardware device discovery');
    const selected = await interact(`(async () => {
      const output = Array.from(document.getElementById('output').options)
        .find((option) => /^CABLE Input(?: |$)/i.test(option.text));
      const cable = Array.from(document.getElementById('mic').options)
        .find((option) => /^CABLE Output(?: |$)/i.test(option.text));
      if (!output || !cable) return false;
      document.getElementById('output').value = output.value;
      document.getElementById('output').dispatchEvent(new Event('change'));
      await window.ren.conversation('permitMic', true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({audio: {
          deviceId: {exact: cable.value}, echoCancellation: false, noiseSuppression: false, autoGainControl: false,
        }});
        const context = new AudioContext();
        await context.resume();
        const meter = context.createAnalyser();
        context.createMediaStreamSource(stream).connect(meter);
        const samples = new Float32Array(meter.fftSize);
        window.cableSignal = () => {
          meter.getFloatTimeDomainData(samples);
          return samples.some((sample) => Math.abs(sample) > 0.025);
        };
        window.closeCable = () => {
          stream.getTracks().forEach((track) => track.stop());
          void context.close();
        };
        return true;
      } finally {
        await window.ren.conversation('permitMic', false);
      }
    })()`);
    assert.equal(selected, true, 'both VB-CABLE endpoints are visible');
    assert.equal(await interact('window.cableSignal()'), false, 'the cable is quiet before playback');
    await click('talk-tab');
    assert.match(await text('output-route'), /^CABLE Input/);
    await click('check-output');
    await until(() => interact('window.cableSignal()'), 'test tone reaches VB-CABLE');
    await until(async () => (await levels())[1] > 0, 'output meter reacts to the test tone');
    await until(activity('にテスト音を送りました'), 'test tone completes');
    assert.deepEqual(await levels(), [0, 0]);
    await until(() => interact('!window.cableSignal()'), 'cable quiet after tone');
    await click('listen-tab');
    await click('play-aivis');
    await until(() => interact('window.cableSignal()'), 'measure Aivis through the actual cable', 30000);
    await until(moving(true), 'playback and virtual cable respond together');
    await until(activity('再生が終わりました'), 'Aivis ends');
    await until(() => interact('!window.cableSignal()'), 'the cable goes quiet');
    await interact('window.closeCable()');
    assert.equal(openAiRequests, 0);
    await interact(`(() => {
      const mic = document.getElementById('mic');
      mic.value = Array.from(mic.options).find((option) => /^CABLE Output(?: |$)/i.test(option.text)).value;
      mic.dispatchEvent(new Event('change'));
      document.getElementById('output').dispatchEvent(new Event('change'));
    })()`);
    await control.loadURL(control.webContents.getURL());
    await until(() => interact(`['mic', 'output'].every((id) => document.getElementById(id).value !== '')`),
      'both selected audio devices are restored');
    assert.match(await interact(`document.getElementById('mic').selectedOptions[0].text`), /^CABLE Output/);
    assert.match(await interact(`document.getElementById('output').selectedOptions[0].text`), /^CABLE Input/);
    await interact(`['mic', 'output'].forEach((id) => {
      document.getElementById(id).value = '';
      document.getElementById(id).dispatchEvent(new Event('change'));
    })`);
    console.log('PASS test tone and real AivisSpeech through VB-CABLE Input and Output');
    app.exit(0);
    return;
  }
  await interact(`void (window.mockLiveAnswer = (${createMockLivePeer.toString()}))`);
  await interact(`(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.testMicrophones = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (window.testControlled) {
        window.testAudio ??= new AudioContext();
        await window.testAudio.resume();
        const destination = window.testAudio.createMediaStreamDestination();
        const gain = window.testAudio.createGain();
        const oscillator = window.testAudio.createOscillator();
        window.testSignal = (speaking) => { gain.gain.value = speaking ? 0.2 : 0; };
        window.testSignal(false);
        oscillator.connect(gain).connect(destination);
        oscillator.start();
        window.testMicrophones.push(...destination.stream.getAudioTracks());
        return destination.stream;
      }
      if (window.testSilent) {
        window.testSilentAudio = new AudioContext();
        await window.testSilentAudio.resume();
        const stream = window.testSilentAudio.createMediaStreamDestination().stream;
        window.testMicrophones.push(...stream.getAudioTracks());
        return stream;
      }
      const stream = await original(constraints);
      window.testMicrophones.push(...stream.getAudioTracks());
      return stream;
    };
  })()`);

  await interact(`document.getElementById('live-voice').value = 'shida';
    document.getElementById('live-voice').dispatchEvent(new Event('change'));
    document.querySelector('input[name=provider][value=aivis]').click()`);
  if (liveLimit) {
    await interact(`document.getElementById('api-key').value = ${JSON.stringify(testKey)}`);
    await click('set-key');
    await until(activity('APIキーを設定しました'), 'temporary key');
    await click('talk-tab');
    await interact(`window.testControlled = true;
      document.querySelector('input[name=provider][value=live]').click();
      document.getElementById('talk-seconds').value = '23';`);
    await click('talk');
    await until(phase('聞き取り中'), 'listening over WebRTC');
    await interact('window.testSignal(true)');
    await until(() => interact('window.mockIncoming?.()'), 'WebRTC receives long speech');
    await pause(21000);
    assert(await phase('聞き取り中')());
    assert(await interact('window.mockIncoming()'));
    await until(phase('回答準備中'), '23-second cap closes live microphone', 5000);
    assert(await interact('window.testMicrophones.every(t => t.readyState === "ended")'));
    await interact('window.mockSpeak()');
    await until(phase('レンが話しています'), 'Live answer at limit');
    await until(phase('待機中'), 'single mode stops after long turn');
    console.log('PASS 23-second GPT-Live one-shot across WebRTC, new limit ends microphone and reply plays');
    if (historyRoot) {
      await click('history-choose');
      await until(async () => (await text('history-current')) === '日常会話', 'test thread');
      assert.equal(lookupCount,0);
      await interact(`(async () => {
        const id = document.getElementById('history-list').value;
        for (const spoken of ['古い記録', '昼食', '映画', '料理', '港の散歩']) {
          await window.ren.history('append', {id, spoken, reply: 'いいね。'});
        }
      })()`);
      for (const delegated of [true, false]) {
        await click('talk');
        await until(phase('聞き取り中'), 'Live recent context');
        await interact('window.testSignal(true)');
        await until(() => interact('window.mockIncoming?.()'), 'speech before recent lookup');
        await pause(450);
        await click('talk');
        await interact('window.mockRecent(' + delegated + ')');
        await until(phase('レンが話しています'), 'answer using recent context');
        await until(phase('待機中'), 'answer ends after memory callback');
        const updates = await interact('window.updates');
        assert.equal(updates.length, 1);
        assert.equal(updates[0].delegation_id, delegated ? 'lookup_1' : null);
        assert(!updates[0].content.includes('古い記録'));
        assert.match(await text('history-memory'), /受け取りました/);
        assert.match(await text('ren-transcript'), /港の散歩/);
        assert.equal(searchCount, 0);
      }
      console.log('PASS recent conversation over WebRTC with and without client delegation, no older search');
      assert.equal(researchRequests, 0);
      assert(!await interact("document.getElementById('history-research').checked"));
      await click('history-research');
      await until(async () => (await text('history-status')).includes('オンにしました'), 'enable shared research');
      for (const [engine, broad] of [['live', true], ['aivis', true], ['live', false], ['aivis', false]]) {
        const question = broad ? 'スレッドの最初の頃にどんな内容の話をしていたかな？' : '以前、港で何をしたか覚えてる？';
        const previous = researchRequests, before = lookupCount;
        await interact("document.querySelector('input[name=provider][value=" + engine + "]').click()");
        if (engine === 'aivis') nextTranscript = question;
        await click('talk');
        await until(phase('聞き取り中'), 'listen for research question');
        await interact('window.testSignal(true)');
        await pause(550);
        await click('talk');
        if (engine === 'live') await interact('window.mockRecent(true,' + JSON.stringify(question) + ',true)');
        await until(phase('検索中'), 'research progress', 15000);
        assert(await interact("!document.getElementById('cancel-search').hidden"));
        await until(phase('待機中'), 'research answer complete', 25000);
        assert.equal(lookupCount, before + 1);
        assert.equal(researchRequests, previous + (broad ? 0 : 1));
        assert.match(await text('history-research-note'), broad ? /冒頭/ : /スレッド全体.*該当1件/);
        if (engine === 'live') {
          const updates = await interact('window.updates');
          assert.equal(updates.length,1);
          assert.equal(updates[0].delegation_id, 'lookup_1');
          assert(Buffer.byteLength(updates[0].content) <= 480);
          assert.match(await text('history-memory'), /受け取りました/);
          assert.match(JSON.parse(updates[0].content).records.join(' '),/古い記録/);
        } else {
          assert.match(JSON.stringify(lastAnswerInput[0]), /古い記録/);
          assert.equal(lastAnswerInput.at(-1).content,question);
        }
        assert.equal(searchCount, 0);
        console.log('PASS automatic lookup verified', engine, broad ? 'overview' : 'semantic');
      }
      const sent = researchRequests;
      nextTranscript = '以前、何を決めたか覚えてる？';
      await click('talk');
      await until(phase('聞き取り中'), 'listen for cancellation');
      await interact('window.testSignal(true)');
      await pause(550);
      await click('talk');
      await until(()=>researchRequests>sent, 'in-flight lookup',20000);
      await click('cancel-search');
      await until(phase('待機中'), 'single returns to idle');
      await pause(1000);
      assert.match(await text('history-research-note'), /キャンセル/);
      console.log('PASS main panel cancels in-flight search');
      await interact("document.querySelector('input[name=provider][value=live]').click()");
      const threadFile = path.join(historyRoot,'ren-asagiri',await interact("document.getElementById('history-list').value"),'会話履歴.md');
      const turnCount = () => (fs.readFileSync(threadFile,'utf8').match(/\*\*あなた\*\*/g) || []).length;
      for (const kind of ['late','retry','early','silent']) {
        const before = turnCount(), searches = lookupCount, silent = kind === 'silent';
        await interact("window.lookupCase=" + JSON.stringify(kind) + "; document.getElementById('talk-mode').value=" +
          JSON.stringify(silent ? 'continuous' : 'single'));
        await click('talk');
        await until(phase('聞き取り中'),'recovery input');
        await interact('window.testSignal(true)');
        await pause(530);
        await click('talk');
        await interact("window.mockRecent(" + (kind !== 'late') + ",'最初の頃に何を話した？')");
        await until(phase('検索中'), 'lookup for '+kind);
        await until(phase(silent ? '次の発話を待機中':'待機中'), 'recovery '+kind, 30000);
        const updates = await interact('window.updates');
        assert.equal(lookupCount,searches+1);
        assert.equal(updates.length,kind === 'early' ? 1:2);
        if (updates.length === 2) {
          assert.equal(updates[0].content,updates[1].content);
          assert.notEqual(updates[0].event_id,updates[1].event_id);
          assert.equal(updates[1].delegation_id,'lookup_1');
          assert.equal(updates[0].delegation_id,kind === 'late' ? null:'lookup_1');
        }
        assert.equal(turnCount(),before + (silent ? 0 : 1));
        if (kind === 'early') assert.match(fs.readFileSync(threadFile,'utf8'),/最初は旅行の話だったよ。/);
        if (silent) {
          assert.equal(await interact('window.testMicrophones.filter(t=>t.readyState==="live").length'),1);
          await click('stop');
        }
        console.log('PASS search recovery',kind);
      }
      await interact("window.lookupCase=null");
      if (require(path.join(appRoot,'package.json')).renDiagnostics) {
        const lines=fs.readFileSync(path.join(process.env.REN_MASCOT_PROFILE,'diagnostics','conversation.log'),'utf8');
        for (const name of ['early-voice','resuming','reply-timeout','late-id','retry','received','reply-audio']) assert(lines.includes(name),name);
        assert.doesNotMatch(lines,/話|旅行|lookup_1|memory_|voice_|古い|スレッド|ren-asagiri/);
        console.log('PASS content-free test build diagnostics');
      }
      await click('history-research');
      await until(async () => (await text('history-status')).includes('オフにしました'), 'disable research');
      await interact("document.getElementById('talk-mode').value='continuous'");
      assert.equal(await interact("document.getElementById('idle-seconds').value"), '60');
      await click('talk');
      await until(phase('聞き取り中'), 'continuous idle');
      await pause(21500);
      assert(await phase('聞き取り中')());
      await click('stop');
      console.log('PASS continuous waiting over 20s');
    }
    return app.exit(0);
  }
  await click('check-mic');
  await until(activity('マイクを確認中'), 'microphone diagnostics starts');
  await until(async () => (await text('mic-check-feedback')).includes('検出しました'), 'diagnostics meter sees audio');
  await click('stop');
  assert.equal(await interact('window.testMicrophones.every(track => track.readyState === "ended")'), true);
  assert.equal(openAiRequests, 0, 'microphone diagnostics stays local');
  console.log('PASS input meter and microphone release without an API key');

  await click('play-live');
  await until(activity('APIキーを設定'), 'key-required guidance');
  await click('play-aivis');
  await until(moving(true), 'Aivis preview playback', 30000);
  if (!packaged) await until(() => interact('window.ren.state().then(state => state.mouthForm > 0.25)'),
    'smile is visible during playback');
  await until(activity('再生が終わりました'), 'Aivis preview ends', 20000);
  await until(moving(false), 'mouth closes after Aivis preview');
  if (!packaged) await until(() => interact('window.ren.state().then(state => Math.abs(state.mouthForm) < 0.08)'),
    'smile returns to neutral after playback');
  assert.match(await text('sample-aivis'), /秒/);
  assert.equal(openAiRequests, 0);
  console.log('PASS keyless Aivis preview:', useAivis ? 'installed Nise' : 'local fixture');

  await interact(`document.getElementById('api-key').value = ${JSON.stringify(testKey)}`);
  await click('set-key');
  await until(activity('APIキーを設定しました'), 'temporary key');
  if (automatic) {
    await interact(`document.getElementById('custom-voice-id').value = '朝霧レン';`);
    await click('save-custom-voice');
    assert.match(await text('custom-voice-help'), /voice_/);
    assert.equal(await interact(`document.getElementById('live-voice').value`), 'shida');
    await interact(`document.getElementById('custom-voice-id').value = ${JSON.stringify(` ${testVoiceId} `)};`);
    await click('save-custom-voice');
    assert.equal(await interact(`document.getElementById('live-voice').value`), 'custom');
    assert.equal(await text('talk-live-voice'), 'カスタム音声');
    if (capture) {
      await interact(`new Promise((painted) => {
        document.getElementById('custom-voice-id').scrollIntoView({ block: 'center' });
        requestAnimationFrame(() => requestAnimationFrame(() => painted()));
      })`);
      await savePanel('custom-voice.png');
    }
  }
  await interact("document.getElementById('settings').open = false; window.scrollTo(0, 0)");
  await click('play-live');
  await until(moving(true), 'local WebRTC preview playback');
  await until(activity('試聴が終わりました'), 'GPT-Live preview concludes');
  await until(() => interact('window.mockClosed === 1'), 'session closes gracefully');
  assert.match(await text('sample-live'), /秒/);
  assert.match(await text('preview-match'), /一致/);
  await savePanel('listen.png');
  console.log('PASS Live audition over a local WebRTC peer, preview caption and timing');

  await click('talk-tab');
  assert(await phase('待機中')());
  assert.deepEqual(await levels(), [0, 0]);
  await interact(`(() => {
    const automatic = document.getElementById('auto-end');
    const seconds = document.getElementById('silence-seconds');
    automatic.checked = ${automatic};
    automatic.dispatchEvent(new Event('change'));
    seconds.value = '0.9';
    seconds.dispatchEvent(new Event('change'));
  })()`);
  if (automatic) {
    await interact('window.testSilent = true');
    await click('talk');
    await until(activity('マイクがオン'), 'silent test microphone ready');
    await pause(1160);
    assert.equal(transcriptionRequests, 0, 'initial silence does not submit an empty request');
    assert(await activity('マイクがオン')());
    assert(await phase('聞き取り中')());
    assert.deepEqual(await levels(), [0, 0]);
    await click('stop');
    assert(await phase('待機中')());
    await interact('window.testSilent = false; window.testSilentAudio.close()');
  }
  await click('talk');
  await until(activity('マイクがオン'), 'Aivis microphone ready');
  assert(await phase('聞き取り中')());
  await until(async () => (await levels())[0] > 0, 'Aivis input meter reacts to speech');
  assert.equal((await levels())[1], 0, 'input is not shown as playback');
  if (!automatic) {
    await pause(680);
    await click('talk');
  } else {
    await pause(1800);
    assert.equal(transcriptionRequests, 0, 'brief pause within a phrase does not submit it');
  }
  await until(phase('回答準備中'), 'Aivis reply waits for audible playback');
  assert.equal((await levels())[0], 0, 'Aivis input meter clears when the microphone closes');
  await until(moving(true), 'Aivis microphone conversation playback', 30000);
  await until(activity('AivisSpeechの音声を再生中'), 'Aivis playback starts');
  assert(await phase('レンが話しています')());
  await until(async () => (await levels())[1] > 0, 'Aivis output meter reacts to voice');
  await until(async () => /秒/.test(await text('talk-aivis')), 'Aivis response timing');
  assert.match(await text('user-transcript'), /仕事が終わった/);
  assert.match(await text('ren-transcript'), /おつかれさま/);
  assert.equal(transcriptionRequests, 1);
  await click('stop');
  await until(moving(false), 'mouth closes after Stop');
  assert(await phase('待機中')());
  assert.deepEqual(await levels(), [0, 0]);
  assert.equal(await interact('window.testMicrophones.every(track => track.readyState === "ended")'), true);
  console.log('PASS Aivis mic recording, mocked transcription and reply, playback, and stop');

  if (historyRoot) {
    await interact("document.getElementById('history-panel').open = true");
    assert.equal(await interact("document.getElementById('history-panel').open"), true);
    await click('listen-tab');
    assert.equal(await interact("document.getElementById('history-storage').getBoundingClientRect().height > 0"), true);
    await click('talk-tab');
    await interact(`document.querySelector('input[name=provider][value=live]').click();
      const conversationModeField = document.getElementById('talk-mode');
      conversationModeField.value = 'continuous'; conversationModeField.dispatchEvent(new Event('change'));`);
    assert.equal(await interact("document.getElementById('history-panel').hidden"), false);
    assert(await interact("document.getElementById('history-summarize').getBoundingClientRect().height > 0"));
    assert(await interact("document.getElementById('history-summarize').disabled"));
    assert.equal(await interact("document.getElementById('history-choose').disabled"), false);
    await click('history-choose');
    await until(async () => (await text('history-root')).toLowerCase() === historyRoot.toLowerCase(), 'requested history folder');
    assert.match(await text('history-location-status'), /保存先を設定しました/);
    assert.equal(await text('history-current'), '日常会話');
    assert.equal(fs.readdirSync(path.join(historyRoot, 'ren-asagiri')).length, 1);
    await click('history-root-folder');
    await until(() => openedHistoryFile === historyRoot, 'open root');
    await click('history-folder');
    await until(() => openedHistoryFile.includes('日常会話'), 'open daily thread');
    await interact("document.getElementById('history-quick').value = '+'; document.getElementById('history-quick').dispatchEvent(new Event('change'))");
    assert.equal(await interact('document.activeElement.id'), 'history-title');
    await savePanel('history-storage.png');
    await interact("document.getElementById('history-profile').value = 'テスト用プロフィール'");
    await click('history-save-agent');
    await until(async () => (await text('history-agent-status')).includes('オフ'), 'private profile stays local');
    await interact(`document.querySelector('input[name=provider][value=aivis]').click();
      document.getElementById('talk-mode').value = 'single';
      document.getElementById('talk-mode').dispatchEvent(new Event('change'));`);
    await interact("document.getElementById('history-title').value = 'Aivis会話履歴の動作確認（模擬音声）'");
    await click('history-create');
    await until(async () => (await text('history-current')).includes('動作確認'), 'create a history thread');
    const id = await interact("document.getElementById('history-list').value");
    assert(id);
    const folder = path.join(historyRoot, 'ren-asagiri', id);
    const transcript = path.join(folder, '会話履歴.md');
    const summary = path.join(folder, '要約.md');
    assert(fs.existsSync(transcript) && fs.existsSync(summary));
    await click('history-file');
    await until(() => openedHistoryFile?.toLowerCase() === transcript.toLowerCase(), 'open the selected Markdown file');
    await interact(`const memo = document.getElementById('history-memo');
      memo.value = '合成音声を使ったテストです。'; memo.dispatchEvent(new Event('input'));`);
    await click('history-save-memo');
    await until(async () => (await text('history-status')).includes('メモを保存'), 'save the thread memo');
    for (let turn = 0; turn < 2; turn++) {
      await click('talk');
      await until(activity('マイクがオン'), 'history microphone ready');
      await until(async () => (await levels())[0] > 0, 'history microphone signal');
      if (!automatic) {
        await pause(680);
        await click('talk');
      }
      await until(async () => (await text('history-status')).includes('に保存しました'), 'answered turn is saved');
      await until(phase('待機中'), 'history playback completes', 20000);
      assert.equal((fs.readFileSync(transcript, 'utf8').match(/\*\*あなた\*\*/g) ?? []).length, turn + 1);
      if (turn === 0) {
        assert(!JSON.stringify(lastAnswerInput).includes('テスト用プロフィール'));
        assert.equal(lookupCount,0);
        assert.equal(searchCount,0);
        await click('history-send');
        assert(await interact("document.getElementById('talk').disabled"));
        await click('history-save-agent');
        await until(async () => (await text('history-agent-status')).includes('オン'), 'profile sharing enabled');
        await click('history-summarize');
        await until(async () => (await text('history-summary')).includes('動作確認用'), 'manual summary');
        await click('history-close');
        await until(async () => (await text('history-current')).includes('自動作成'), 'close the thread');
        await interact(`document.getElementById('history-list').value = ${JSON.stringify(id)};
          document.getElementById('history-list').dispatchEvent(new Event('change'));`);
        await until(async () => (await text('history-status')).includes('に記録します'), 'resume the thread');
        assert.equal(await interact("document.getElementById('history-quick').value"), id);
        await interact("document.getElementById('history-query').value = '仕事'");
        await click('history-search');
        await until(async () => (await text('history-excerpt')).includes('仕事'), 'local search result');
        await click('history-use');
      }
    }
    assert(lastAnswerInput[0].content.includes('動作確認用の会話'));
    assert(lastAnswerInput[0].content.includes('第1往復'));
    assert(lastAnswerInput[0].content.includes('テスト用プロフィール'));
    assert.match(await text('history-memory'), /検索結果/);
    assert(lastAnswerInput[0].content.includes('合成音声を使ったテストです。'));
    assert(lastAnswerInput.some((message) => message.role === 'assistant'));
    if (capture) {
      await interact(`new Promise((painted) => {
        document.getElementById('history-panel').scrollIntoView();
        requestAnimationFrame(() => requestAnimationFrame(painted));
      })`);
      await savePanel('history-thread.png');
    }
    await click('history-auto');
    await until(() => interact('window.ren.history("state").then(state => state.automatic)'), 'enable automatic summary');
    await click('history-close');
    await until(() => summaryRequests === 2 && fs.readFileSync(summary, 'utf8').includes('summarized-turns: 2'), 'summary updates on close');
    assert(fs.readFileSync(summary, 'utf8').includes('合成音声を使ったテストです。'));
    console.log('PASS history at requested folder, two saved turns, resume context, manual and auto summaries, and user memo preservation');
  }

  const activeHistory = async () => path.join(historyRoot, 'ren-asagiri',
    await interact("document.getElementById('history-list').value"));
  async function checkSaved(turns, summaries) {
    const folder = await activeHistory();
    const read = (name) => fs.readFileSync(path.join(folder, name + '.md'), 'utf8');
    await until(() => read('要約').includes('summarized-turns: ' + turns), 'automatic summary at session end');
    assert.equal(summaryRequests, summaries);
    assert.equal(read('会話履歴').match(/\*\*あなた\*\*/g)?.length, turns);
    assert.equal(read('会話履歴').match(/\*\*レン\*\*/g)?.length, turns);
    assert(read('要約').includes('動作確認用'));
  }
  await interact("document.querySelector('input[name=provider][value=live]').click()");
  await click('talk');
  await until(activity('マイクがオン'), 'Live microphone ready');
  assert(await phase('聞き取り中')());
  await until(async () => (await levels())[0] > 0, 'Live input meter reacts to speech');
  await until(() => interact('window.mockIncoming?.()'), 'microphone signal received over WebRTC');
  if (automatic) await until(phase('回答準備中'), 'last silence closes the Live microphone');
  else await click('talk');
  assert(await phase('回答準備中')());
  assert.deepEqual(await levels(), [0, 0]);
  await interact('window.mockSpeak()');
  await until(moving(true), 'Live conversation playback');
  assert(await phase('レンが話しています')());
  await until(async () => (await levels())[1] > 0, 'Live output meter reacts to WebRTC playback');
  await savePanel('talk-speaking.png');
  await until(activity('続けて話しかけられます'), 'Live conversation response ends');
  assert(await phase('待機中')());
  assert.deepEqual(await levels(), [0, 0]);
  assert.match(await text('talk-live'), /秒/);
  assert.equal(liveRequests, 2);
  if (historyRoot) {
    await checkSaved(1, 3);
    assert.match(await text('history-current'), /^会話_/);
    await until(() => interact("!document.getElementById('history-summarize').disabled"), 'manual summary button ready');
    console.log('PASS Live one-shot creates a thread and automatically summarizes the first answer');
  }
  await savePanel('talk.png');
  await click('stop');
  await until(() => interact('window.mockClosed === 2'), 'conversation session closes');
  assert.equal(await interact('window.testMicrophones.every(track => track.readyState === "ended")'), true);
  console.log('PASS Live conversation microphone, audio round-trip, comparison metrics, and shutdown');
  if (continuous) {
    const accelerator = 'Ctrl+Alt+Shift+F11';
    const acceleratorConflict = 'Ctrl+Alt+Shift+F12';
    const compact = () => BrowserWindow.getAllWindows().find((window) =>
      window.webContents.getURL().endsWith('/conversation-compact.html'));
    const workArea = screen.getDisplayMatching(control.getNormalBounds()).workArea;
    const assertCompactBounds = (position) => {
      const { x, y, width, height } = compact().getBounds();
      const left = { left: 12, center: Math.round((workArea.width - 260) / 2), right: workArea.width - 260 - 12 };
      assert.deepEqual({ x, y, width, height },
        { x: workArea.x + left[position], y: workArea.y + workArea.height - 52 - 12, width: 260, height: 52 });
    };
    const setCompactPosition = (position) => interact(`(() => {
      const field = document.getElementById('compact-position');
      field.value = ${JSON.stringify(position)};
      field.dispatchEvent(new Event('change'));
    })()`);
    const compactPhase = (value) => async () => compact()?.isVisible() &&
      (await compact().webContents.executeJavaScript('document.querySelector("main").dataset.phase')) === value;
    const micCount = () => interact('window.testMicrophones.filter(track => track.readyState === "live").length');
    const pressShortcut = () => {
      if (nativeShortcut) {
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
          '$renKeys = New-Object -ComObject WScript.Shell; $renKeys.SendKeys("^%+{F11}")'], { windowsHide: true });
      } else shortcuts.get(accelerator)();
    };
    const setMode = (name) => interact(`(() => {
      const mode = document.getElementById('talk-mode');
      mode.value = ${JSON.stringify(name)};
      mode.dispatchEvent(new Event('change'));
    })()`);
    await interact(`document.getElementById('shortcut-keys').value = '${accelerator}'`);
    await click('save-shortcut');
    await until(() => globalShortcut.isRegistered(accelerator), 'Windows shortcut is registered');
    assert(globalShortcut.register(acceleratorConflict, () => {}));
    await interact(`document.getElementById('shortcut-keys').value = '${acceleratorConflict}'`);
    await click('save-shortcut');
    await until(async () => (await text('shortcut-help')).includes('登録できません'), 'shortcut collision is reported');
    assert(globalShortcut.isRegistered(accelerator));
    globalShortcut.unregister(acceleratorConflict);
    await interact(`document.getElementById('shortcut-keys').value = '${accelerator}'`);
    await click('save-shortcut');
    await until(async () => (await text('shortcut-help')).includes(accelerator), 'shortcut setting displayed');

    await setMode('continuous');
    await interact(`window.testControlled = true;
      const idle = document.getElementById('idle-seconds');
      idle.value = '5';
      idle.dispatchEvent(new Event('change'));`);
    control.minimize();
    await until(() => !control.isVisible(), 'minimized into the notification area');
    assert.equal(await micCount(), 0, 'minimizing never activates microphone');
    assert(!compact()?.isVisible());

    async function speak() {
      assert.equal(await micCount(), 1);
      await interact('window.testSignal(true)');
      await until(async () => (await levels())[0] > 0, 'controlled speech reaches input meter');
      await pause(500);
      await interact('window.testSignal(false)');
      await until(compactPhase('waiting'), 'compact shows answer preparation');
      assert.equal(await micCount(), 0, 'microphone released while answering');
    }
    const beforeAivis = transcriptionRequests;
    await interact("document.querySelector('input[name=provider][value=aivis]').click()");
    if (historyRoot) {
      await click('history-close');
      await until(async () => (await text('history-current')).includes('自動作成'), 'automatic thread on next answer');
    }
    pressShortcut();
    await until(compactPhase('listening'), 'shortcut starts hidden Aivis');
    assertCompactBounds('center');
    assert.equal(await compact().webContents.executeJavaScript(`(() => {
      const stop = document.getElementById('stop').getBoundingClientRect();
      return stop.width >= 56 && stop.height >= 36;
    })()`), true, 'stop keeps an accessible target in the smaller panel');
    await compact().webContents.executeJavaScript('document.getElementById("phase").click()');
    await until(() => control.isVisible() && !compact().isVisible(), 'clicking the state on the left opens the main window');
    assert.equal(await micCount(), 1, 'opening the main window keeps the conversation active');
    await setCompactPosition('right');
    control.minimize();
    await until(compactPhase('listening'), 'compact returns after opening main window');
    assertCompactBounds('right');
    for (let turn = 0; turn < 2; turn++) {
      await speak();
      await until(compactPhase('playing'), 'compact shows Aivis playback', 20000);
      assert.equal(await micCount(), 0);
      await until(compactPhase('listening'), 'Aivis resumes listening after playback', 20000);
    }
    assert.equal(transcriptionRequests, beforeAivis + 2);
    if (historyRoot) assert.equal(summaryRequests, 3, 'no summary during follow-up wait');
    await until(activity('連続対話を終了しました'), 'inactivity closes the microphone', 8000);
    assert.equal(await micCount(), 0);
    await until(() => !compact().isVisible(), 'compact hides after inactivity');
    if (historyRoot) {
      await checkSaved(2, 4);
      console.log('PASS Aivis continuous creates one thread, appends both turns, summarizes once on idle timeout');
    }

    const beforeLive = liveRequests;
    await setCompactPosition('left');
    await interact("document.querySelector('input[name=provider][value=live]').click()");
    pressShortcut();
    await until(compactPhase('listening'), 'shortcut starts hidden Live', 22000);
    if (historyRoot) {
      assert(JSON.stringify(latestLive.input).includes('動作確認用の会話'));
      assert(JSON.stringify(latestLive.input).includes('テスト用プロフィール'));
      assert(!JSON.stringify(latestLive.input).includes('第1往復'));
      assert.equal(latestLive.input.filter(entry => entry.role === 'assistant').length, 2);
      assert.match(await text('history-memory'), /直近2往復/);
    }
    assertCompactBounds('left');
    for (let turn = 0; turn < 2; turn++) {
      await speak();
      await interact('window.mockSpeak()');
      await until(compactPhase('playing'), 'compact shows Live playback');
      assert.equal(await micCount(), 0);
      await until(compactPhase('listening'), 'Live resumes listening after playback');
    }
    assert.equal(liveRequests, beforeLive + 1, 'both turns use the same GPT-Live session');
    if (capture) {
      const png = await compact().webContents.capturePage();
      fs.writeFileSync(path.join(cache, 'compact-listening.png'), png.toPNG());
    }
    await compact().webContents.executeJavaScript('document.getElementById("stop").click()');
    await until(() => !compact().isVisible(), 'compact stop hides panel');
    assert.equal(await micCount(), 0);
    await until(() => interact('window.mockClosed === 3'), 'compact stop closes the Live session');
    if (historyRoot) {
      await checkSaved(4, 5);
      console.log('PASS Live continuous appends to the same thread and summarizes once on compact stop');
    }
    pressShortcut();
    await until(compactPhase('listening'), 'shortcut restarts after compact stop', 22000);
    await pause(700);
    pressShortcut();
    await until(() => !compact().isVisible(), 'shortcut stops continuous mode');
    assert.equal(await micCount(), 0);
    assert.equal(control.isVisible(), false);
    if (historyRoot) await checkSaved(4, 5);
    if (historyRoot) {
      assert.equal(await interact("document.getElementById('talk-seconds').value"), '60');
      if (process.argv.includes('--long-turn')) {
        await interact("document.getElementById('talk-seconds').value = '23'; document.getElementById('talk-seconds').dispatchEvent(new Event('change'))");
      }
      await click('history-research');
      await until(async () => (await text('history-status')).includes('オンにしました'), 'auto lookup');
      for (const engine of ['aivis', 'live']) {
        await pause(750);
        const before = lookupCount;
        const question = '最初の頃に何を話した？';
        await interact("document.querySelector('input[name=provider][value=" + engine + "]').click()");
        if (engine === 'aivis') nextTranscript = question;
        pressShortcut();
        await until(compactPhase('listening'), 'start search cancellation', 22000);
        if (process.argv.includes('--long-turn')) {
          await interact('window.testSignal(true)');
          await pause(21100);
          assert(await compactPhase('listening')(), 'speech continues beyond 20 seconds');
          await until(compactPhase('waiting'), 'limit sends speech without a pause', 5000);
          await interact('window.testSignal(false)');
          console.log('PASS 23-second uninterrupted speech continues past 20 seconds and submits at the new limit', engine);
        } else await speak();
        if (engine === 'live') await interact('window.mockRecent(true,'+JSON.stringify(question)+')');
        await until(compactPhase('searching'), 'search in compact mode', 20000);
        assert(!control.isVisible());
        if (engine === 'aivis' && process.argv.includes('--screenshot')) {
          const png = await compact().webContents.capturePage();
          fs.writeFileSync(path.join(cache, 'compact-search.png'), png.toPNG());
        }
        await compact().webContents.executeJavaScript("document.getElementById('cancel-search').click()");
        await until(compactPhase('listening'), 'listening resumes after cancel', 20000);
        await pause(950);
        assert.equal(await micCount(),1);
        assert.equal(before,lookupCount);
        pressShortcut();
        await until(() => !compact().isVisible(), 'stop after cancellation');
        await checkSaved(4,5);
        console.log('PASS compact cancels and resumes without saving a phantom turn', engine);
      }
    }
    control.restore();
    control.show();
    if (historyRoot) {
      await interact("document.getElementById('history-panel').open = false; window.scrollTo(0,0)");
      await pause(250);
      await savePanel('history-controls.png');
      await click('history-record');
      await until(() => interact("document.getElementById('history-record').checked === false && !document.getElementById('history-record').disabled"), 'pause recording');
    }
    console.log('PASS background Aivis and Live two-turn conversations, quiet timeout, compact stop, native shortcut registration and conflict',
      nativeShortcut ? '(Windows key events)' : '(shortcut callback harness)');
  }
  if (automatic) {
    await control.loadURL(control.webContents.getURL());
    await until(() => interact(`document.getElementById('talk-tab').getAttribute('aria-selected') === 'true'`), 'restored conversation tab');
    assert.equal(await interact(`document.getElementById('auto-end').checked`), true);
    assert.equal(await interact(`document.getElementById('silence-seconds').value`), '0.9');
    assert.equal(await interact(`document.getElementById('live-voice').value`), 'custom');
    assert.equal(await interact(`document.getElementById('custom-voice-id').value`), testVoiceId);
    assert.equal(await interact(`document.querySelector('input[name=provider]:checked').value`), 'live');
    assert.equal(await interact(`document.getElementById('api-key').value`), '');
    if (historyRoot && continuous) {
      await until(() => interact("!document.getElementById('history-record').disabled"), 'restore recording setting');
      assert.equal(await interact("document.getElementById('history-record').checked"), false);
      assert.equal(await interact("document.getElementById('history-auto').checked"), true);
      assert.equal(await interact("document.getElementById('history-quick').value"), await interact("window.ren.history('state').then(s => s.selected)"));
      assert(await interact("document.getElementById('history-quick').value.length > 0"));
      console.log('PASS selected thread restored, profile opt-in and Live startup context');
    }
    if (continuous) {
      assert.equal(await interact(`document.getElementById('talk-mode').value`), 'continuous');
      assert.equal(await interact(`document.getElementById('idle-seconds').value`), '5');
      if (historyRoot && process.argv.includes('--long-turn')) assert.equal(await interact("document.getElementById('talk-seconds').value"), '23');
      assert.equal(await interact(`document.getElementById('shortcut-keys').value`), 'Ctrl+Alt+Shift+F11');
      assert.equal(await interact(`document.getElementById('compact-position').value`), 'left');
    }
    assert(await activity('話しかけてください')());
    await click('clear-custom-voice');
    assert.equal(await interact(`document.getElementById('live-voice').value`), 'shida');
    assert.equal(await interact(`document.getElementById('custom-voice-id').value`), '');
    assert.equal(await interact(`document.getElementById('custom-voice-option').disabled`), true);
    console.log('PASS user-entered custom voice is sent, restored after reload, and removable');
    console.log('PASS silence closes both paths automatically and preferences restore without opening the microphone');
  }
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
