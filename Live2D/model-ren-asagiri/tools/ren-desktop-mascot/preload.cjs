const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ren', {
  model: () => ipcRenderer.invoke('ren:model'),
  speech: (text, voice) => ipcRenderer.invoke('ren:speech', text, voice),
  audioFile: () => ipcRenderer.invoke('ren:audioFile'),
  cancelSpeech: () => ipcRenderer.send('ren:cancelSpeech'),
  report: (state) => ipcRenderer.send('ren:report', state),
  state: () => ipcRenderer.invoke('ren:state'),
  action: (name, value) => ipcRenderer.invoke('ren:action', name, value),
  conversation: (name, value) => ipcRenderer.invoke('ren:conversation', name, value),
  diagnostic: (name, engine, continuous) => ipcRenderer.send('ren:diagnostic', name, engine, continuous),
  history: (name, value) => ipcRenderer.invoke('ren:history', name, value),
  desktop: (name, value) => ipcRenderer.invoke('ren:desktop', name, value),
  setConversationShortcut: (value) => ipcRenderer.invoke('ren:conversation-shortcut', value),
  backgroundState: (phase, label) => ipcRenderer.send('ren:background-state', phase, label),
  onBackgroundCommand: (callback) => {
    ipcRenderer.on('ren:background-command', (_event, command) => callback(command));
  },
  compactAction: (action) => ipcRenderer.send('ren:compact-action', action),
  onCompactState: (callback) => {
    ipcRenderer.on('ren:compact-state', (_event, state) => callback(state));
  },
  avatarVoice: (rms, expression, speaking) => {
    ipcRenderer.send('ren:avatar-voice', rms, expression, speaking);
  },
  onState: (callback) => {
    ipcRenderer.on('ren:state', (_event, state) => callback(state));
  },
  onCommand: (callback) => {
    ipcRenderer.on('ren:command', (_event, name, value) => callback(name, value));
  },
});
