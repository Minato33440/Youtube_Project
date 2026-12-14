import { profile } from './lip-sync.cjs';

const api = window.ren;
const byId = (id) => document.getElementById(id);
const reply = byId('reply');
const speak = byId('speak');
const stop = byId('stop');
const model = byId('model');
const choose = byId('choose');
const tilt = byId('tilt');
const statusLabel = byId('status');
const errorLabel = byId('error');
const notice = byId('notice');
const deviceSelect = byId('mic-device');
const controls = [...document.querySelectorAll('[data-setting]')];
const modes = {
  chat: { action: '読み上げ', ready: '読み上げできます', preparing: '読み上げ音声を生成しています' },
  mic: { action: 'マイクを開始', ready: 'マイク入力を開始できます', preparing: 'マイクを開いています' },
  file: { action: '再生', ready: '音声ファイルを再生できます', preparing: '音声ファイルを読み込んでいます' },
};
const storageKey = 'ren-mascot-lip-sync-v1';
let saved;
try {
  saved = JSON.parse(localStorage.getItem(storageKey));
} catch {
  saved = null;
}
const profiles = Object.fromEntries(Object.keys(modes).map((key) => [key, profile(key, saved?.[key])]));
let mode = 'chat';
let received = { status: 'loading' };
let filename = '';
let deviceSignature = '';
let commandError = '';

function showError(message) {
  errorLabel.textContent = message;
  errorLabel.hidden = !message;
}

function updateAdjustments() {
  const settings = profiles[mode];
  const units = { gain: ' 倍', floor: ' dBFS', attack: ' ms', release: ' ms' };
  for (const control of controls) {
    const key = control.dataset.setting;
    control.value = settings[key];
    byId(key + '-value').value = settings[key] + units[key];
  }
}

function updateDevices(devices) {
  const signature = JSON.stringify(devices ?? []);
  if (deviceSignature === signature) return;
  const selected = deviceSelect.value;
  deviceSignature = signature;
  deviceSelect.replaceChildren(new Option('既定のマイク', ''),
    ...(devices ?? []).map(({ id, label }) => new Option(label, id)));
  if ([...deviceSelect.options].some((option) => option.value === selected)) deviceSelect.value = selected;
}

function render(state) {
  received = state;
  if (state.model) model.textContent = state.model;
  if (state.status === 'failed') model.textContent = 'モデル未選択';
  const active = ['preparing', 'playing', 'listening'].includes(state.status);
  const playing = state.input === 'chat' ? '読み上げ中' : '再生中';
  const statusText = {
    loading: 'モデルの読み込みを待っています',
    ready: modes[mode].ready,
    preparing: modes[state.input ?? mode].preparing,
    playing: state.voice ? playing + ' · ' + state.voice : playing,
    listening: 'マイク入力中',
    failed: 'モデルを読み込めませんでした',
  };
  if (statusLabel.textContent !== statusText[state.status]) statusLabel.textContent = statusText[state.status];
  const error = commandError || state.error || '';
  if (errorLabel.textContent !== error) showError(error);
  const message = mode === state.input ? state.notice ?? '' : '';
  if (notice.textContent !== message) notice.textContent = message;
  notice.hidden = !message;
  speak.textContent = modes[mode].action;
  speak.disabled = state.status !== 'ready' || (mode === 'chat' && !reply.value.trim()) ||
    (mode === 'file' && !filename);
  stop.disabled = !active && Number(tilt.value) === 0;
  choose.disabled = state.status === 'loading';
  tilt.disabled = state.status === 'loading' || state.status === 'failed';
  byId('voice').disabled = active;
  byId('choose-audio').disabled = active;
  deviceSelect.disabled = active;
  byId('angle').textContent = Math.round(state.tilt ?? 0) + '°';
  byId('mouth').value = state.mouth ?? 0;
  byId('hair').value = state.hair ?? 0;
  byId('level').value = state.rms > 0 ? Math.max(-65, Math.min(0, 20 * Math.log10(state.rms))) : -65;
  updateDevices(state.devices);
}

function run(action, value) {
  commandError = '';
  return api.action(action, value).catch((error) => {
    commandError = error.message;
    render(received);
  });
}

function tuningChanged() {
  updateAdjustments();
  run('tune', { mode, settings: profiles[mode] });
}

function saveProfiles() {
  localStorage.setItem(storageKey, JSON.stringify(profiles));
}

reply.addEventListener('input', () => render(received));
speak.addEventListener('click', () => {
  const input = { mode, settings: profiles[mode] };
  if (mode === 'chat') Object.assign(input, { text: reply.value.trim(), voice: byId('voice').value });
  if (mode === 'mic') input.device = deviceSelect.value;
  speak.disabled = true;
  run('startAudio', input);
});
stop.addEventListener('click', () => {
  tilt.value = '0';
  run('stop');
});
choose.addEventListener('click', () => {
  tilt.value = '0';
  run('choose');
});
byId('choose-audio').addEventListener('click', async () => {
  const selected = await run('chooseAudio');
  if (!selected) return;
  filename = selected;
  byId('filename').textContent = filename;
  render(received);
});
for (const select of document.querySelectorAll('input[name=source]')) {
  select.addEventListener('change', () => {
    if (!select.checked) return;
    mode = select.value;
    for (const key of Object.keys(modes)) byId('source-' + key).hidden = key !== mode;
    byId('sample').hidden = mode !== 'chat';
    run('switchInput');
    updateAdjustments();
    render(received);
  });
}
for (const control of controls) {
  control.addEventListener('input', () => {
    profiles[mode] = profile(mode, { ...profiles[mode], [control.dataset.setting]: Number(control.value) });
    tuningChanged();
  });
  control.addEventListener('change', saveProfiles);
}
byId('reset').addEventListener('click', () => {
  profiles[mode] = profile(mode);
  tuningChanged();
  saveProfiles();
});
byId('sample').addEventListener('click', () => {
  reply.value = 'こんにちは、朝霧レンです。今日の予定をまとめます。まずは、机の上を片付けましょう。次に、作業を一つ選んで、ゆっくり始めます。';
  render(received);
  reply.focus();
});
tilt.addEventListener('input', () => {
  run('tilt', Number(tilt.value));
  render(received);
});
byId('pin').addEventListener('change', (event) => run('pin', event.target.checked));
byId('click-through').addEventListener('change', (event) => run('clickThrough', event.target.checked));
api.onState(render);
api.state().then(render).catch((error) => showError(error.message));
updateAdjustments();
