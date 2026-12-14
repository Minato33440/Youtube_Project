const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Each model has its own editable files, outside both the installation and the portable history.
function createAgent(profile, modelId, { readDocument, writeAtomic }) {
  const folder = path.join(profile, 'agents', modelId);
  const file = (name) => path.join(folder, name);
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  async function load(name) {
    await fs.mkdir(folder, { recursive: true });
    try {
      await fs.copyFile(path.join(__dirname, 'templates', name), file(name), fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    return readDocument(file(name));
  }
  async function read() {
    const stored = await load('Agent.md');
    const user = await load('User_Profile.md');
    // Retire only the unchanged 0.7 template. Keep the original file and
    // sharing fingerprint until the user explicitly saves their settings.
    const legacy = digest(stored.trim().replaceAll('\r', '')) === 'c654846b0e0b495fdbe6ae37b359e663a66c6c7e3eb7833e5be47855e1e30fa3';
    const agent = legacy ? await readDocument(path.join(__dirname, 'templates', 'Agent.md')) : stored;
    return { agent, user, revision: digest(JSON.stringify([stored, user])) };
  }
  async function save({ agent, user, revision }) {
    if (typeof agent !== 'string' || !agent.trim() || agent.length > 4000 ||
        typeof user !== 'string' || user.length > 2000) throw new Error('人格設定は1〜4,000文字、プロフィールは2,000文字以内で入力してください。');
    const current = await read();
    if (current.revision !== revision) throw new Error('別の編集がありました。再読み込みしてから保存してください。');
    if (await readDocument(file('Agent.md')) !== agent) await writeAtomic(file('Agent.md'), agent);
    if (current.user !== user) await writeAtomic(file('User_Profile.md'), user);
    return read();
  }
  return { read, save };
}

module.exports = { createAgent };
