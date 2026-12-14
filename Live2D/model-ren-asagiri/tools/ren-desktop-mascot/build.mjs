import { createHash } from 'node:crypto';
import { access, cp, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const cache = path.resolve(here, '../../.cache/ren-mascot-sdk');
const framework = path.join(cache, 'CubismWebFramework-198a3769c26ca3d7b600e932590433badd392edd');
const core = path.join(cache, 'live2dcubismcore.min.js');
const expectedCore = '8741f739779b5d5210872bd3d7d99f0f1e56e6c87409e7d26d6bb4b80aa1ef47';
const dist = path.join(here, 'dist');

await access(framework).catch(() => { throw new Error('Cubism SDK is missing. Run setup.ps1 first.'); });
const coreHash = createHash('sha256').update(await readFile(core)).digest('hex');
if (coreHash !== expectedCore) throw new Error('Unexpected Cubism Core checksum.');
await mkdir(dist, { recursive: true });
await cp(core, path.join(dist, 'live2dcubismcore.min.js'));
await cp(path.join(framework, 'Shaders', 'WebGL'), path.join(dist, 'shaders'), { recursive: true });
await cp(path.join(framework, 'LICENSE.md'), path.join(dist, 'CubismWebFramework-LICENSE.md'));
await build({
  absWorkingDir: here,
  entryPoints: ['ui/mascot.js', 'ui/control.js', 'ui/conversation.js'],
  outdir: dist,
  alias: { cubism: path.join(framework, 'src') },
  bundle: true,
  format: 'iife',
  target: 'chrome120',
});
