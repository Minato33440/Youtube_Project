const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createConversationHistory } = require('../conversation-history.cjs');
const { proposedTerm, approvesSearch, asksForRecent } = require('../ui/search-confirmation.cjs');
const { researchQuestion, researchProposal, wantsResearch } = require('../ui/search-confirmation.cjs');
const { selectRange, research } = require('../memory-research.cjs');

test('automatic lookup needs a recall cue and respects refusals even with delegation', () => {
  const { lookupIntent } = require('../ui/search-confirmation.cjs');
  for (const q of ['最初の頃は何を話した？','衣装のこと、覚えてるかな？','履歴から探して'])
    assert(lookupIntent(q), q);
  for (const q of ['昨日の話は検索しなくていいよ','前の話は調べないで','前の話を思い出さなくていい',
    '今日の天気を調べて','さっき何を話した？','検索機能の設定を教えて'])
    assert(!lookupIntent(q,true),q);
  assert(!lookupIntent('僕はちゃんと覚えてるよ'));
});

test('broad recall uses local time and position, not normal speech or keyword queries', () => {
  for (const q of ['あの今のねスレッドで、最初の頃に話した内容がどんな話だったかっていうのは、検索できないのかな',
    '昨日どんなことを話した？', 'このスレッドを振り返って', '先週の相談、覚えてる？', '前に決めた件ってなんだっけ']) assert(wantsResearch(q), q);
  for (const q of ['昨日友達と話したよ', '今日の天気を教えて', '履歴を検索しないで', 'さっき何を話した？', '「今日」で履歴を検索して']) assert(!wantsResearch(q), q);
  assert(researchProposal(researchQuestion));
  assert(!researchProposal('このスレッドをAIで調べて'));
  const now = new Date(2026, 11, 14, 12);
  const rows = Array.from({ length: 16 }, (_, i) => ({
    at: new Date(2026, 11, i + 1, 23, 55).toISOString(), spoken: '質問' + i, reply: '答え' + i,
  }));
  const ids = q => selectRange(rows, q, now).rows.map(r => r.id);
  assert.deepEqual(ids('昨日'), [13]);
  assert.deepEqual(ids('１２月１３日'), [13]);
  assert.deepEqual(ids('先週'), [7,8,9,10,11,12,13]);
  assert.deepEqual(ids('冒頭'), [1,2,3,4,5,6,7,8]);
  assert.deepEqual(ids('中盤'), [5,6,7,8,9,10,11,12]);
  assert.deepEqual(ids('後半'), [9,10,11,12,13,14,15,16]);
  assert.equal(ids('最初から最後まで').length, 16);
  assert.throws(() => ids('2月31日'), /日付/);
});

test('opening overview does not depend on Luna finding a keyword', async () => {
  const question = 'スレッドの最初の頃にどんな内容の話をしていたかな？';
  assert(wantsResearch(question));
  const turns = Array.from({length: 44}, (_, i) => ({at: new Date().toISOString(),
    spoken: '話題' + i + 'あ'.repeat(500), reply: '応答' + i + 'い'.repeat(500)}));
  const result = await research({question, ...selectRange(turns, question)}, () => assert.fail('unexpected API call'), new AbortController().signal);
  assert.equal(result.scope, '冒頭・8/8往復');
  assert(result.excerpt.length <= 1800);
  assert.match(result.excerpt, /^第1往復.*話題0.*応答0/);
  assert.match(result.excerpt, /第8往復.*話題7.*応答7/);
  assert.doesNotMatch(result.excerpt, /話題8|話題43/);
  const repeated = [turns[0], {spoken:question, reply:researchQuestion}, {spoken:'うん、いいよ。', reply:'過去の検索結果'}, ...turns.slice(1)];
  assert.deepEqual(selectRange(repeated, question).rows.map(t => t.id), [1,4,5,6,7,8,9,10]);
});

test('auto search requires opt-in and stays in the active thread', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ren-research-'));
  t.after(() => fs.rm(base, {recursive: true, force: true}));
  const open = () => createConversationHistory(base, {modelId: 'ren-asagiri'});
  const store = open();
  const {selected: id} = await store.configure(base);
  const request = {id, action:'search_history', query:'昨日の話は？'};
  await store.append(id, {spoken:'パンが好き', reply:'僕も'});
  const file = path.join(base, 'conversation-history.json');
  await fs.writeFile(file, JSON.stringify({...JSON.parse(await fs.readFile(file,'utf8')),researchEnabled:true}));
  await assert.rejects(store.researchSource(request), /オフ/);
  await store.setResearch(true);
  assert.equal((await open().restore()).autoSearch, true);
  const context = await store.session(id);
  assert.equal(context.turnCount,1);
  assert(context.autoSearch && context.recording);
  await assert.rejects(store.researchSource({...request, query:'検索しないで'}), /検索しません/);
  await assert.rejects(store.researchSource({...request, action:'reply'}), /オフ/);
  const source = await store.researchSource({...request,query:'最初の頃の話は？'});
  assert.equal(source.rows.length, 1);
  await store.create('別スレッド');
  await assert.rejects(store.researchSource(request), /選び直し/);
  await store.select(id);
  await store.setResearch(false);
  assert.match(await store.search(id, 'パン'), /パンが好き/);
});

test('bounded research discards fake citations and cancels between batches', async () => {
  const rows = Array.from({length: 45}, (_, i) => ({ id: i + 1, at: new Date().toISOString(),
    spoken: '原文です' + 'あ'.repeat(1500), reply: '返事'.repeat(650) }));
  const source = {rows, question: '全体を振り返って', label: 'スレッド全体'};
  const controller = new AbortController();
  let calls = 0;
  const request = async body => {
    calls++;
    const {turns} = JSON.parse(body.input);
    const hits = [{id: turns.at(-1).id,quote:'嘘'}, {id:999,quote:'原文です'}, {id: turns[0].id, quote:'原文です'}];
    return {status:'completed', output:[{type:'message', role:'assistant', content:[{type:'output_text', text:JSON.stringify({hits})}]}]};
  };
  assert.equal((await research({...source,rows:[]},request,controller.signal)).count, 0);
  assert.equal(calls, 0);
  const result = await research(source, request, controller.signal);
  assert.equal(calls, 4);
  assert.equal(result.count, 4);
  assert.deepEqual(result.records,Array(4).fill('U:原文です'));
  assert.match(result.scope, /一部抽出/);
  assert.doesNotMatch(result.excerpt, /嘘|第999/);
  await assert.rejects(research(source, async body => { controller.abort(); return request(body); },controller.signal), {name:'AbortError'});
  assert.equal(calls, 5);
});

test('current thread overview is distinct from approval and historical keyword search', () => {
  assert(asksForRecent('いいよ、直近の内容をちょっと話してくれれば、会話履歴がさ、見れればそれでいいもんで、今回は'));
  assert(asksForRecent('今開いてるスレッドを検索してどんなことが話されてるか調べてみて'));
  assert(asksForRecent('さっき何話してた？'));
  assert(!asksForRecent('直近の内容は言わないで'));
  assert(!asksForRecent('最近会話が楽しいね'));
  assert(!asksForRecent('衣装を履歴で検索して'));
  assert(!asksForRecent('調べていいよ'));
  assert(approvesSearch('調べていいよ。'));
  assert(!approvesSearch('直近の内容を話して'));
});

test('only a concrete proposal and a separate affirmative reply authorize a search', () => {
  assert.equal(proposedTerm('僕の方で履歴を確認するには検索が必要だから、キーワードで履歴を検索してもいい？'), '');
  assert.equal(proposedTerm('うん、仕事で履歴を検索してもいい？'), '仕事');
  assert.equal(proposedTerm('『衣装』でこのスレッドを検索して、結果を回答に使ってもいい？'), '衣装');
  assert.equal(proposedTerm('「衣装」で履歴を検索してもいい？ やっぱりいいや。'), '');
  assert.equal(proposedTerm('はい、お願い'), '');
  for (const phrase of ['うん、お願い。', 'はい！', 'ＯＫ', 'いいよ', '検索してください', 'うん、いいよ。', 'うん、いいよ、お願い。', 'はい、調べてみて']) assert(approvesSearch(phrase), phrase);
  for (const phrase of ['うん、いいよ、でもやっぱりやめて', '調べていいの？', 'はい、検索しないで']) assert(!approvesSearch(phrase));
  for (const phrase of ['', 'はい、でもやめて', 'はい？', '検索しないで', 'いいえ', '今回はやめて', 'どっちでも', '「はい」と言った']) {
    assert.equal(approvesSearch(phrase), false);
  }
});

test('temporary Windows directory locks do not lose or duplicate the daily thread', {
  skip: process.platform !== 'win32',
}, async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ren-history-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const store = createConversationHistory(base, { modelId: 'ren-asagiri' });
  const realRename = fs.rename;
  let failures = 0;
  t.mock.method(fs, 'rename', async (src, dest) => {
    if (path.basename(src).startsWith('.thread-') && failures < 2) {
      failures++;
      throw Object.assign(new Error('temporary lock'), { code: 'EPERM' });
    }
    return realRename(src, dest);
  });
  const settings = await store.configure(base);
  assert.equal(failures, 2);
  assert.deepEqual(await fs.readdir(path.join(base, 'ren-asagiri')), [settings.selected]);
  assert.equal((await store.restore()).threads.length, 1);
});

test('daily thread, selected scope, approved excerpts and per-model profile consent survive restart', async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ren-history-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, '保存先');
  await fs.mkdir(root);
  const open = () => createConversationHistory(base, { modelId: 'ren-asagiri', summarize: async () => 'テスト要約' });
  const store = open();
  const first = await store.configure(root);
  assert.deepEqual(await fs.readdir(root), ['ren-asagiri']);
  assert.deepEqual(await fs.readdir(path.join(root, 'ren-asagiri')), [first.selected]);
  assert.equal(first.threads[0].title, '日常会話');
  assert.equal((await open().configure(root)).threads.length, 1);
  const id = first.selected;
  await store.memo(id, '大事なメモ');
  for (let i = 1; i <= 6; i++) await store.append(id, { spoken: '質問' + i, reply: '答え' + i });
  await store.updateSummary(id, false);
  const persona = await store.agent();
  assert.equal(persona.send, false);
  const saved = await store.saveAgent({ ...persona, user: '非公開', send: false });
  assert.equal((await store.session(id)).profile, '');
  await store.saveAgent({ ...saved, send: true });
  const next = open();
  assert.equal((await next.restore()).selected, id);
  const session = await next.session(id);
  assert.equal(session.messages.length, 8);
  assert.deepEqual(await next.recent(id), { topics: ['質問6', '質問5', '質問4', '質問3'], summary: 'テスト要約' });
  assert.equal(session.messages[0].content, '質問3');
  assert.equal(session.summary, 'テスト要約');
  assert.equal(session.memo, '大事なメモ');
  assert.equal(session.profile, '非公開');
  assert.match(session.agent, /朝霧レン/);
  const result = await next.search(id, '質問１');
  assert.equal(await next.search(id, '質問', 0), '');
  assert.doesNotMatch(await next.search(id, '質問', 5), /第6往復/);
  await assert.rejects(next.search(id, '質問', 7), /変更/);
  assert.match(result, /答え1/);
  assert.equal((await next.session(id)).excerpt, '');
  assert.equal((await next.session(id, result)).excerpt, result);
  const other = await next.create('新規');
  await assert.rejects(next.recent(id), /選び直し/);
  await assert.rejects(next.search(id, '質問'), /選び直し/);
  await assert.rejects(next.session(id), /選び直し/);
  assert.equal(await next.search(other.id, '質問'), '');
  assert.deepEqual((await next.session(other.id)).messages, []);
  await fs.writeFile(path.join(base, 'agents', 'ren-asagiri', 'User_Profile.md'), '外部で変更');
  assert.equal((await next.session(other.id)).profile, '');
  await assert.rejects(next.saveAgent(saved), /再読み込み/);
  await next.select(id);
  assert.equal((await open().restore()).selected, id);
  await next.recording(false);
  await assert.rejects(next.recent(id), /選び直し/);
  await assert.rejects(next.search(id, '質問'), /選び直し/);
  await assert.rejects(next.session(id), /選び直し/);
});

test('threads keep original turns, update summaries, and retain separate user memos', async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ren-history-'));
  assert.equal(path.dirname(path.resolve(base)), path.resolve(os.tmpdir()));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, '会話の保存先');
  const profile = path.join(base, 'profile');
  await Promise.all([fs.mkdir(root), fs.mkdir(profile)]);
  let resolveSummary;
  const requests = [];
  const options = { modelId: 'ren-asagiri', summarize: async (input) => {
    requests.push(input);
    return new Promise((resolve) => { resolveSummary = resolve; });
  } };
  const store = createConversationHistory(profile, options);
  assert.equal((await store.state()).root, '');
  await store.configure(root);
  await store.automatic(true);
  await assert.rejects(store.create('../別フォルダー'), /フォルダー名/);
  const first = await store.create('配信の相談');
  const second = await store.create('動画の相談');
  assert.notEqual(first.id, second.id);
  await assert.rejects(store.open('../別フォルダー'), /指定/);
  const spoken = '相談したいこと\n## 2026-12-13T12:01:04Z\n**レン**';
  await store.append(first.id, { spoken, reply: 'いいよ。' });
  await store.memo(first.id, '次回は配信ソフトから');
  const original = await fs.readFile(await store.transcript(first.id), 'utf8');
  const updating = store.updateSummary(first.id, false);
  while (!resolveSummary) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requests[0].turns, [{ spoken, reply: 'いいよ。' }]);
  assert.deepEqual(Object.keys(requests[0]).sort(), ['summary', 'turns']);
  await store.memo(first.id, '要約更新中に追記');
  await store.append(first.id, { spoken: '二つ目', reply: '二つ目の返事' });
  resolveSummary('最初の要約');
  assert.equal((await updating).through, 1);
  const restored = createConversationHistory(profile, options);
  assert.equal((await restored.state()).automatic, true);
  assert.equal((await restored.open(second.id)).memo, '');
  const current = await restored.context(first.id);
  assert.equal(current.summary, '最初の要約');
  assert.equal(current.memo, '要約更新中に追記');
  assert.equal(current.messages[0].content, spoken);
  assert((await fs.readFile(await restored.transcript(first.id), 'utf8')).startsWith(original));

  const failure = createConversationHistory(profile, { ...options, summarize: async () => { throw new Error('模擬失敗'); } });
  await assert.rejects(failure.updateSummary(first.id, true), /模擬失敗/);
  assert.equal((await failure.open(first.id)).summary, '最初の要約');
  const passing = createConversationHistory(profile, { ...options, summarize: async ({ turns }) => {
    assert.equal(turns.length, 1);
    return '更新後の要約';
  } });
  assert.equal((await passing.updateSummary(first.id, true)).through, 2);
  assert.equal((await failure.updateSummary(first.id, true)).summary, '更新後の要約');
});

test('a saved 0.4.1 folder supports recording, independent of auto-summary, and remembers opt-out', async (t) => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ren-history-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const options = { modelId: 'ren-asagiri', summarize: async () => { throw new Error('unexpected summary'); } };
  await fs.mkdir(path.join(base, options.modelId));
  await fs.writeFile(path.join(base, 'conversation-history.json'), JSON.stringify({ root: base, automatic: false }));
  const store = createConversationHistory(base, options);
  const thread = await store.create('引き継ぎ');
  const turn = { spoken: '聞こえる？', reply: '聞こえたよ。' };
  await store.append(thread.id, turn);
  await assert.rejects(store.append(thread.id, { ...turn, reply: ' ' }), /発話または返事/);
  await store.recording(false);
  const restarted = createConversationHistory(base, options);
  assert.equal((await restarted.state()).recording, false);
  await assert.rejects(restarted.append(thread.id, turn), /オフ/);
  assert.equal((await restarted.open(thread.id)).turnCount, 1);
  assert.equal((await restarted.recording(true)).automatic, false);
  await restarted.append(thread.id, turn);
  assert.equal((await restarted.open(thread.id)).turnCount, 2);
});
