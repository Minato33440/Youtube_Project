export function setupConversationHistory(api, onChange, resetContext) {
  const field = (name) => document.getElementById(`history-${name}`);
  const summaryJobs = new Map();
  let state = { root: '', automatic: false, threads: [] };
  let thread;
  let persona;
  let excerpt = '';
  let approved = '';
  const lists = [field('quick'), field('list')];
  let changing = false;
  const recording = () => Boolean(state.root) && state.recording !== false;
  const researchEnabled = () => recording() && !!thread && state.autoSearch === true;
  const unsavedConsent = () => persona && field('send').checked !== persona.send;

  function status(message, error = false, target = 'status') {
    field(target).textContent = message;
    field(target).classList.toggle('error', error);
  }

  function report(error, target) {
    status(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''), true, target);
  }

  function render(talking) {
    const busy = talking || changing;
    const root = state.root;
    field('record').disabled = busy || !root;
    field('record').checked = recording();
    field('research').checked = state.autoSearch === true;
    field('research').disabled = busy || (!state.autoSearch && (!recording() || !thread));
    field('search-help').textContent = !recording() || !thread
      ? '履歴を保存し、スレッドを選ぶと自動検索を利用できます。'
      : '必要に応じて、選択中のスレッドの過去の会話を参照します。';
    field('current').textContent = !root ? '保存先未設定' : !recording() ? '履歴の保存はオフ'
      : thread?.title ?? '初回の返事でスレッドを自動作成';
    field('count').textContent = thread ? ` · ${thread.turnCount}往復 · 要約済み ${thread.through}往復` : '';
    field('root').textContent = root || '保存先未設定';
    field('root').title = root;
    field('detail').hidden = !thread;
    field('choose').disabled = busy || summaryJobs.size > 0;
    field('root-folder').disabled = !root;
    field('folder').disabled = !thread;
    field('title').disabled = busy || !root;
    field('create').disabled = busy || !root;
    for (const list of lists) list.disabled = busy || !root;
    for (const name of ['profile', 'agent', 'send', 'save-agent']) field(name).disabled = busy || !persona;
    field('reload-agent').disabled = busy;
    for (const name of ['query', 'search', 'use', 'discard']) {
      field(name).disabled = busy || !thread || !recording();
    }
    field('results').hidden = !excerpt;
    field('use').disabled ||= Boolean(approved);
    field('use').textContent = approved ? '次回の送信を予約済み' : '次の会話でAIに送る';
    field('close').disabled = busy || !thread;
    field('auto').checked = state.automatic;
    field('auto').disabled = busy || !recording();
    field('file').disabled = !thread;
    field('summarize').disabled = busy || !thread?.turnCount || summaryJobs.has(thread?.id);
    field('summarize').textContent = summaryJobs.has(thread?.id) ? '要約中…' : '要約を更新';
    field('memo').disabled = busy || !thread;
    field('save-memo').disabled = busy || !thread || field('memo').value === thread.memo;
    field('summary').textContent = thread?.summary || '要約はまだありません。';
  }

  function showList() {
    for (const select of lists) {
      select.replaceChildren(new Option(state.root ? 'スレッドを選ぶ' : 'AI-Agent機能で保存先を設定', ''), new Option('＋ 新規スレッドを作成', '+'));
      select.options[0].disabled = true;
      for (const { id, title, modified } of state.threads) {
        const date = new Date(modified).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });
        select.add(new Option(`${title} · ${date}`, id));
      }
      select.value = thread?.id ?? '';
    }
  }

  function clearSearch() {
    excerpt = approved = '';
    field('query').value = field('excerpt').textContent = '';
  }

  function invalidate() {
    status('', false, 'research-note');
    resetContext();
    clearSearch();
    status(recording() && thread ? thread.turnCount || thread.memo || thread.summary
      ? '記憶を読み込みました。次の会話で送信します。' : '新しいスレッドです。過去の会話はありません。'
      : 'スレッドの記憶は未使用です。', false, 'memory');
  }

  function setAgent(data) {
    persona = data;
    field('agent').value = data.agent;
    field('profile').value = data.user;
    field('send').checked = data.send;
  }

  async function restore(settings) {
    state = settings;
    thread = undefined;
    field('memo').value = '';
    invalidate();
    showList();
    if (state.selected) {
      if (!state.threads.some(({ id }) => id === state.selected)) {
        status('前回のスレッドが見つかりません。選び直してください。', true);
        return;
      }
      thread = await api.history('open', state.selected);
      field('memo').value = thread.memo;
    }
    invalidate();
    showList();
  }

  async function refresh() {
    state = await api.history('state');
    showList();
  }

  async function change(work, target) {
    if (changing) return;
    changing = true;
    onChange();
    try { await work(); } catch (error) { report(error, target); }
    finally {
      changing = false;
      onChange();
    }
  }

  async function saveMemo() {
    if (thread && field('memo').value !== thread.memo) {
      thread = await api.history('memo', { id: thread.id, memo: field('memo').value });
      field('memo').value = thread.memo;
      invalidate();
    }
  }

  async function summarize(target, automatic) {
    if (!target?.turnCount || (automatic && target.through >= target.turnCount)) return;
    const pending = summaryJobs.get(target.id);
    if (pending) {
      if (automatic && target.turnCount > pending.count) pending.followUp = target;
      return;
    }
    const job = { count: target.turnCount };
    summaryJobs.set(target.id, job);
    status(`「${target.title}」の要約を更新中です。`);
    onChange();
    try {
      const updated = await api.history('summarize', { id: target.id, automatic });
      if (thread?.id === target.id) {
        thread = { ...thread, through: updated.through, summary: updated.summary };
      }
      status(`「${target.title}」の要約を更新しました。`);
    } catch (error) { report(error); }
    finally {
      summaryJobs.delete(target.id);
      if (job.followUp && state.automatic) void summarize(job.followUp, true);
      onChange();
    }
  }

  function activate(next) {
    const previous = thread;
    thread = next;
    invalidate();
    field('memo').value = next?.memo ?? '';
    showList();
    status(!next ? 'スレッドを閉じました。' : recording()
      ? `「${next.title}」に記録します。` : `「${next.title}」を開きました。履歴の保存はオフです。`);
    if (previous && previous.id !== next?.id && recording() && state.automatic) void summarize(previous, true);
  }

  for (const select of lists) select.addEventListener('change', () => {
    const id = select.value;
    showList();
    if (id === '+') {
      field('panel').open = true;
      field('title').focus();
    } else if (id && id !== thread?.id) void change(async () => {
      await saveMemo();
      activate(await api.history('select', id));
    });
  });
  field('memo').addEventListener('input', onChange);
  field('send').addEventListener('change', () => {
    status(unsavedConsent() ? '送信設定を変更しました。「設定を保存」を押すと会話を再開できます。' : '', false, 'agent-status');
    onChange();
  });
  field('choose').addEventListener('click', () => void change(async () => {
    await saveMemo();
    const chosen = await api.history('choose');
    if (!chosen) return;
    status('');
    await restore(chosen);
    status('保存先を設定しました。', false, 'location-status');
  }, 'location-status'));
  field('root-folder').addEventListener('click', () => api.history('folder', null).catch(report));
  field('folder').addEventListener('click', () => api.history('folder', thread.id).catch(report));
  field('reload-agent').addEventListener('click', () => void change(async () => {
    setAgent(await api.history('agent'));
    invalidate();
    status('再読み込みしました。', false, 'agent-status');
  }, 'agent-status'));
  field('save-agent').addEventListener('click', () => void change(async () => {
    setAgent(await api.history('saveAgent', { agent: field('agent').value, user: field('profile').value,
      revision: persona.revision, send: field('send').checked }));
    invalidate();
    status(persona.send ? '保存しました。プロフィール送信はオンです。' : '保存しました。プロフィール送信はオフです。', false, 'agent-status');
  }, 'agent-status'));

  field('research').addEventListener('change', () => {
    const enabled = field('research').checked;
    void change(async () => {
      state = await api.history('researchSetting', enabled);
      invalidate();
      status(enabled ? '自動検索をオンにしました。' : '自動検索をオフにしました。');
    });
  });

  function search(query) {
    void change(async () => {
      clearSearch();
      field('panel').open = true;
      document.getElementById('manual-search').open = true;
      field('query').value = query;
      excerpt = await api.history('search', { id: thread.id, query });
      field('excerpt').textContent = excerpt;
      status(excerpt ? '検索結果を確認してください。まだ送信していません。' : '該当する会話はありません。');
      requestAnimationFrame(() => field('query').scrollIntoView({ block: 'center' }));
    });
  }
  field('search').addEventListener('click', () => search(field('query').value));
  field('query').addEventListener('keydown', (event) => {
    if (!event.isComposing && event.key === 'Enter') field('search').click();
  });
  field('discard').addEventListener('click', () => {
    clearSearch();
    status('検索結果の送信予定はありません。', false, 'memory');
    status('検索内容は送信しません。');
    onChange();
  });
  field('use').addEventListener('click', () => {
    resetContext();
    approved = excerpt;
    status('次のマイク会話で検索結果を送信します。', false, 'memory');
    onChange();
  });
  field('auto').addEventListener('change', () => {
    const enabled = field('auto').checked;
    void change(async () => { state = await api.history('automatic', enabled); invalidate(); });
  });
  field('record').addEventListener('change', () => {
    const enabled = field('record').checked;
    void change(async () => {
      await saveMemo();
      state = await api.history('recording', enabled);
      invalidate();
      status(enabled ? '会話履歴の保存を再開します。' : '保存を停止しました。');
    });
  });
  field('create').addEventListener('click', () => void change(async () => {
    await saveMemo();
    const next = await api.history('create', field('title').value);
    activate(next);
    await refresh();
    field('title').value = '';
  }));
  field('close').addEventListener('click', () => void change(async () => {
    await saveMemo();
    await api.history('select', null);
    activate(undefined);
  }));
  field('file').addEventListener('click', () => api.history('openFile', thread?.id).catch(report));
  field('save-memo').addEventListener('click', () => void change(async () => {
    await saveMemo();
    status('メモを保存しました。');
  }));
  field('summarize').addEventListener('click', () => void summarize(thread, false));

  return {
    render,
    initialize: () => change(async () => {
      setAgent(await api.history('agent'));
      await restore(await api.history('restore'));
    }),
    excerpt: () => approved,
    recent: (message) => status(message, false, 'memory'),
    researchEnabled,
    researchNote: (message) => status(message, false, 'research-note'),
    sent(data) {
      if (!data) return;
      if (data.research) {
        status(data.excerpt ? 'AIに送信済み　元の質問・調査した会話の抜粋' : 'AIに送信済み　元の質問・該当なし', false, 'memory');
        return;
      }
      if (data.excerpt) clearSearch();
      const items = ['人格', data.profile && 'プロフィール', data.summary && '要約', data.memo && 'メモ',
        data.turns && `直近${data.turns}往復`, data.excerpt && '検索結果'];
      status('AIに送信済み　' + items.filter(Boolean).join('・'), false, 'memory');
      onChange();
    },
    busy: () => changing || Boolean(unsavedConsent()),
    threadId: () => recording() ? thread?.id : undefined,
    recording,
    async record(spoken, reply) {
      if (!recording()) return false;
      if (!spoken.trim() || !reply.trim()) {
        status('発話または返事の字幕を取得できなかったため、この往復は保存できませんでした。', true);
        return false;
      }
      let saved = false;
      await change(async () => {
        if (!thread) {
          const time = new Date().toTimeString().slice(0, 8).replaceAll(':', '-');
          thread = await api.history('create', `会話_${time}`);
          field('memo').value = '';
        }
        thread = await api.history('append', { id: thread.id, spoken, reply });
        saved = true;
        status(`「${thread.title}」に保存しました。`);
        const { id, title, modified } = thread;
        state.threads = [{ id, title, modified }, ...state.threads.filter((item) => item.id !== id)];
        showList();
      });
      return saved;
    },
    finish() {
      if (recording() && state.automatic) void summarize(thread, true);
    },
  };
}
