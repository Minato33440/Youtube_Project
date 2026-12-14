const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app, BrowserWindow, dialog } = require('electron');
const { setTimeout: pause } = require('node:timers/promises');

const realMic = process.argv.includes('--real-mic');
const cache = path.resolve(__dirname, '../../../.cache/ren-mascot-smoke');
fs.mkdirSync(cache, { recursive: true });
process.env.REN_MASCOT_PROFILE = path.join(cache, 'profile');
const testAudio = path.join(cache, 'sample.wav');
const sampleRate = 48000;
const frameCount = sampleRate * 2;
const wave = Buffer.alloc(44 + frameCount * 2);
wave.write('RIFF');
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
wave.writeUInt32LE(frameCount * 2, 40);
for (let frame = 0; frame < sampleRate * 1.5; frame++) {
  wave.writeInt16LE(Math.round(7200 * Math.sin(2 * Math.PI * frame * 440 / sampleRate)), 44 + frame * 2);
}
fs.writeFileSync(testAudio, wave);
const audioFiles = [testAudio];
if (process.argv.includes('--all-formats')) {
  for (const format of ['mp3', 'ogg', 'flac']) {
    const target = path.join(cache, 'sample.' + format);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', testAudio, target],
      { windowsHide: true });
    audioFiles.push(target);
  }
}

if (!realMic) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-file-for-fake-audio-capture', testAudio);
}
let selectedAudio = testAudio;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedAudio] });
dialog.showErrorBox = (title, message) => console.error(title, message);
app.on('browser-window-created', (_event, window) => {
  window.webContents.setAudioMuted(true);
});
require('../main.cjs');

async function until(check, description, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await pause(40);
  }
  throw new Error('Timed out: ' + description);
}

app.whenReady().then(async () => {
  const control = await until(() => BrowserWindow.getAllWindows().find(
    (window) => window.webContents.getURL().endsWith('/control.html')), 'control window');
  const overlay = await until(() => BrowserWindow.getAllWindows().find(
    (window) => window.webContents.getURL().endsWith('/mascot.html')), 'mascot window');
  const interact = (code) => control.webContents.executeJavaScript(code);
  const snapshot = () => interact(`(() => {
    const get = (id) => document.getElementById(id);
    return { model: get('model').textContent, status: get('status').textContent, mouth: get('mouth').value,
      level: get('level').value, gain: get('gain').value, floor: get('floor').value, error: get('error').textContent };
  })()`);
  const click = (id) => interact(`document.getElementById(${JSON.stringify(id)}).click()`);
  const select = (mode) => interact(`document.querySelector('input[value="${mode}"]').click()`);
  const closed = async () => (await snapshot()).mouth === 0;
  const stateIncludes = (substring) => async () => (await snapshot()).status.includes(substring);

  await until(stateIncludes('読み上げできます'), 'Live2D ready', 12000);
  assert.equal((await snapshot()).model, 'Ren_base13');
  await click('sample');
  await click('speak');
  await until(stateIncludes('読み上げ中'), 'chat audio', 50000);
  const voice = (await snapshot()).status;
  if (process.env.REN_EXPECT_AIVIS) assert.match(voice, /にせ ＋0\.08/);
  await until(async () => (await snapshot()).mouth > 0.10, 'chat lip sync');
  await click('stop');
  await until(closed, 'chat stop closes mouth');
  console.log('PASS chat:', voice);

  await select('file');
  for (const file of audioFiles) {
    selectedAudio = file;
    await click('choose-audio');
    const name = JSON.stringify(path.basename(file));
    await until(() => interact(`document.getElementById('filename').textContent === ${name} &&
      !document.getElementById('speak').disabled`), 'selected ' + file);
    await click('speak');
    await until(stateIncludes('再生中'), 'file playback');
    await until(async () => (await snapshot()).mouth > 0.10, 'file lip sync');
    await until(stateIncludes('音声ファイルを再生できます'), 'file natural end');
    await until(closed, 'file natural end closes mouth');
  }
  await interact(`(() => {
    const gain = document.getElementById('gain');
    gain.value = 13;
    gain.dispatchEvent(new Event('input', { bubbles: true }));
    gain.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await select('chat');
  assert.equal((await snapshot()).gain, '7.5');
  await select('file');
  assert.equal((await snapshot()).gain, '13');
  await control.webContents.reloadIgnoringCache();
  await until(stateIncludes('読み上げできます'), 'control reopened');
  await select('file');
  assert.equal((await snapshot()).gain, '13');
  console.log('PASS file:', audioFiles.map((file) => path.extname(file).slice(1).toUpperCase()).join(', '),
    'natural close, independent persisted gain');

  await overlay.webContents.executeJavaScript(`(() => {
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.smokeTracks = [];
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await getMedia(constraints);
      window.smokeTracks.push(...stream.getAudioTracks());
      return stream;
    };
  })()`);
  await select('mic');
  await until(stateIncludes('マイク入力を開始できます'), 'mic mode');
  await click('speak');
  try {
    await until(stateIncludes('マイク入力中'), 'mic started', 9000);
  } catch (error) {
    throw new Error(`${error.message}. ${JSON.stringify(await snapshot())}`);
  }
  if (!realMic) await until(async () => (await snapshot()).mouth > 0.10, 'fake mic lip sync');
  assert.equal(await overlay.webContents.executeJavaScript('window.smokeTracks.filter(t => t.readyState === "live").length'), 1);
  await select('chat');
  await until(closed, 'switch away from mic closes mouth');
  await until(() => overlay.webContents.executeJavaScript(
    'window.smokeTracks.length > 0 && window.smokeTracks.every(t => t.readyState === "ended")'), 'mic released');
  console.log('PASS mic:', realMic ? 'physical device opened and released' : 'fake signal drove mouth and stream released');
  app.exit(0);
}).catch((error) => {
  console.error(error);
  app.exit(1);
});
