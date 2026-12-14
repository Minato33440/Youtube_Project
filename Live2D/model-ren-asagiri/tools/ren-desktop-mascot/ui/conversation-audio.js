import { measureRms } from './lip-sync.cjs';

function analyser(context) {
  const node = context.createAnalyser();
  node.fftSize = 1024;
  const samples = new Float32Array(node.fftSize);
  return {
    node,
    level() {
      node.getFloatTimeDomainData(samples);
      return measureRms(samples);
    },
  };
}

export class ConversationAudio {
  constructor() {
    this.context = new AudioContext({ latencyHint: 'interactive' });
    this.output = analyser(this.context);
    this.output.node.connect(this.context.destination);
  }

  async resume(outputId) {
    if (this.context.state !== 'running') await this.context.resume();
    if (outputId === undefined) return;
    if (outputId === (this.context.sinkId || '')) return;
    if (!this.context.setSinkId) throw new Error('Windowsの音量ミキサーで、このアプリの出力先を選んでください。');
    try {
      await this.context.setSinkId(outputId);
    } catch {
      throw new Error('再生先を切り替えられませんでした。機器の接続かWindowsの音量ミキサーを確認してください。');
    }
  }

  async decode(wave) {
    return this.context.decodeAudioData(new Uint8Array(wave).buffer);
  }

  play(buffer, onEnded) {
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.output.node);
    const detach = () => {
      source.onended = null;
      source.disconnect();
    };
    source.onended = () => {
      detach();
      onEnded();
    };
    source.start();
    return () => {
      detach();
      source.stop();
    };
  }

  playTestTone(onEnded) {
    const sampleRate = this.context.sampleRate;
    const tone = this.context.createBuffer(1, Math.round(sampleRate * 0.7), sampleRate);
    const samples = tone.getChannelData(0);
    for (let index = 0; index < samples.length; index++) {
      const time = index / sampleRate;
      const noteTime = time % 0.35;
      const envelope = Math.max(0, Math.min(noteTime / 0.035, (0.27 - noteTime) / 0.075, 1));
      samples[index] = Math.sin(2 * Math.PI * (time < 0.35 ? 440 : 587) * noteTime) * envelope * 0.16;
    }
    return this.play(tone, onEnded);
  }

  attachMic(stream, destination) {
    const source = this.context.createMediaStreamSource(stream);
    const input = analyser(this.context);
    source.connect(input.node);
    if (destination) input.node.connect(destination);
    return {
      level: input.level,
      close() {
        source.disconnect();
        input.node.disconnect();
        for (const track of stream.getTracks()) track.stop();
      },
    };
  }

  close() {
    return this.context.close();
  }
}

export function startRecording(stream) {
  const format = 'audio/webm;codecs=opus';
  if (!MediaRecorder.isTypeSupported(format)) throw new Error('この環境では会話の音声を録音できません。');
  const recorder = new MediaRecorder(stream, { mimeType: format, audioBitsPerSecond: 64000 });
  const parts = [];
  const finished = new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    recorder.onstop = () => resolve(new Blob(parts, { type: 'audio/webm' }).arrayBuffer());
    recorder.onerror = () => reject(new Error('マイク音声を録音できませんでした。'));
  });
  // An error may arrive before the user's stop action starts awaiting the recording.
  finished.catch(() => {});
  recorder.start();
  return () => {
    if (recorder.state !== 'inactive') recorder.stop();
    return finished;
  };
}

function waitFor(promise, ms, signal, message) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    };
    const finish = (callback, value) => {
      cleanup();
      callback(value);
    };
    const abort = () => finish(reject, signal.reason);
    const timeout = setTimeout(() => finish(reject, new Error(message)), ms);
    signal.addEventListener('abort', abort, { once: true });
    promise.then((value) => finish(resolve, value), (error) => finish(reject, error));
    if (signal.aborted) abort();
  });
}

export class LiveAudioLink {
  constructor(audio, onEvent, playbackEnabled) {
    this.audio = audio;
    this.onEvent = onEvent;
    this.peer = new RTCPeerConnection();
    this.input = audio.context.createMediaStreamDestination();
    this.silence = audio.context.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.connect(this.input);
    this.silence.start();
    this.peer.addTrack(this.input.stream.getAudioTracks()[0], this.input.stream);
    this.gain = audio.context.createGain();
    this.output = analyser(audio.context);
    this.setPlayback(playbackEnabled);
    this.gain.connect(this.output.node).connect(audio.output.node);
    this.channel = this.peer.createDataChannel('oai-events');
    this.started = new Promise((resolve) => { this.acknowledgeStart = resolve; });
    this.channel.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data.type === 'session.started') this.acknowledgeStart();
      if (data.type === 'session.closed') this.acknowledgeClose?.();
      if (!this.closing) onEvent(data);
    });
    this.peer.addEventListener('track', ({ track }) => {
      if (track.kind !== 'audio' || this.closing) return;
      this.remote?.disconnect();
      const stream = new MediaStream([track]);
      // Chromium may leave a remote RTC track silent in Web Audio until a media element plays it.
      // Keep this element muted so the measured Web Audio output is the only audible copy.
      this.carrier ??= new Audio();
      this.carrier.muted = true;
      this.carrier.srcObject = stream;
      void this.carrier.play().catch(() => {});
      this.remote = audio.context.createMediaStreamSource(stream);
      this.remote.connect(this.gain);
    });
    this.peer.addEventListener('connectionstatechange', () => {
      if (['failed', 'closed'].includes(this.peer.connectionState) && !this.closing) {
        onEvent({ type: 'disconnected' });
      }
    });
  }

  async connect(requestOffer, signal) {
    const iceReady = () => {
      if (this.peer.iceGatheringState === 'complete') return Promise.resolve();
      let listener;
      const gathered = new Promise((resolve) => {
        listener = () => {
          if (this.peer.iceGatheringState === 'complete') resolve();
        };
        this.peer.addEventListener('icegatheringstatechange', listener);
        listener();
      });
      return waitFor(gathered, 8000, signal, '音声接続の準備がタイムアウトしました。')
        .finally(() => this.peer.removeEventListener('icegatheringstatechange', listener));
    };
    await this.peer.setLocalDescription(await this.peer.createOffer());
    await iceReady();
    signal.throwIfAborted();
    const sdp = await requestOffer(this.peer.localDescription.sdp);
    signal.throwIfAborted();
    const ready = new Promise((resolve, reject) => {
      this.channel.addEventListener('open', resolve, { once: true });
      this.channel.addEventListener('error', () => reject(new Error('GPT-Liveの音声接続を開けませんでした。')), { once: true });
    });
    // Register before applying the answer because the channel can open during negotiation.
    ready.catch(() => {});
    await this.peer.setRemoteDescription({ type: 'answer', sdp });
    await waitFor(Promise.all([ready, this.started]), 14000, signal, 'GPT-Liveの音声接続を確立できませんでした。');
  }

  sendCommentary(content, delegationId) {
    if (this.closing || this.channel.readyState !== 'open') throw new Error('GPT-Liveとの接続を確認してください。');
    const eventId = 'memory_' + crypto.randomUUID();
    this.channel.send(JSON.stringify({ type: 'session.commentary.append', event_id: eventId,
      delegation_id: delegationId, content }));
    return eventId;
  }

  setPlayback(enabled) {
    this.gain.gain.value = enabled ? 1 : 0;
  }

  close() {
    if (this.closing) return;
    this.closing = true;
    this.remote?.disconnect();
    if (this.carrier) {
      this.carrier.pause();
      this.carrier.srcObject = null;
    }
    this.gain.disconnect();
    this.output.node.disconnect();
    this.silence.disconnect();
    this.silence.stop();
    for (const track of this.input.stream.getTracks()) track.stop();
    const disconnect = () => {
      clearTimeout(timeout);
      this.channel.close();
      this.peer.close();
    };
    const timeout = setTimeout(disconnect, 1500);
    this.acknowledgeClose = disconnect;
    if (this.channel.readyState !== 'open') {
      disconnect();
      return;
    }
    try {
      this.channel.send(JSON.stringify({ type: 'session.close' }));
    } catch {
      disconnect();
    }
  }
}
