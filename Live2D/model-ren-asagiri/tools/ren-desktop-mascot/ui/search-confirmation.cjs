// Identify control turns in legacy history files so they stay out of evidence.
function proposedTerm(reply) {
  const tail = String(reply ?? '').normalize('NFKC').trim().replace(/[?！!。.\s」』]+$/u, '');
  const match = tail.match(/(?:^|[。!?、,\n:]\s*|[「『“"])([^「『“"」』”。!?、,\n]{1,40}?)[」』”"]?\s*で\s*(?:この)?(?:スレッド(?:の履歴)?|(?:会話)?履歴)を検索して[、,]?\s*(?:結果を(?:回答に)?使って)?も(?:いい|良い|よい)(?:かな|ですか)?$/u);
  if (!match) return '';
  const term = match[1].trim();
  if (/^(?:キーワード|検索語|検索ワード|検索キーワード|具体的な検索語|〇+|○+|×+|例|それ|これ|その言葉)$/u.test(term)
    || /履歴を|検索して|だから|僕の方|については|やめて/u.test(term)) return '';
  return term;
}

function approvesSearch(transcript) {
  const answer = String(transcript ?? '').normalize('NFKC').toLowerCase().replace(/[\s、。,!.]/gu, '');
  const yes = '(?:はい|うん|いいよ|いいですよ|ok|オーケー|オッケー|オッケイ|もちろん)';
  const request = '(?:(?:よろしく)?お願い(?:します|ね)?|頼むよ?|(?:検索して|調べて)(?:みて(?:ください)?|ください|いいよ|お願い(?:します)?)?|どうぞ)';
  // Accept natural combinations such as 「うん、いいよ。お願い」, never a partial match.
  const positive = '(?:(?:はい|うん|ええ)?' + yes + '|ええ)';
  return new RegExp('^(?:' + positive + request + '?|' + request + ')$', 'u').test(answer);
}

function asksForRecent(input) {
  const text = input.replace(/[\s、。,.!?！？]/gu, '');
  if (/言わないで|読まないで|教えないで|話さないで|見ないで|いらない/.test(text)) return false;
  return /(?:直近|最近|さっき|前回|今まで|ここまで).{0,24}(?:何を?話|どんな話|どんなこと|振り返|おさらい|まとめ)/u.test(text)
    || /(?:直近|最近|さっき|前回|今まで|ここまで).{0,24}(?:内容|会話|話題|話した|話し|やり取り).{0,22}(?:話して|聞かせ|教えて|確認|見て|覚えて|思い出|何だっけ|なんだっけ|読んで)/u.test(text)
    || /(?:スレッド|履歴|会話).{0,30}(?:どんなこと|何を?話|概要|まとめて|振り返|おさらい|要約して)/u.test(text);
}

const researchQuestion = 'このスレッドをAIで調べて、結果を回答に使ってもいい？';

function researchProposal(text) {
  const t = text.normalize('NFKC').toLowerCase().replace(/[\s、。,!?「」『』.]/gu, '');
  return /(?:スレッド|会話履歴|履歴)(?:を|の中を)(?:ai|エーアイ|拡張検索)で(?:調べて|検索して)(?:その)?結果を(?:回答|返事)に使っても(?:いい|良い|よい)(?:ですか|かな)?$/u.test(t);
}

function wantsResearch(input) {
  const t = input.normalize('NFKC').replace(/[\s、。,.!?！？]/gu, '');
  if (/探さないで|調べないで|検索しないで|見ないで|使わないで|言わないで|教えないで|話さないで|やめて|いらない|不要/.test(t)) return false;
  if (/キーワードで|完全一致|[「『].+[」』]で(?:この)?(?:スレッド|履歴)/.test(t)) return false;
  const past = /最初|初めの|はじめの|冒頭|序盤|前半|中盤|中頃|真ん中|後半|終盤|最後の頃|[昨今]日|一昨日|おととい|先週|今週|先月|今月|\d+月\d+日|\d+日前|以前|前に|前の|昔|過去|これまで|これ迄|今まで|全体|全文|全部|あの時|あのとき/.test(t);
  const recall = /何|なに|どんな|なんだっけ|どう|覚えて|思い出|調べ|検索|探し|振り返|まとめ|教えて|聞かせ|おさらい|要約|だっけ|だったかな|見せて|確認して/.test(t);
  if (/(?:スレッド|履歴).{0,10}(?:振り返|おさらい|全体を要約|どんな話|何を?話|検索してどんな)/.test(t)) return true;
  if (/(?:拡張検索|AIで(?:調べ|検索)|履歴から探して)/i.test(t)) return true;
  if (!recall || !past) return false;
  if (/今日の天気|昨日の天気|昨日のニュース/.test(t) && !/会話|履歴|話した/.test(t)) return false;
  return /話|言っ|相談|会話|履歴|スレッド|決め|決ま|覚え|思い出|約束|やり取り|やりとり|検索|振り返|最初の頃|何だっけ|なんだっけ/.test(t);
}

// The former proposal parsers above are only for excluding old control turns.
function blocksLookup(input) {
  const t = String(input ?? '').normalize('NFKC').replace(/[\s、。,.!?]/gu, '');
  return !t || /(?:調べ|探さ|検索し|見|読ま|参照し|使わ|思い出さ|言わ|教え|話さ)(?:ないで|なくていい|なくてもいい)|検索(?:は|を)?(?:不要|やめ|しなく|いらない|しない)|キャンセル|やめて|(?:ネット|ウェブ|Web|インターネット)で|天気予報|今日の天気|最新ニュース/i.test(t);
}

function lookupIntent(input, delegated = false) {
  if (blocksLookup(input)) return false;
  const t = input.normalize('NFKC').replace(/[\s、。,.!?]/gu, '');
  if (/(?:さっき|直近|たった今)/.test(t) && !/以前|最初|冒頭|履歴から/.test(t)) return false;
  if (/(?:検索機能|検索システム|検索ボタン|検索の設定|検索モード|検索インジケーター)/.test(t) && !/覚えて|思い出して/.test(t)) return false;
  if (wantsResearch(t) || /(?:スレッド|会話履歴|履歴).{0,28}(?:探して|検索して|調べて|確認して)|(?:覚えて(?:る|いる|ます)(?:かな|か|の)?$|思い出せる|思い出して)/.test(t)) return true;
  return delegated && /前回|前の|前に|以前|昔|履歴|スレッド|話した|相談した|決めた|約束|だっけ|記憶|思い出|覚え|言ってた|あの時|続き/.test(t);
}

module.exports = { proposedTerm, approvesSearch, asksForRecent, researchQuestion, researchProposal, wantsResearch, blocksLookup, lookupIntent };
