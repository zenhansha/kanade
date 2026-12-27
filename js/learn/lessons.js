// レッスンの一覧。レッスンを足すとき：course.js（はじめてコース）か more.js（やりたいことから探す）に書いて、
// changelog.js の新しい版の item に lesson: 'id' を付ける → node tools/record_lessons.mjs id で動画を撮る
import { COURSE_LESSONS } from './course.js';
import { MORE_LESSONS } from './more.js';

export const CHAPTERS = [
  { id: 'c1', ja: 'まず音を入れる' }, { id: 'c2', ja: '直す' }, { id: 'c3', ja: '記号と歌詞' }, { id: 'c4', ja: '聞く・仕上げる' },
  { id: 'start', ja: '画面と基本' }, { id: 'input', ja: '音を入れる' }, { id: 'edit', ja: '直す・消す・コピーする' }, { id: 'select', ja: '選ぶ' },
  { id: 'marks', ja: '記号を付ける' }, { id: 'text', ja: '歌詞・コード・文字' }, { id: 'measure', ja: '小節・拍子・くり返し' }, { id: 'play', ja: '再生と練習' },
  { id: 'layout', ja: '見た目とページ' }, { id: 'parts', ja: '楽器とパート' }, { id: 'tools', ja: 'まとめて編集・作曲を手伝う' }, { id: 'share', ja: '一緒に編集する' }, { id: 'file', ja: 'ファイル・印刷' }, { id: 'prefs', ja: '自分用に変える' },
];
// {hold} などの言い方は、タッチの端末では「長押し」、マウスの端末では「右クリック」
const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const word = (s) => String(s || '').replace(/\{hold\}/g, touch ? '長押し' : '長押し（右クリック）').replace(/\{tap\}/g, touch ? 'タップ' : 'クリック').replace(/\{dbl\}/g, touch ? 'ダブルタップ' : 'ダブルクリック');
export const LESSONS = [...COURSE_LESSONS, ...MORE_LESSONS].map(l => ({ ...l, title: word(l.title), desc: word(l.desc), done: word(l.done) }));
export const LESSON = Object.fromEntries(LESSONS.map(l => [l.id, l]));
export const COURSE = COURSE_LESSONS.map(l => l.id);
