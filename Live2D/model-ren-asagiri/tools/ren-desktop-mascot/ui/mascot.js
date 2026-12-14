import { CubismFramework } from 'cubism/live2dcubismframework';
import { CubismUserModel } from 'cubism/model/cubismusermodel';
import { CubismMatrix44 } from 'cubism/math/cubismmatrix44';
import { measureRms, mouthOpening, profile } from './lip-sync.cjs';

const api = window.ren;
const canvas = document.querySelector('canvas');
const shaders = new URL('dist/shaders/', location.href).href;
const view = { avatar: null, tilt: 0, opening: 0, loaded: false };
let currentSession = 0;
let activeAudio = null;
let inputMode = 'chat';
const profiles = { chat: profile('chat'), mic: profile('mic'), file: profile('file') };
let audio;
let previousFrame;
let lastReport = 0;
let gl;
let voiceFrame;

const bytes = (value) => new Uint8Array(value).buffer;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = (current, target, seconds, response) =>
  current + (target - current) * (1 - Math.exp(-seconds / response));

function report(status, error = '', extra = {}) {
  api.report({ status, error, voice: '', notice: '', ...extra });
}

async function texture(data) {
  const image = await createImageBitmap(new Blob([data], { type: 'image/png' }), {
    premultiplyAlpha: 'premultiply',
  });
  try {
    if (image.width > gl.getParameter(gl.MAX_TEXTURE_SIZE) || image.height > gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
      throw new Error('GPUがこのモデルのテクスチャサイズに対応していません。');
    }
    const handle = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, handle);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) {
      gl.deleteTexture(handle);
      throw new Error('モデルのテクスチャをGPUへ読み込めませんでした。');
    }
    return handle;
  } finally {
    image.close();
  }
}

function projection(model) {
  let left = Infinity;
  let right = -Infinity;
  let bottom = Infinity;
  let top = -Infinity;
  for (let i = 0; i < model.getDrawableCount(); i++) {
    if (!model.getDrawableDynamicFlagIsVisible(i)) continue;
    const points = model.getDrawableVertices(i);
    for (let j = 0; j < points.length; j += 2) {
      left = Math.min(left, points[j]);
      right = Math.max(right, points[j]);
      bottom = Math.min(bottom, points[j + 1]);
      top = Math.max(top, points[j + 1]);
    }
  }
  if (!(right > left && top > bottom)) throw new Error('描画範囲を計算できませんでした。');
  const scale = Math.min(canvas.width * 0.84 / (right - left), canvas.height * 0.92 / (top - bottom));
  const x = 2 * scale / canvas.width;
  const y = 2 * scale / canvas.height;
  const matrix = new CubismMatrix44();
  matrix.setMatrix(Float32Array.of(
    x, 0, 0, 0, 0, y, 0, 0, 0, 0, 1, 0,
    -(left + right) * x / 2, -(bottom + top) * y / 2, 0, 1,
  ));
  return matrix;
}

class RenAvatar extends CubismUserModel {
  textures = [];
  expressions = new Map();
  currentExpression = 'neutral';

  async initialize(data) {
    this.loadModel(bytes(data.moc), true);
    this.model = this.getModel();
    if (!this.model) throw new Error('MOC3をCubism Coreで展開できませんでした。');
    const ids = new Map();
    for (let i = 0; i < this.model.getParameterCount(); i++) {
      ids.set(this.model.getParameterId(i).getString(), i);
    }
    this.mouth = ids.get('ParamMouthOpenY');
    this.mouthForm = ids.get('ParamMouthForm');
    this.angle = ids.get('ParamAngleZ');
    this.breath = ids.get('ParamBreath');
    if (this.mouth === undefined || this.angle === undefined) {
      throw new Error('モデルに口の開閉または頭の傾きのパラメーターがありません。');
    }
    if (data.expressions) {
      const neutral = new TextEncoder().encode(JSON.stringify({
        Type: 'Live2D Expression', FadeInTime: 0.22, FadeOutTime: 0.22, Parameters: [],
      }));
      this.expressions.set('neutral', this.loadExpression(neutral.buffer, neutral.byteLength, 'neutral'));
      for (const [name, file] of Object.entries(data.expressions)) {
        const expression = bytes(file);
        this.expressions.set(name, this.loadExpression(expression, expression.byteLength, name));
      }
    }
    const physics = bytes(data.physics);
    const settings = JSON.parse(new TextDecoder().decode(physics));
    const destinations = new Set(settings.PhysicsSettings.flatMap(
      (setting) => setting.Output.map((output) => output.Destination.Id),
    ));
    this.physicsOutputs = [...destinations].map((id) => ids.get(id)).filter((i) => i !== undefined);
    this.loadPhysics(physics, physics.byteLength);
    this._physics.stabilization(this.model);
    this.model.update();
    this.createRenderer(canvas.width, canvas.height);
    this.renderer = this.getRenderer();
    this.renderer.startUp(gl);
    this.renderer.setIsPremultipliedAlpha(true);
    this.renderer.setMvpMatrix(projection(this.model));
    for (const tex of data.textures) {
      this.textures.push(await texture(tex));
    }
    this.textures.forEach((handle, index) => this.renderer.bindTexture(index, handle));
  }

  draw(seconds, dt, expression = 'neutral') {
    if (this.expressions.size) {
      this.model.loadParameters();
      const name = this.expressions.has(expression) ? expression : 'neutral';
      if (this.currentExpression !== name) {
        this._expressionManager.startMotion(this.expressions.get(name), false);
        this.currentExpression = name;
      }
      this._expressionManager.updateMotion(this.model, dt);
    }
    this.model.setParameterValueByIndex(this.mouth, view.opening);
    this.model.setParameterValueByIndex(this.angle, view.tilt);
    if (this.breath !== undefined) {
      this.model.setParameterValueByIndex(this.breath, (1 + Math.sin(seconds * Math.PI / 3.2)) / 2);
    }
    this._physics.evaluate(this.model, dt);
    this.model.update();
    this.renderer.setRenderState(null, [0, 0, canvas.width, canvas.height]);
    this.renderer.drawModel(shaders);
  }

  measurements() {
    const hair = this.physicsOutputs.reduce((maximum, index) => {
      const amplitude = Math.max(Math.abs(this.model.getParameterMinimumValue(index)), Math.abs(this.model.getParameterMaximumValue(index)));
      return Math.max(maximum, amplitude ? Math.abs(this.model.getParameterValueByIndex(index)) / amplitude : 0);
    }, 0);
    return {
      hair: clamp(hair, 0, 1),
      tilt: this.model.getParameterValueByIndex(this.angle),
      mouth: this.model.getParameterValueByIndex(this.mouth),
      ...(this.expressions.size && this.mouthForm !== undefined
        ? { mouthForm: this.model.getParameterValueByIndex(this.mouthForm) } : {}),
    };
  }

  release() {
    for (const handle of this.textures) gl.deleteTexture(handle);
    this.textures = [];
    this._expressionManager?.stopAllMotions();
    for (const motion of this.expressions.values()) motion?.release();
    this.expressions.clear();
    super.release();
  }
}

function closeAudio() {
  const current = activeAudio;
  activeAudio = null;
  if (!current) return;
  if (current.stream) {
    for (const track of current.stream.getTracks()) track.stop();
    current.mute.disconnect();
  } else {
    current.source.onended = null;
    current.source.stop();
  }
  current.source.disconnect();
  current.analyser.disconnect();
}

function stop() {
  currentSession++;
  api.cancelSpeech();
  closeAudio();
}

async function microphone(deviceId, session) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: false,
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: false,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });
  if (session !== currentSession) {
    for (const track of stream.getTracks()) track.stop();
    return;
  }
  try {
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    const mute = audio.createGain();
    mute.gain.value = 0;
    source.connect(analyser);
    analyser.connect(mute);
    mute.connect(audio.destination);
    activeAudio = { mode: 'mic', source, analyser, stream, mute, begin: audio.currentTime,
      samples: new Float32Array(analyser.fftSize) };
    for (const track of stream.getAudioTracks()) {
      track.addEventListener('ended', () => {
        if (session !== currentSession) return;
        stop();
        report('ready', 'マイク入力が切断されました。', { input: 'mic' });
      }, { once: true });
    }
    report('listening', '', { input: 'mic' });
    navigator.mediaDevices.enumerateDevices().then((devices) => {
      if (session !== currentSession) return;
      api.report({ devices: devices
        .filter((device) => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default')
        .map((device, index) => ({ id: device.deviceId, label: device.label || `マイク ${index + 1}` })) });
    }).catch(() => { /* the current default input remains usable */ });
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw error;
  }
}

async function playback(input, session) {
  const speech = input.mode === 'chat' ? await api.speech(input.text, input.voice) : null;
  const data = speech?.wave ?? await api.audioFile();
  if (session !== currentSession) return;
  let buffer;
  try {
    buffer = await audio.decodeAudioData(bytes(data));
  } catch {
    throw new Error('音声をデコードできませんでした。対応形式とファイルの内容を確認してください。');
  }
  if (session !== currentSession) return;
  const source = audio.createBufferSource();
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  source.buffer = buffer;
  source.connect(analyser);
  analyser.connect(audio.destination);
  source.start();
  activeAudio = { mode: input.mode, source, analyser, begin: audio.currentTime,
    samples: new Float32Array(analyser.fftSize) };
  source.onended = () => {
    if (session !== currentSession) return;
    source.disconnect();
    analyser.disconnect();
    activeAudio = null;
    report('ready', '', { input: input.mode, voice: speech?.voice ?? '', notice: speech?.notice ?? '' });
  };
  report('playing', '', { input: input.mode, voice: speech?.voice ?? '', notice: speech?.notice ?? '' });
}

async function startAudio(input) {
  if (!view.loaded || !Object.hasOwn(profiles, input.mode)) return;
  stop();
  const session = currentSession;
  inputMode = input.mode;
  profiles[inputMode] = profile(inputMode, input.settings);
  report('preparing', '', { input: inputMode });
  try {
    audio ??= new AudioContext();
    await audio.resume();
    if (session !== currentSession) return;
    if (inputMode === 'mic') await microphone(input.device, session);
    else await playback(input, session);
  } catch (error) {
    if (session !== currentSession) return;
    closeAudio();
    const micErrors = {
      NotAllowedError: 'マイクを使えません。Windowsのマイクアクセス設定を確認してください。',
      NotFoundError: 'マイクが見つかりません。接続か入力デバイスを確認してください。',
      NotReadableError: 'マイクを開けません。別のアプリの使用状況を確認してください。',
      OverconstrainedError: '選択したマイクを使えません。既定のマイクを試してください。',
    };
    report('ready', (inputMode === 'mic' && micErrors[error.name]) || error.message, { input: inputMode });
  }
}

let manualTilt = 0;
function frame(now) {
  const dt = previousFrame === undefined ? 1 / 60 : clamp((now - previousFrame) / 1000, 0.001, 0.05);
  previousFrame = now;
  if (view.avatar) {
    const voice = voiceFrame && now - voiceFrame.at < 250 ? voiceFrame : null;
    let rms = voice?.rms ?? 0;
    if (activeAudio) {
      activeAudio.analyser.getFloatTimeDomainData(activeAudio.samples);
      rms = measureRms(activeAudio.samples);
    }
    view.opening = mouthOpening(view.opening, rms, dt, profiles[inputMode]);
    const amount = activeAudio?.mode === 'mic' ? Math.min(1, view.opening * 2) : 1;
    const speechTilt = activeAudio
      ? amount * 3.4 * Math.sin((audio.currentTime - activeAudio.begin) * 2.4)
      : voice?.speaking ? Math.min(1, view.opening * 3) * 1.8 * Math.sin(now / 460) : 0;
    view.tilt = ease(view.tilt, manualTilt + speechTilt, dt, 0.17);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    view.avatar.draw(now / 1000, dt, voice?.expression);
    if (now - lastReport > 64) {
      lastReport = now;
      api.report({ ...view.avatar.measurements(), rms });
    }
  }
  requestAnimationFrame(frame);
}

async function load() {
  const old = view.avatar;
  stop();
  view.loaded = false;
  view.opening = 0;
  manualTilt = 0;
  report('loading');
  let avatar;
  try {
    const data = await api.model();
    avatar = new RenAvatar();
    await avatar.initialize(data);
    view.avatar = avatar;
    view.loaded = true;
    api.report({ model: data.name });
    report('ready');
    old?.release();
  } catch (error) {
    avatar?.release();
    view.loaded = Boolean(old);
    report(old ? 'ready' : 'failed', error.message);
  }
}

function start() {
  try {
    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas.width = Math.round(window.innerWidth * dpr);
    canvas.height = Math.round(window.innerHeight * dpr);
    gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) throw new Error('WebGL 2を利用できません。');
    CubismFramework.startUp();
    CubismFramework.initialize();
    api.onCommand((action, value) => {
      if (action === 'startAudio') startAudio(value);
      if (action === 'tune' && Object.hasOwn(profiles, value.mode)) {
        profiles[value.mode] = profile(value.mode, value.settings);
      }
      if (action === 'tilt') manualTilt = value;
      if (action === 'conversationVoice') voiceFrame = { ...value, at: performance.now() };
      if (action === 'reload') load();
      if (action === 'stop' || action === 'switchInput') {
        stop();
        if (action === 'stop') manualTilt = 0;
        if (view.loaded) report('ready');
      }
    });
    load();
    requestAnimationFrame(frame);
  } catch (error) {
    report('failed', error.message);
  }
}

start();
