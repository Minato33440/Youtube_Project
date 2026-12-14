import { cp, mkdir, open, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const metadata = JSON.parse(await readFile(path.join(here, 'package.json'), 'utf8'));
const [output] = process.argv.slice(2);
const diagnostics = process.argv.slice(3).includes('--diagnostics');
if (!output) throw new Error('Usage: npm run package:conversation -- <staging-directory>');

const electron = path.join(here, 'node_modules', 'electron', 'dist');
const electronVersion = (await readFile(path.join(electron, 'version'), 'utf8')).trim().replace(/^v/, '');
if (electronVersion !== metadata.devDependencies.electron) {
  throw new Error(`Unexpected Electron version ${electronVersion}`);
}

const binary = await open(path.join(electron, 'electron.exe'), 'r');
try {
  const dosHeader = Buffer.alloc(64);
  const peHeader = Buffer.alloc(6);
  await binary.read(dosHeader, 0, dosHeader.length, 0);
  await binary.read(peHeader, 0, peHeader.length, dosHeader.readUInt32LE(0x3c));
  if (dosHeader.toString('ascii', 0, 2) !== 'MZ' || peHeader.readUInt32LE(0) !== 0x4550 ||
      peHeader.readUInt16LE(4) !== 0x8664) {
    throw new Error('Windows x64 Electron is required');
  }
} finally {
  await binary.close();
}

const releaseName = `Ren_AI_Avatar_Conversation_Windows_x64_v${metadata.version}`;
const staging = path.resolve(output);
await mkdir(staging, { recursive: true });
const destination = path.join(staging, releaseName);
await mkdir(destination);
const resources = path.join(destination, 'resources', 'app');
await mkdir(resources, { recursive: true });

const runtimeFiles = [
  'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll',
  'ffmpeg.dll', 'icudtl.dat', 'LICENSE', 'LICENSES.chromium.html', 'locales', 'resources.pak',
  'snapshot_blob.bin', 'v8_context_snapshot.bin', 'version', 'vk_swiftshader_icd.json',
  'vk_swiftshader.dll', 'vulkan-1.dll',
];
const productName = 'Ren AI Avatar Conversation';
const appFiles = ['main.cjs', 'preload.cjs', 'conversation.cjs', 'live-voice.cjs', 'speech.cjs', 'desktop-startup.cjs',
  'conversation-background.cjs', 'conversation-history.cjs', 'ui/conversation.html', 'ui/conversation.css', 'ui/conversation-tray.png',
  'ui/conversation-compact.html', 'ui/conversation-compact.css', 'ui/conversation-compact.js', 'ui/search-confirmation.cjs'];
await mkdir(path.join(resources, 'ui'));
await mkdir(path.join(resources, 'templates'));
appFiles.push('conversation-agent.cjs', 'memory-research.cjs', 'templates/Agent.md', 'templates/User_Profile.md');
if (diagnostics) appFiles.push('conversation-diagnostics.cjs');
await Promise.all([
  ...runtimeFiles.map((file) => cp(path.join(electron, file), path.join(destination, file), { recursive: true })),
  cp(path.join(electron, 'electron.exe'), path.join(destination, `${productName}.exe`)),
  cp(path.join(electron, 'electron_wer.dll'), path.join(destination, `${productName}_wer.dll`)),
  ...appFiles.map((file) => cp(path.join(here, file), path.join(resources, file))),
  writeFile(path.join(resources, 'package.json'), JSON.stringify({
    name: 'ren-ai-avatar-conversation', productName, version: metadata.version,
    main: 'main.cjs', private: true, renExternalViewer: true,
    ...(diagnostics ? { renDiagnostics: true } : {}),
  }, null, 2) + '\n'),
  build({
    absWorkingDir: here, entryPoints: ['ui/conversation.js'], outfile: path.join(resources, 'dist', 'conversation.js'),
    bundle: true, format: 'iife', target: 'chrome120',
  }),
]);

let guide = await readFile(path.join(here, 'release', 'START_HERE_JA.txt'), 'utf8');
if (diagnostics) guide += '\n■ テスト版の動作記録\n\n' +
  '時刻、音声方式、会話モード、検索・再送・タイムアウトなどの動作をPC内に記録します。会話本文、音声、検索内容、スレッド名、APIキーは含みません。\n' +
  '保存先は %APPDATA%\\Ren AI Avatar Conversation\\diagnostics です。動作ログは最大128 KiBずつ2ファイルで、古い分から入れ替わります。\n';
await writeFile(path.join(destination, 'はじめに.txt'), '\ufeff' + guide.replace(/\r?\n/g, '\r\n'));
console.log(destination);
