const { app, BrowserWindow, dialog, ipcMain, net, protocol, screen, session, shell } = require('electron');
const { mkdirSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { synthesize } = require('./speech.cjs');
const { createConversationService, expressionFiles } = require('./conversation.cjs');
const { desktopStartup } = require('./desktop-startup.cjs');
const { conversationBackground } = require('./conversation-background.cjs');
const { createConversationHistory } = require('./conversation-history.cjs');

const origin = 'ren://mascot';
const project = path.resolve(__dirname, '../..');
const externalViewer = require('./package.json').renExternalViewer === true;
const conversationMode = externalViewer || process.argv.includes('--conversation');
const profileName = conversationMode ? 'ren-conversation-profile' : 'ren-mascot-profile';
const defaultProfile = externalViewer
  ? path.join(app.getPath('appData'), 'Ren AI Avatar Conversation')
  : path.join(project, '.cache', profileName);
const cache = process.env.REN_MASCOT_PROFILE || defaultProfile;
const conversation = conversationMode ? createConversationService() : null;
const history = conversation ? createConversationHistory(cache, {
  modelId: 'ren-asagiri', summarize: conversation.summarizeHistory,
}) : null;
const desktop = externalViewer ? desktopStartup(cache) : null;
mkdirSync(cache, { recursive: true });
app.setPath('userData', cache);
if (conversationMode && require('./package.json').renDiagnostics === true) {
  const log = require('./conversation-diagnostics.cjs').createDiagnostics(cache);
  ipcMain.on('ren:diagnostic', (event, name, engine, continuous) => {
    if (control && !control.isDestroyed() && event.sender === control.webContents) log(name, engine, continuous);
  });
}
protocol.registerSchemesAsPrivileged([
  { scheme: 'ren', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const runtime = conversationMode ? 'Ren_basic' : 'Ren_base13';
const runtimePath = path.join('model', 'base_motion', 'runtime', runtime, runtime + '.model3.json');
const defaultPaths = [
  process.env.REN_MODEL3,
  path.join(project, runtimePath),
  path.resolve('C:/Python/REX_AI/Youtube_Project/Live2D/model-ren-asagiri', runtimePath),
].filter(Boolean);
const controlAssets = new Set([
  'control.html', 'mascot.html', 'control.css', 'mascot.css', 'conversation.html', 'conversation.css',
  'conversation-compact.html', 'conversation-compact.css', 'conversation-compact.js',
]);
const baseState = {
  model: '', status: 'loading', mouth: 0, tilt: 0, hair: 0, rms: 0,
  error: '', voice: '', notice: '', devices: [],
  externalViewer,
};
const audioExtensions = ['wav', 'mp3', 'ogg', 'flac'];
const maxAudioBytes = 64 * 1024 * 1024;

let overlay;
let control;
let modelPath;
let state = baseState;
let speechJob;
let audioPath;
let microphoneRequested = false;
let conversationMicrophoneRequested = false;
let background;

function within(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function assetRequest(request) {
  const url = new URL(request.url);
  const file = decodeURIComponent(url.pathname.slice(1));
  const directory = file.startsWith('dist/') ? __dirname : path.join(__dirname, 'ui');
  const target = path.resolve(directory, file);
  if (url.host !== 'mascot' || (!controlAssets.has(file) &&
    (!file.startsWith('dist/') || !within(path.join(__dirname, 'dist'), target)))) {
    return new Response(null, { status: 404 });
  }
  return net.fetch(pathToFileURL(target).href);
}

async function loadModelPackage(entry) {
  if (!entry || !/\.model3\.json$/i.test(entry)) {
    throw new Error('Cubismから書き出した .model3.json を選択してください。');
  }
  const realEntry = await fs.realpath(entry);
  const root = path.dirname(realEntry);
  const definition = (await fs.readFile(realEntry, 'utf8')).replace(/^\uFEFF/, '');
  const { FileReferences: refs } = JSON.parse(definition);
  if (!refs?.Moc || !refs.Physics || !Array.isArray(refs.Textures) || refs.Textures.length === 0) {
    throw new Error('MOC3・物理演算・テクスチャを含むモデルが必要です。');
  }
  const read = async (name) => {
    const realFile = await fs.realpath(path.resolve(root, name));
    if (!within(root, realFile)) throw new Error('モデルフォルダーの外にある参照は読み込めません。');
    return fs.readFile(realFile);
  };
  const [moc, physics, textures] = await Promise.all([
    read(refs.Moc), read(refs.Physics), Promise.all(refs.Textures.map(read)),
  ]);
  const expressions = {};
  if (conversationMode && Array.isArray(refs.Expressions)) {
    const files = new Set(refs.Expressions.map((expression) => expression.File));
    await Promise.all(Object.entries(expressionFiles).filter(([, file]) => files.has(file)).map(async ([key, file]) => {
      const expression = JSON.parse((await read(file)).toString('utf8').replace(/^\uFEFF/, ''));
      // The renderer takes mouth opening from the actual playback in this mode.
      expression.Parameters = expression.Parameters.filter((parameter) => parameter.Id !== 'ParamMouthOpenY');
      expressions[key] = Buffer.from(JSON.stringify(expression));
    }));
  }
  return {
    name: path.basename(realEntry).replace(/\.model3\.json$/i, ''), moc, physics, textures,
    ...(conversationMode ? { expressions } : {}),
  };
}

async function initialModel() {
  for (const candidate of defaultPaths) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return null;
}

function stopSpeech() {
  speechJob?.abort();
  speechJob = undefined;
}

function allowMicrophone(webContents, permission, requestOrigin) {
  if (!microphoneRequested || permission !== 'media' || !overlay || webContents !== overlay.webContents) {
    return false;
  }
  return [origin, origin + '/', origin + '/mascot.html'].includes(requestOrigin);
}

function isConversationPage(contents, requestOrigin) {
  return conversation && control && !control.isDestroyed() && contents === control.webContents &&
    [origin, origin + '/', origin + '/conversation.html'].includes(requestOrigin);
}

async function readAudioFile() {
  if (!audioPath) throw new Error('先に音声ファイルを選択してください。');
  const handle = await fs.open(audioPath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxAudioBytes) {
      throw new Error('64 MiB以下の音声ファイルを選択してください。');
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

function openWindow(url, options) {
  const win = new BrowserWindow({
    ...options,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.loadURL(origin + '/' + url).catch(console.error);
  return win;
}

function pushState(patch) {
  state = { ...state, ...patch };
  if (control && !control.isDestroyed()) control.webContents.send('ren:state', state);
}

function command(name, value) {
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('ren:command', name, value);
}

function requireSender(event, window) {
  if (!window || window.isDestroyed() || event.sender !== window.webContents) throw new Error('Invalid request origin');
}

ipcMain.handle('ren:model', (event) => {
  requireSender(event, overlay);
  return loadModelPackage(modelPath);
});
ipcMain.handle('ren:speech', async (event, text, voice) => {
  requireSender(event, overlay);
  if (typeof text !== 'string' || !text.trim() || text.length > 1200) throw new Error('テキストは1〜1200文字で入力してください。');
  if (!['aivis', 'windows'].includes(voice)) throw new Error('読み上げ音声を選択してください。');
  stopSpeech();
  const job = new AbortController();
  speechJob = job;
  try {
    return await synthesize(text, voice, job.signal);
  } finally {
    if (speechJob === job) speechJob = undefined;
  }
});
ipcMain.handle('ren:audioFile', (event) => {
  requireSender(event, overlay);
  return readAudioFile();
});
ipcMain.on('ren:cancelSpeech', (event) => {
  if (overlay && event.sender === overlay.webContents) stopSpeech();
});
ipcMain.on('ren:report', (event, patch) => {
  if (!overlay || event.sender !== overlay.webContents) return;
  if ((patch.input === 'mic' && patch.status === 'ready') || patch.status === 'failed') {
    microphoneRequested = false;
  }
  pushState(patch);
});
ipcMain.handle('ren:state', (event) => {
  requireSender(event, control);
  return state;
});

ipcMain.handle('ren:desktop', (event, action, value) => {
  requireSender(event, control);
  if (!desktop) throw new Error('この表示設定は配布版にあります。');
  return desktop.request(control, action, value);
});

ipcMain.handle('ren:conversation', (event, action, value) => {
  requireSender(event, control);
  if (!conversation) throw new Error('会話パネルから操作してください。');
  switch (action) {
    case 'hasKey': return conversation.hasKey();
    case 'setKey': return conversation.setKey(value);
    case 'previewAivis': return conversation.previewAivis(value);
    case 'research': return conversation.researchHistory(() => history.researchSource(value));
    case 'answerAivis':
    case 'openLive': {
      let memory;
      const thread = { context: async () => {
        const data = await history.session(value?.threadId, value?.excerpt);
        if (action === 'answerAivis' && data.autoSearch && typeof value?.researchScope === 'string') {
          data.researchScope = value.researchScope.slice(0, 100);
          data.summary = data.memo = '';
        }
        memory = { turns: (data.messages?.length ?? 0) / 2, summary: !!data.summary, memo: !!data.memo,
          profile: !!data.profile, excerpt: !!data.excerpt };
        if (data.researchScope) memory = { research: true, excerpt: !!data.excerpt };
        return data;
      } };
      if (action === 'openLive') return conversation.openLive(value, thread).then((sdp) => ({ sdp, memory }));
      return conversation.answerAivis(value, thread).then((result) => ({ ...result, memory }));
    }
    case 'cancel': conversation.cancel(); return;
    case 'permitMic': conversationMicrophoneRequested = value === true; return;
    case 'compactPosition': background?.setPanelPosition(value); return;
    case 'showAvatar':
      if (!overlay || overlay.isDestroyed()) return;
      if (value === true) overlay.showInactive();
      else overlay.hide();
      return;
    default: throw new Error('会話の操作を認識できませんでした。');
  }
});
ipcMain.handle('ren:history', async (event, action, value) => {
  requireSender(event, control);
  if (!history) throw new Error('マイク会話から操作してください。');
  switch (action) {
    case 'state': return history.state();
    case 'restore': return history.restore();
    case 'select': return history.select(value);
    case 'agent': return history.agent();
    case 'saveAgent': return history.saveAgent(value);
    case 'researchSetting': return history.setResearch(value);
    case 'search': return history.search(value?.id, value?.query, value?.before);
    case 'recent': return history.recent(value?.id);
    case 'folder': {
      const error = await shell.openPath(await history.folder(value));
      if (error) throw new Error('フォルダーを開けませんでした。');
      return;
    }
    case 'choose': {
      const { canceled, filePaths } = await dialog.showOpenDialog(control, {
        title: '会話履歴の保存先を選ぶ', properties: ['openDirectory'],
      });
      return canceled ? null : history.configure(filePaths[0]);
    }
    case 'automatic': return history.automatic(value);
    case 'recording': return history.recording(value);
    case 'append':
      await history.append(value?.id, value);
      return history.open(value.id);
    case 'create': return history.create(value);
    case 'open': return history.open(value);
    case 'memo': return history.memo(value?.id, value?.memo);
    case 'summarize': return history.updateSummary(value?.id, value?.automatic === true);
    case 'openFile': {
      const error = await shell.openPath(await history.transcript(value));
      if (error) throw new Error('Markdownを開けませんでした。Windowsで既定のエディターを選んでください。');
      return;
    }
    default: throw new Error('会話履歴の操作を認識できませんでした。');
  }
});
ipcMain.handle('ren:conversation-shortcut', (event, value) => {
  requireSender(event, control);
  if (!background) throw new Error('会話アプリから操作してください。');
  return background.setShortcut(value);
});
ipcMain.on('ren:background-state', (event, phase, label) => {
  if (control && event.sender === control.webContents) background?.update(phase, label);
});
ipcMain.on('ren:compact-action', (event, action) => background?.fromPanel(event.sender, action));
ipcMain.on('ren:avatar-voice', (event, rms, expression, speaking) => {
  if (externalViewer || !conversation || !control || control.isDestroyed() || event.sender !== control.webContents ||
      !Number.isFinite(rms)) return;
  command('conversationVoice', {
    rms: Math.max(0, Math.min(1, rms)),
    expression: Object.hasOwn(expressionFiles, expression) ? expression : 'neutral',
    speaking: speaking === true,
  });
});

ipcMain.handle('ren:action', async (event, action, value) => {
  requireSender(event, control);
  if (externalViewer) throw new Error('モデルの表示はVTube Studioまたはnizima LIVEで設定してください。');
  switch (action) {
    case 'choose': {
      const { filePaths, canceled } = await dialog.showOpenDialog(control, {
        title: 'Live2Dの model3.json を開く',
        defaultPath: modelPath,
        filters: [{ name: 'Live2D model3.json', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (canceled) return;
      if (!/\.model3\.json$/i.test(filePaths[0])) throw new Error('.model3.json を選んでください。');
      modelPath = filePaths[0];
      microphoneRequested = false;
      command('reload');
      return true;
    }
    case 'chooseAudio': {
      const { filePaths, canceled } = await dialog.showOpenDialog(control, {
        title: '口パクに使う音声ファイル',
        defaultPath: audioPath,
        filters: [{ name: '音声ファイル', extensions: audioExtensions }],
        properties: ['openFile'],
      });
      if (canceled) return null;
      const file = filePaths[0];
      if (!audioExtensions.includes(path.extname(file).slice(1).toLowerCase())) {
        throw new Error('WAV、MP3、OGG、FLACの音声ファイルを選択してください。');
      }
      const stat = await fs.stat(file);
      if (!stat.isFile() || !stat.size || stat.size > maxAudioBytes) {
        throw new Error('64 MiB以下の音声ファイルを選択してください。');
      }
      audioPath = file;
      return path.basename(file);
    }
    case 'startAudio':
      if (!['chat', 'file', 'mic'].includes(value?.mode)) return;
      microphoneRequested = value.mode === 'mic';
      command('startAudio', value);
      return;
    case 'tune':
      command('tune', value);
      return;
    case 'switchInput':
      microphoneRequested = false;
      command('switchInput');
      return;
    case 'stop':
      microphoneRequested = false;
      command('stop');
      return;
    case 'tilt':
      if (Number.isFinite(value)) command('tilt', Math.max(-12, Math.min(12, value)));
      return;
    case 'pin':
      overlay.setAlwaysOnTop(value === true);
      if (value === true) {
        overlay.showInactive();
        overlay.moveTop();
      }
      return;
    case 'clickThrough':
      overlay.setIgnoreMouseEvents(value === true);
      return;
  }
});

async function launch() {
  protocol.handle('ren', assetRequest);
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const conversationPage = isConversationPage(contents, requestingOrigin);
    if (conversationPage && permission === 'speaker-selection') return true;
    if (conversationPage && permission === 'media') return conversationMicrophoneRequested && details.mediaType !== 'video';
    return details.mediaType === 'audio' && allowMicrophone(contents, permission, requestingOrigin);
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestOrigin = details.securityOrigin || details.requestingUrl;
    const conversationPage = isConversationPage(contents, requestOrigin);
    if (conversationPage && permission === 'speaker-selection') return callback(true);
    const audioOnly = details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio';
    callback(audioOnly && (conversationPage && permission === 'media'
      ? conversationMicrophoneRequested : allowMicrophone(contents, permission, requestOrigin)));
  });
  if (!externalViewer) modelPath = await initialModel();
  const area = screen.getPrimaryDisplay().workArea;
  const height = Math.min(690, Math.max(400, area.height - 32));
  const width = Math.min(390, Math.round(height * 0.57));
  const controlWidth = Math.min(conversationMode ? 680 : 555, area.width);
  const controlHeight = Math.min(conversationMode ? 850 : 795, area.height);
  const gap = 22;
  const totalWidth = externalViewer ? controlWidth : controlWidth + gap + width;
  const panelX = area.x + Math.max(0, Math.floor((area.width - totalWidth) / 2));
  const mascotX = Math.min(area.x + area.width - width, panelX + controlWidth + gap);
  if (!externalViewer) {
    overlay = openWindow('mascot.html', {
      title: '朝霧レン マスコット',
      width, height, x: mascotX, y: area.y + Math.max(0, Math.floor((area.height - height) / 2)),
      transparent: true, frame: false, resizable: false, hasShadow: false,
      alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#00000000',
    });
  }
  control = openWindow(conversationMode ? 'conversation.html' : 'control.html', {
    title: conversationMode ? '朝霧レン AIアバター会話' : '朝霧レン 読み上げ',
    width: controlWidth, height: controlHeight,
    x: panelX,
    y: area.y + Math.max(0, Math.floor((area.height - controlHeight) / 2)),
    minWidth: Math.min(420, area.width), minHeight: Math.min(570, area.height),
    autoHideMenuBar: true, backgroundColor: conversationMode ? '#10182a' : '#f7f6fc',
  });
  control.on('closed', () => app.quit());
  overlay?.on('closed', () => app.quit());
  if (conversationMode) {
    background = conversationBackground(control, openWindow);
    control.webContents.on('render-process-gone', () => app.quit());
  }
  if (desktop) void desktop.launch(true).catch((error) => pushState({ desktopError: error.message }));
}

app.on('second-instance', () => {
  if (background) return background.showControl();
  if (!control || control.isDestroyed()) return;
  if (control.isMinimized()) control.restore();
  control.show();
  control.focus();
});
app.on('before-quit', () => {
  stopSpeech();
  conversation?.cancel();
  background?.dispose();
  background = undefined;
});

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(launch).catch((error) => {
    dialog.showErrorBox('朝霧レンを起動できません', error.message);
    app.quit();
  });
} else {
  app.quit();
}
