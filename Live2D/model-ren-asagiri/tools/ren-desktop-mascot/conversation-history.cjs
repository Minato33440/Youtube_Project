const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createAgent } = require('./conversation-agent.cjs');
const { proposedTerm, researchProposal, blocksLookup } = require('./ui/search-confirmation.cjs');
const { selectRange } = require('./memory-research.cjs');
const { setTimeout: delay } = require('node:timers/promises');

const transcriptName = '会話履歴.md';
const summaryName = '要約.md';
const maxDocument = 8 * 1024 * 1024;
const maxMemo = 4000;
const maxSummary = 4000;
const recentTurns = 4;

function childName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 65 || /[<>:"/\\|?*\x00-\x1f]|[.]$/.test(name) ||
      /^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(?:\.|$)/i.test(name)) {
    throw new Error('フォルダー名・スレッド名はWindowsで使える1〜65文字で入力してください。');
  }
  return name;
}

function quoted(text) {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => `> ${line}`).join('\n');
}

function unquote(text) {
  return text.split('\n').filter((line) => line.startsWith('> ')).map((line) => line.slice(2)).join('\n');
}

function summaryMarkdown({ summary, memo, through }) {
  return `# スレッド要約\n\n<!-- summarized-turns: ${through} -->\n\n## GPTの要約\n\n${quoted(summary)}\n\n## ユーザーのメモ\n\n${quoted(memo)}\n`;
}

function parseSummary(markdown) {
  const sections = /^# スレッド要約\n\n<!-- summarized-turns: (\d+) -->\n\n## GPTの要約\n\n([\s\S]*?)\n\n## ユーザーのメモ\n\n([\s\S]*)$/.exec(markdown);
  if (!sections) throw new Error('要約.mdの見出しを読み取れません。元の見出しを復元してください。');
  // Accept ordinary Markdown under the memo heading as well as our quoted format.
  const sectionText = (section) => section.trimEnd().split('\n').every((line) => line.startsWith('> ') || line === '>')
    ? section.trimEnd().split('\n').map((line) => line.slice(2)).join('\n') : section.trim();
  return { through: Number(sections[1]), summary: sectionText(sections[2]), memo: sectionText(sections[3]) };
}

function parseTurns(markdown) {
  return markdown.split(/^## (?=\d{4}-\d{2}-\d{2}T)/m).slice(1).map((entry) => {
    const match = /^[^\n]+\n\n\*\*あなた\*\*\n([\s\S]*?)\n\n\*\*レン\*\*\n([\s\S]*)$/.exec(entry);
    if (!match) throw new Error('会話履歴.mdの発話欄を読み取れません。');
    return { at: entry.split('\n', 1)[0].trim(), spoken: unquote(match[1]), reply: unquote(match[2]) };
  });
}

async function checkedType(file, kind) {
  const info = await fs.lstat(file);
  if (!(kind === 'directory' ? info.isDirectory() : info.isFile()) || info.isSymbolicLink()) {
    throw new Error('会話履歴には通常のフォルダーとMarkdownファイルを指定してください。');
  }
  return info;
}

async function readDocument(file) {
  const info = await checkedType(file, 'file');
  if (info.size > maxDocument) throw new Error('会話履歴のファイルサイズが上限を超えています。');
  return (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

async function renameWithRetry(source, destination) {
  for (let retry = 0; ; retry++) {
    try {
      return await fs.rename(source, destination);
    } catch (error) {
      // Windows may briefly lock a new directory or a Markdown file while scanning it.
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || retry >= 7) throw error;
      await delay(40 * (retry + 1));
    }
  }
}

async function writeAtomic(file, data) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, data, { encoding: 'utf8', flag: 'wx' });
    await renameWithRetry(temp, file);
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

function createConversationHistory(profile, { modelId, summarize }) {
  const configFile = path.join(profile, 'conversation-history.json');
  const agent = createAgent(profile, modelId, { readDocument, writeAtomic });
  let queue = Promise.resolve();
  const jobs = new Map();

  function serialize(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  async function config() {
    try { return JSON.parse(await fs.readFile(configFile, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return { root: '', automatic: false };
      throw error;
    }
  }

  async function modelFolder() {
    const { root } = await config();
    if (!root) throw new Error('先に履歴の保存先を選んでください。');
    await checkedType(root, 'directory');
    const folder = path.join(root, modelId);
    await checkedType(folder, 'directory');
    return folder;
  }

  async function threadFolder(id) {
    const match = typeof id === 'string' && /^\d{4}-\d{2}-\d{2}_(.+)_[a-f0-9]{8}$/.exec(id);
    if (!match || childName(match[1]) !== match[1]) throw new Error('スレッドの指定が正しくありません。');
    const folder = path.join(await modelFolder(), id);
    await checkedType(folder, 'directory');
    return folder;
  }

  async function detail(folder) {
    const transcript = path.join(folder, transcriptName);
    const [history, saved, info] = await Promise.all([
      readDocument(transcript), readDocument(path.join(folder, summaryName)), checkedType(transcript, 'file'),
    ]);
    return { id: path.basename(folder), title: history.split('\n')[0].replace(/^# /, ''),
      modified: info.mtime.toISOString(), turns: parseTurns(history), ...parseSummary(saved) };
  }

  function publicThread(data) {
    return { id: data.id, title: data.title, modified: data.modified, turnCount: data.turns.length,
      summary: data.summary, memo: data.memo, through: data.through };
  }

  async function state() {
    const settings = await config();
    if (!settings.root) return { ...settings, threads: [] };
    const folder = await modelFolder();
    const entries = await fs.readdir(folder, { withFileTypes: true });
    const threads = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^\d{4}-\d{2}-\d{2}_.+_[a-f0-9]{8}$/.test(entry.name)) continue;
      try {
        const location = await threadFolder(entry.name);
        const transcript = path.join(location, transcriptName);
        const info = await checkedType(transcript, 'file');
        await checkedType(path.join(location, summaryName), 'file');
        threads.push({ id: entry.name, title: entry.name.slice(11, -9), modified: info.mtime.toISOString() });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    threads.sort((a, b) => b.modified.localeCompare(a.modified));
    return { ...settings, threads };
  }

  async function updateSummary(id, automatic) {
    const folder = await threadFolder(id);
    if (jobs.has(folder)) return jobs.get(folder);
    const work = (async () => {
      const before = await detail(folder);
      if (!before.turns.length || (automatic && before.through >= before.turns.length)) return publicThread(before);
      const newTurns = before.turns.slice(before.through < before.turns.length ? before.through : 0);
      let summary = before.summary.slice(0, maxSummary);
      for (let offset = 0; offset < newTurns.length; offset += 12) {
        summary = await summarize({ summary, turns: newTurns.slice(offset, offset + 12).map(({ spoken, reply }) => ({ spoken, reply })) });
      }
      return serialize(async () => {
        const current = await detail(folder);
        if (current.summary !== before.summary || current.through !== before.through) {
          throw new Error('要約が変更されたため保存を見送りました。もう一度更新してください。');
        }
        const next = { ...current, summary, through: before.turns.length };
        await writeAtomic(path.join(folder, summaryName), summaryMarkdown(next));
        return publicThread(next);
      });
    })().finally(() => jobs.delete(folder));
    jobs.set(folder, work);
    return work;
  }

  async function createThread(title, parent) {
    const name = childName(title);
    const date = new Intl.DateTimeFormat('sv-SE').format(new Date());
    const folder = path.join(parent, `${date}_${name}_${randomUUID().slice(0, 8)}`);
    const staging = await fs.mkdtemp(path.join(parent, '.thread-'));
    try {
      await fs.writeFile(path.join(staging, transcriptName), `# ${name}\n`, { flag: 'wx' });
      await fs.writeFile(path.join(staging, summaryName), summaryMarkdown({ summary: '', memo: '', through: 0 }), { flag: 'wx' });
      await renameWithRetry(staging, folder);
    } catch (error) {
      await Promise.all([transcriptName, summaryName].map((file) => fs.unlink(path.join(staging, file)).catch(() => {})));
      await fs.rmdir(staging).catch(() => {});
      throw error;
    }
    return publicThread(await detail(folder));
  }

  async function select(id) {
    const current = id == null ? null : publicThread(await detail(await threadFolder(id)));
    const settings = await config();
    if (settings.selected !== id) await writeAtomic(configFile, JSON.stringify({ ...settings, selected: id }));
    return current;
  }

  async function restore() {
    let settings = await state();
    if (!settings.root) return settings;
    if (!settings.threads.length) {
      const first = await createThread('日常会話', await modelFolder());
      await select(first.id);
      settings = await state();
    } else if (settings.selected === undefined) {
      const daily = settings.threads.find((item) => item.title === '日常会話');
      await select(daily?.id ?? null);
      settings = await state();
    }
    return settings;
  }

  async function context(id) {
    const data = await detail(await threadFolder(id));
    return { title: data.title, turnCount: data.turns.length, through: data.through,
      summary: data.summary.slice(0, maxSummary), memo: data.memo.slice(0, maxMemo),
      messages: data.turns.slice(-recentTurns).flatMap(({ spoken, reply }) => [
        { role: 'user', content: spoken }, { role: 'assistant', content: reply },
      ]) };
  }

  async function checkSelected(id) {
    const settings = await config();
    if (!id || settings.recording === false || settings.selected !== id) {
      throw new Error('履歴の保存をオンにして対象スレッドを選び直してください。');
    }
  }

  return {
    state: () => serialize(state),
    restore: () => serialize(restore),
    select: (id) => serialize(() => select(id)),
    folder: async (id) => {
      if (id != null) return threadFolder(id);
      await modelFolder();
      return (await config()).root;
    },
    agent: () => serialize(async () => {
      const data = await agent.read();
      return { ...data, send: (await config()).sharedRevision === data.revision };
    }),
    saveAgent: (value) => serialize(async () => {
      const data = await agent.save(value);
      const send = value.send === true;
      await writeAtomic(configFile, JSON.stringify({ ...await config(), sharedRevision: send ? data.revision : null }));
      return { ...data, send };
    }),
    session: (id, excerpt) => serialize(async () => {
      const settings = await config();
      const character = await agent.read();
      const shared = settings.sharedRevision === character.revision;
      const recording = !!settings.root && settings.recording !== false;
      const base = { agent: character.agent.slice(0, 4000), profile: shared ? character.user.slice(0, 2000) : '',
        recording, automatic: recording && settings.automatic === true };
      if (!id) return base;
      await checkSelected(id);
      return { ...base, ...await context(id), autoSearch: settings.autoSearch === true,
        excerpt: typeof excerpt === 'string' ? excerpt.slice(0, 1800) : '' };
    }),
    setResearch: (enabled) => serialize(async () => {
      await writeAtomic(configFile, JSON.stringify({ ...await config(), autoSearch: enabled === true }));
      return state();
    }),
    researchSource: ({ id, action, query }) => serialize(async () => {
      await checkSelected(id);
      if ((await config()).autoSearch !== true || action !== 'search_history') throw new Error('自動検索はオフです。');
      if (typeof query !== 'string' || !query.trim() || query.length > 1600 || blocksLookup(query)) {
        throw new Error('この発話では履歴を検索しません。');
      }
      const { turns } = await detail(await threadFolder(id));
      return { question: query, ...selectRange(turns, query) };
    }),
    recent: (id) => serialize(async () => {
      await checkSelected(id);
      const { messages, summary } = await context(id);
      // The Live channel accepts at most 500 tokens per update. Keep this a
      // short factual reminder within the existing startup memory scope.
      const clip = (text, bytes) => {
        let result = '';
        for (const char of text.replace(/\s+/g, ' ').trim()) {
          if (Buffer.byteLength(result + char) > bytes) return result + '…';
          result += char;
        }
        return result;
      };
      const topics = messages.filter((m) => m.role === 'user').reverse()
        .map((m) => clip(m.content, 66));
      return { topics, summary: clip(summary, 78) };
    }),
    search: (id, query, before) => serialize(async () => {
      await checkSelected(id);
      const term = typeof query === 'string' ? query.trim().normalize('NFKC').toLowerCase() : '';
      if (!term || term.length > 80) throw new Error('検索語を1〜80文字で入力してください。');
      const { turns } = await detail(await threadFolder(id));
      const hits = [];
      const end = before ?? turns.length;
      if (!Number.isSafeInteger(end) || end < 0 || end > turns.length) throw new Error('履歴が変更されました。もう一度お試しください。');
      for (let i = end - 1; i >= 0 && hits.length < 3; i--) {
        const turn = turns[i];
        // Repeated voice searches should not crowd out the conversations they refer to.
        if (before !== undefined && (proposedTerm(turn.reply) || researchProposal(turn.reply))) continue;
        const text = `あなた：${turn.spoken}\nレン：${turn.reply}`.normalize('NFKC');
        const at = text.toLowerCase().indexOf(term);
        if (at < 0) continue;
        const start = Math.max(0, at - 180);
        hits.push(`第${i + 1}往復\n${start ? '…' : ''}${text.slice(start, start + 480)}${text.length > start + 480 ? '…' : ''}`);
      }
      return hits.join('\n\n');
    }),
    configure(selected) {
      return serialize(async () => {
        const root = await fs.realpath(selected);
        await checkedType(root, 'directory');
        const folder = path.join(root, modelId);
        await fs.mkdir(folder).catch((error) => { if (error.code !== 'EEXIST') throw error; });
        await checkedType(folder, 'directory');
        const previous = await config();
        await writeAtomic(configFile, JSON.stringify({ ...previous, root, selected: previous.root === root ? previous.selected : undefined }));
        try { return await restore(); }
        catch (error) {
          await writeAtomic(configFile, JSON.stringify(previous));
          throw error;
        }
      });
    },
    recording(value) {
      return serialize(async () => {
        await writeAtomic(configFile, JSON.stringify({ ...await config(), recording: value === true }));
        return state();
      });
    },
    automatic(value) {
      return serialize(async () => {
        await writeAtomic(configFile, JSON.stringify({ ...await config(), automatic: value === true }));
        return state();
      });
    },
    create(title) {
      return serialize(async () => {
        const next = await createThread(title, await modelFolder());
        return select(next.id);
      });
    },
    async open(id) { return publicThread(await detail(await threadFolder(id))); },
    async transcript(id) {
      const file = path.join(await threadFolder(id), transcriptName);
      await checkedType(file, 'file');
      return file;
    },
    context,
    append(id, { spoken, reply }) {
      return serialize(async () => {
        if ((await config()).recording === false) throw new Error('会話履歴の保存はオフです。');
        if (![spoken, reply].every((text) => typeof text === 'string' && text.trim() && text.length <= 1600)) {
          throw new Error('発話または返事の文字を取得できなかったため、今回の履歴は保存できませんでした。');
        }
        const folder = await threadFolder(id);
        const file = path.join(folder, transcriptName);
        const previous = await readDocument(file);
        const entry = `\n## ${new Date().toISOString()}\n\n**あなた**\n${quoted(spoken)}\n\n**レン**\n${quoted(reply)}\n`;
        if (Buffer.byteLength(previous + entry) > maxDocument) throw new Error('履歴が上限に達しました。新しいスレッドを作成してください。');
        await writeAtomic(file, previous + entry);
      });
    },
    memo(id, value) {
      return serialize(async () => {
        if (typeof value !== 'string' || value.length > maxMemo) throw new Error('メモは4,000文字以内で入力してください。');
        const folder = await threadFolder(id);
        const current = await detail(folder);
        const next = { ...current, memo: value };
        await writeAtomic(path.join(folder, summaryName), summaryMarkdown(next));
        return publicThread(next);
      });
    },
    updateSummary,
  };
}

module.exports = { createConversationHistory };
