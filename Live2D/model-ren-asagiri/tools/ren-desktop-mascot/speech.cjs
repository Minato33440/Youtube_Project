const { spawn } = require('node:child_process');
const path = require('node:path');

const aivisOrigin = 'http://127.0.0.1:10101';
const niseSpeaker = 'bf56410a-d8e6-430d-a477-f789e16206d3';
const nisePitch = 0.08;

function validWave(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('生成した音声をWAVとして再生できません。');
  }
  return buffer;
}

async function aivisSpeech(text, signal, fetcher = fetch) {
  const request = async (route, options) => {
    const response = await fetcher(aivisOrigin + route, { redirect: 'error', signal, ...options });
    if (!response.ok) throw new Error(`AivisSpeech HTTP ${response.status}`);
    return response;
  };
  const speakers = await (await request('/speakers')).json();
  const speaker = speakers.find((candidate) => candidate.speaker_uuid === niseSpeaker);
  const normal = speaker?.styles.find((style) => style.name === 'ノーマル' && style.type === 'talk');
  if (!normal) throw new Error('AivisSpeechに「にせ」が見つかりません。');
  const params = new URLSearchParams({ text, speaker: String(normal.id) });
  const query = await (await request('/audio_query?' + params, { method: 'POST' })).json();
  const response = await request('/synthesis?' + new URLSearchParams({ speaker: String(normal.id) }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...query, pitchScale: nisePitch }),
  });
  return validWave(Buffer.from(await response.arrayBuffer()));
}

function windowsSpeech(text, signal) {
  return new Promise((resolve, reject) => {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows',
      'System32/WindowsPowerShell/v1.0/powershell.exe');
    const child = spawn(powershell, [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-File', path.join(__dirname, 'speech.ps1'),
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], signal });
    const output = [];
    const errors = [];
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => errors.push(chunk));
    child.stdin.on('error', () => { /* close reports synthesis and policy failures */ });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(Buffer.concat(errors).toString('utf8').trim() ||
        'Windowsの読み上げを開始できませんでした。'));
      try {
        resolve(validWave(Buffer.concat(output)));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(text, 'utf8');
  });
}

async function synthesize(text, provider, cancel) {
  if (provider === 'aivis') {
    try {
      const wave = await aivisSpeech(text, AbortSignal.any([cancel, AbortSignal.timeout(25000)]));
      return { wave, voice: 'AivisSpeech · にせ ＋0.08' };
    } catch {
      cancel.throwIfAborted();
    }
  }
  const wave = await windowsSpeech(text, AbortSignal.any([cancel, AbortSignal.timeout(22000)]));
  return {
    wave,
    voice: 'Windowsの日本語音声',
    notice: provider === 'aivis' ? 'AivisSpeechの「にせ」を利用できないため、Windows音声で再生します。' : '',
  };
}

module.exports = { aivisSpeech, synthesize };
