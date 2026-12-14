const fs = require('node:fs/promises');
const path = require('node:path');

// This module is included only in a diagnostic build. Never serialize the IPC
// payload, an exception, or IDs received from a provider.
const events = new Set([
  'listen', 'search', 'cancel', 'search-timeout', 'search-error', 'search-done',
  'delegated', 'late-id', 'sent', 'sent-no-id', 'received', 'early-voice',
  'retry', 'reply-audio', 'reply-timeout', 'disconnected', 'resuming', 'finished', 'stop',
]);
function createDiagnostics(profile) {
  const folder = path.join(profile, 'diagnostics');
  const file = path.join(folder, 'conversation.log');
  let queue = Promise.resolve();
  return (event, engine, continuous) => {
    if (!events.has(event) || !['aivis','live'].includes(engine) || typeof continuous !== 'boolean') return;
    const line = [new Date().toISOString(), engine, continuous ? 'continuous' : 'single', event].join(' ') + '\n';
    queue = queue.then(async () => {
      await fs.mkdir(folder, { recursive: true });
      const stat = await fs.stat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
      if (stat && stat.size + Buffer.byteLength(line) > 128 * 1024) {
        await fs.rename(file, file + '.1');
      }
      await fs.appendFile(file, line, 'utf8');
    }).catch(() => {}); // Diagnostics must never interrupt a call.
    return queue;
  };
}
module.exports = { createDiagnostics };
