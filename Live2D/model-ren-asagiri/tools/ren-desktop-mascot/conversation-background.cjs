const path = require('node:path');
const { app, globalShortcut, Menu, powerMonitor, screen, Tray } = require('electron');

const panelSize = { width: 260, height: 52 };
const panelInset = 12;

function normalizeShortcut(value) {
  if (typeof value !== 'string' || value.length > 30) throw new Error('Alt+Vのような組み合わせを指定してください。');
  if (!value.trim()) return '';
  const parts = value.toUpperCase().split('+').map((part) => part.trim());
  const key = parts.pop();
  const modifiers = [['CTRL', 'Ctrl'], ['ALT', 'Alt'], ['SHIFT', 'Shift']];
  if (!/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(key) ||
      !parts.some((part) => part === 'CTRL' || part === 'ALT') ||
      parts.some((part) => !modifiers.some(([name]) => name === part)) || new Set(parts).size !== parts.length) {
    throw new Error('AltまたはCtrlと、英数字かF1〜F12を組み合わせてください。Shiftも追加できます。');
  }
  return [...modifiers.filter(([name]) => parts.includes(name)).map(([, label]) => label), key].join('+');
}

function conversationBackground(control, openWindow) {
  const tray = new Tray(path.join(__dirname, 'ui', 'conversation-tray.png'));
  let panel;
  let panelReady = false;
  let minimized = false;
  let shortcut = '';
  let lastKey = -Infinity;
  let panelPosition = 'center';
  let activity = { phase: 'idle', label: '' };
  let error = '';
  let errorTimer;
  const phases = new Set(['idle', 'preparing', 'listening', 'waiting', 'playing', 'searching']);
  const command = (name) => {
    if (!control.isDestroyed()) control.webContents.send('ren:background-command', name);
  };
  const showControl = () => {
    if (control.isDestroyed()) return;
    minimized = false;
    if (control.isMinimized()) control.restore();
    control.show();
    control.focus();
    render();
  };

  function render() {
    tray.setToolTip(activity.label ? `朝霧レン · ${activity.label}` : '朝霧レン AIアバター会話');
    if (!minimized || (activity.phase === 'idle' && !error)) {
      panel?.hide();
      return;
    }
    if (!panel) {
      panel = openWindow('conversation-compact.html', {
        ...panelSize, show: false, frame: false, transparent: true, hasShadow: false,
        resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true,
        title: '朝霧レン 会話状態',
      });
      panel.webContents.on('did-finish-load', () => {
        panelReady = true;
        render();
      });
      panel.on('closed', () => { panel = null; panelReady = false; });
    }
    if (!panelReady) return;
    const area = screen.getDisplayMatching(control.getNormalBounds()).workArea;
    const width = Math.min(panelSize.width, area.width);
    const freeWidth = area.width - width;
    const inset = Math.min(panelInset, Math.floor(freeWidth / 2));
    const offset = { left: inset, center: Math.round(freeWidth / 2), right: freeWidth - inset }[panelPosition];
    panel.setBounds({ x: area.x + offset, y: area.y + area.height - panelSize.height - panelInset,
      width, height: panelSize.height });
    panel.webContents.send('ren:compact-state', error && activity.phase === 'idle'
      ? { phase: 'error', label: error } : activity);
    if (!panel.isVisible()) panel.showInactive();
  }

  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '会話アプリを開く', click: showControl },
    { label: '会話を開始・切替', click: () => command('toggle') },
    { label: '会話を停止', click: () => command('stop') },
    { type: 'separator' },
    { label: '終了', click: () => app.quit() },
  ]));
  tray.on('click', showControl);
  control.on('minimize', () => {
    minimized = true;
    control.hide();
    render();
  });
  control.on('show', () => { minimized = false; render(); });
  const stopForPower = () => command('stop');
  powerMonitor.on('lock-screen', stopForPower);
  powerMonitor.on('suspend', stopForPower);
  render();

  return {
    showControl,
    setPanelPosition(value) {
      if (!['left', 'center', 'right'].includes(value)) return;
      panelPosition = value;
      render();
    },
    setShortcut(value) {
      const next = normalizeShortcut(value);
      if (next === shortcut) return shortcut;
      if (next && !globalShortcut.register(next, () => {
        const now = performance.now();
        const elapsed = now - lastKey;
        lastKey = now;
        if (elapsed > 650) command('toggle');
      })) throw new Error('このキーは登録できません。使用中の場合は別の組み合わせを選んでください。');
      if (shortcut) globalShortcut.unregister(shortcut);
      shortcut = next;
      lastKey = -Infinity;
      return shortcut;
    },
    update(phase, label) {
      if (typeof label !== 'string') return;
      if (phase === 'error') {
        error = label.slice(0, 150);
        clearTimeout(errorTimer);
        errorTimer = setTimeout(() => { error = ''; render(); }, 8500);
      } else if (phases.has(phase)) {
        if (phase !== 'idle') error = '';
        activity = { phase, label: label.slice(0, 30) };
      } else return;
      render();
    },
    fromPanel(sender, action) {
      if (sender !== panel?.webContents) return;
      if (action === 'open') showControl();
      if (action === 'cancel-search' && activity.phase === 'searching') command('cancel-search');
      if (action === 'stop') {
        error = '';
        command('stop');
        render();
      }
    },
    dispose() {
      clearTimeout(errorTimer);
      powerMonitor.removeListener('lock-screen', stopForPower);
      powerMonitor.removeListener('suspend', stopForPower);
      if (shortcut) globalShortcut.unregister(shortcut);
      panel?.destroy();
      tray.destroy();
    },
  };
}

module.exports = { conversationBackground };
