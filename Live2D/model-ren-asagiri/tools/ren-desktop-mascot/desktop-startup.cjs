const { app, dialog } = require('electron');
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const runFile = promisify(execFile);
const slots = ['renderer', 'obs', 'overlay'];
const loginItem = { name: 'Ren AI Avatar Conversation', path: process.execPath, args: [] };

async function executable(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.exe$/i.test(file)) {
    throw new Error('Windowsアプリの実行ファイル（.exe）を選んでください。');
  }
  const target = await fs.realpath(file);
  if (!(await fs.stat(target)).isFile() || !/\.exe$/i.test(target) ||
      target.toLowerCase() === process.execPath.toLowerCase()) {
    throw new Error('表示用アプリの実行ファイル（.exe）を選んでください。');
  }
  return target;
}

async function startProgram(file) {
  const target = await executable(file);
  const name = path.basename(target).toLowerCase();
  const tasklist = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe');
  const { stdout } = await runFile(tasklist, ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${name}`],
    { windowsHide: true, timeout: 8000 });
  if (stdout.toLowerCase().split(/\r?\n/).some((line) => line.startsWith(`"${name}",`))) return;
  await new Promise((resolve, reject) => {
    const child = spawn(target, [], { cwd: path.dirname(target), detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function desktopStartup(profile) {
  const configFile = path.join(profile, 'desktop-startup.json');
  const canSetLogin = process.platform === 'win32' && app.isPackaged && !process.env.REN_MASCOT_PROFILE;
  let pendingLaunch;
  let update = Promise.resolve();

  async function config() {
    try {
      const data = JSON.parse(await fs.readFile(configFile, 'utf8'));
      return { auto: data.auto === true, renderer: data.renderer || '', obs: data.obs || '', overlay: data.overlay || '' };
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
      return { auto: false, renderer: '', obs: '', overlay: '' };
    }
  }

  async function state() {
    const data = await config();
    return { ...data, canSetLogin, atLogin: canSetLogin && app.getLoginItemSettings(loginItem).executableWillLaunchAtLogin };
  }

  function change(patch) {
    const result = update.then(async () => {
      const data = { ...await config(), ...patch };
      if (!data.renderer || !data.overlay) data.auto = false;
      await fs.writeFile(configFile + '.tmp', JSON.stringify(data), 'utf8');
      await fs.rename(configFile + '.tmp', configFile);
      return state();
    });
    update = result.catch(() => {});
    return result;
  }

  function launch(automatic) {
    pendingLaunch ??= (async () => {
      const data = await config();
      if (automatic && !data.auto) return false;
      if (!data.renderer || !data.overlay) throw new Error('モデル表示アプリとSpout2OverlayHUDを選んでください。');
      for (const file of slots.map((slot) => data[slot]).filter(Boolean)) {
        try { await startProgram(file); } catch {
          throw new Error(`「${path.basename(file)}」を起動できません。ファイルの場所と起動設定を確認してください。`);
        }
      }
      return true;
    })().finally(() => { pendingLaunch = undefined; });
    return pendingLaunch;
  }

  async function request(window, action, value) {
    switch (action) {
      case 'state': return state();
      case 'open': return launch(false);
      case 'automatic': return change({ auto: value === true });
      case 'login': {
        if (!canSetLogin) throw new Error('展開した配布版から設定してください。');
        app.setLoginItemSettings({ ...loginItem, openAtLogin: value === true });
        const result = await state();
        if (result.atLogin !== (value === true)) throw new Error('Windowsのスタートアップ設定を確認してください。');
        return result;
      }
      case 'choose': {
        if (!slots.includes(value)) throw new Error('表示用アプリの種類を認識できませんでした。');
        const data = await config();
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
          title: '表示用アプリを選ぶ', defaultPath: data[value] || undefined,
          filters: [{ name: 'Windowsアプリ', extensions: ['exe'] }], properties: ['openFile'],
        });
        return canceled ? state() : change({ [value]: await executable(filePaths[0]) });
      }
      case 'clear':
        if (!slots.includes(value)) throw new Error('表示用アプリの種類を認識できませんでした。');
        return change({ [value]: '' });
      default: throw new Error('デスクトップ表示の操作を認識できませんでした。');
    }
  }

  return { launch, request };
}

module.exports = { desktopStartup };
