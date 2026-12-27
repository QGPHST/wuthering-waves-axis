#!/usr/bin/env node
/* ============================================================
 * 纯逻辑单测 · js/i18n.js（DOM 翻译 / 属性 / 字典合并异常数据）
 *
 * 用最小假 DOM 覆盖单元测试里拿不到的分支:
 *   translate + apply 遍历文本节点 / setLang 还原 / title / html lang
 *   placeholder / title / aria-label / data-tip 属性翻译与动态改值
 *   data-i18n-skip 与 script 跳过 / 未知文案回退
 *   localStorage 读写异常 / 无 document 环境
 *   角色数据缺字段、技能摘要缺译文时字典合并不报错
 *
 * 运行: node tests/unit/i18n-dom.test.js
 * ============================================================ */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'js', 'i18n.js'), 'utf8');

/* ---------- 迷你断言 ---------- */

let pass = 0;
let fail = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    pass += 1;
    console.log('  \u2713 ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  \u2717 ' + name + (detail ? ' \u2192 ' + detail : ''));
  }
}

function eq(name, actual, expected) {
  const same = Object.is(actual, expected) ||
    JSON.stringify(actual) === JSON.stringify(expected);
  check(name, same, '期望 ' + JSON.stringify(expected) + '，实际 ' + JSON.stringify(actual));
}

function section(title) {
  console.log('\n' + title);
}

/* ---------- 最小假 DOM ---------- */

function makeText(value, parent) {
  return { nodeType: 3, nodeValue: value, parentNode: parent || null };
}

function makeEl(tag, attrs) {
  const el = {
    nodeType: 1,
    tagName: tag,
    parentNode: null,
    isConnected: true,
    ownerDocument: null,
    attrs: Object.assign({}, attrs || {}),
    children: []
  };
  el.hasAttribute = name => Object.prototype.hasOwnProperty.call(el.attrs, name);
  el.getAttribute = name => (el.hasAttribute(name) ? el.attrs[name] : null);
  el.setAttribute = (name, value) => { el.attrs[name] = String(value); };
  el.closest = sel => {
    if (sel === '[data-i18n-skip]' && el.hasAttribute('data-i18n-skip')) return el;
    return el.parentNode && el.parentNode.nodeType === 1 ? el.parentNode.closest(sel) : null;
  };
  el.appendChild = child => {
    child.parentNode = el;
    el.children.push(child);
    return child;
  };
  el.querySelectorAll = sel => {
    const out = [];
    const walk = node => {
      (node.children || []).forEach(child => {
        if (child.nodeType !== 1) return;
        if (sel === '*' || (sel === '[data-i18n-skip]' && child.hasAttribute('data-i18n-skip'))) {
          out.push(child);
        }
        walk(child);
      });
    };
    walk(el);
    return out;
  };
  el.querySelector = sel => el.querySelectorAll(sel)[0] || null;
  return el;
}

function makeStorage(initial, opts) {
  const map = new Map(Object.entries(initial || {}));
  const flags = opts || {};
  return {
    flags,
    map,
    getItem(key) {
      if (flags.throwGet) throw new Error('storage denied');
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (flags.throwSet) throw new Error('storage denied');
      map.set(key, String(value));
    },
    removeItem(key) { map.delete(key); }
  };
}

function buildDoc() {
  const events = [];
  const doc = {
    title: '主页',
    documentElement: { lang: '' },
    body: null,
    defaultView: { NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 } },
    dispatchEvent(event) { events.push(event); return true; },
    events
  };

  const body = makeEl('BODY');
  const main = makeEl('DIV', {
    title: '主页',
    placeholder: '搜索角色名',
    'aria-label': '关于',
    'data-tip': '主页'
  });
  const homeText = makeText('主页', main);
  const span = makeEl('SPAN');
  const aboutText = makeText('关于', span);
  const script = makeEl('SCRIPT');
  const scriptText = makeText('主页', script);
  main.appendChild(homeText);
  main.appendChild(span);
  span.appendChild(aboutText);
  main.appendChild(script);
  script.appendChild(scriptText);

  const skip = makeEl('P', { 'data-i18n-skip': '' });
  const skipText = makeText('主页', skip);
  skip.appendChild(skipText);

  body.appendChild(main);
  body.appendChild(skip);
  doc.body = body;

  doc.createTreeWalker = (root, showText, filter) => {
    const nodes = [];
    const walk = node => {
      (node.children || []).forEach(child => {
        if (child.nodeType === 3) nodes.push(child);
        else walk(child);
      });
    };
    walk(root);
    let index = -1;
    return {
      get currentNode() { return nodes[index]; },
      nextNode() {
        while (true) {
          index += 1;
          if (index >= nodes.length) return false;
          if (!filter || filter.acceptNode(nodes[index]) === 1) return true;
        }
      }
    };
  };

  [body, main, span, script, skip].forEach(el => { el.ownerDocument = doc; });
  return { doc, main, span, script, skip, homeText, aboutText, scriptText, skipText };
}

/* ---------- 载入被测模块 ---------- */

const dom = buildDoc();
const storage = makeStorage();

// 用 require 载入（而不是 vm），让 c8 能把 DOM 分支覆盖率记到 js/i18n.js；
// i18n.js 合并字典读取的是全局 I18N_EN_* / CHARACTERS / CHARACTER_KITS。
global.I18N_EN_BASE = {
  '主页': 'Home',
  '关于': 'About',
  '设置': 'Settings',
  '搜索角色名': 'Search characters'
};
// 故意混入缺字段 / 非法条目，验证合并逻辑不报错
global.I18N_EN_NAMES = { char_a: 'Alpha', char_b: 'Beta' };
global.CHARACTERS = [
  { id: 'char_a', name: '甲乙' },
  null,
  { id: 'char_b' },
  { name: '无 ID 角色' },
  'bad-entry'
];
global.CHARACTER_KITS = { char_a: { resonance: '中文技能' }, char_b: { resonance: '中文技能2' } };
global.I18N_EN_KITS = { char_a: { resonance: 'Skill EN' }, char_b: {}, missing: { resonance: 'X' } };
global.I18N_EN_NOTES = { '备注一': 'Note one' };
global.I18N_EN_MARKS = {};
global.I18N_EN_ROLES = {};
global.I18N_EN_MECH = {};
global.I18N_EN_UI = { '跳跃': 'Jump' };
global.document = dom.doc;
global.localStorage = storage;
global.CustomEvent = class {
  constructor(type, init) {
    this.type = type;
    this.detail = init && init.detail;
  }
};

const I18N_PATH = path.join(ROOT, 'js', 'i18n.js');
delete require.cache[require.resolve(I18N_PATH)];
const I18n = require(I18N_PATH);

if (!I18n) {
  console.error('无法载入 I18n');
  process.exit(1);
}

/* ---------- 字典合并 ---------- */

section('字典合并（异常角色数据）');

eq('角色名写入字典', I18n.EN['甲乙'], 'Alpha');
eq('首字回退写入字典', I18n.EN['甲'], 'A');
check('缺 name 的角色被跳过', !Object.prototype.hasOwnProperty.call(I18n.EN, '无 ID 角色'));
eq('备注短语合并', I18n.EN['备注一'], 'Note one');
eq('动态界面文案合并', I18n.EN['跳跃'], 'Jump');
eq('技能摘要合并', I18n.EN['中文技能'], 'Skill EN');
check('缺译文 / 缺原文的摘要不写入',
  !Object.prototype.hasOwnProperty.call(I18n.EN, '中文技能2'));
eq('基础文案仍可用', I18n.EN['主页'], 'Home');
eq('中文模式 t() 原样返回', I18n.t('甲乙'), '甲乙');

/* ---------- 切换到英文 ---------- */

section('切换英文（文本 / 属性 / 跳过规则）');

eq('切换英文', I18n.setLang('en'), 'en');
eq('html lang 同步', dom.doc.documentElement.lang, 'en');
eq('document.title 翻译', dom.doc.title, 'Home');
eq('文本节点翻译', dom.homeText.nodeValue, 'Home');
eq('嵌套文本节点翻译', dom.aboutText.nodeValue, 'About');
eq('title 属性翻译', dom.main.getAttribute('title'), 'Home');
eq('placeholder 属性翻译', dom.main.getAttribute('placeholder'), 'Search characters');
eq('aria-label 属性翻译', dom.main.getAttribute('aria-label'), 'About');
eq('data-tip 属性翻译', dom.main.getAttribute('data-tip'), 'Home');
eq('script 文本不翻译', dom.scriptText.nodeValue, '主页');
eq('data-i18n-skip 子树不翻译', dom.skipText.nodeValue, '主页');
eq('语言切换事件只发一次', dom.doc.events.length, 1);
eq('事件带语言详情', dom.doc.events[0].detail.lang, 'en');

I18n.setLang('en');
eq('重复设置同一语言不再发事件', dom.doc.events.length, 1);

/* ---------- 动态节点 / 动态改值 ---------- */

section('动态改值与未知文案');

dom.main.setAttribute('title', '关于');
I18n.apply(dom.doc.body);
eq('属性被代码改值后按新原文翻译', dom.main.getAttribute('title'), 'About');

dom.aboutText.nodeValue = '设置';
I18n.apply(dom.doc.body);
eq('文本被代码改值后按新原文翻译', dom.aboutText.nodeValue, 'Settings');

const extra = makeEl('SPAN');
const unknownText = makeText('不存在的台词', extra);
extra.appendChild(unknownText);
dom.main.appendChild(extra);
I18n.apply(dom.doc.body);
eq('未收录文案原样保留', unknownText.nodeValue, '不存在的台词');

const sub = makeEl('DIV', { title: '设置' });
const subText = makeText('主页', sub);
sub.ownerDocument = dom.doc;
sub.appendChild(subText);
check('可以只翻译子树', I18n.apply(sub) === 1);
eq('子树文本翻译', subText.nodeValue, 'Home');
eq('子树属性翻译', sub.getAttribute('title'), 'Settings');

/* ---------- 切回中文 ---------- */

section('切回中文还原');

eq('切换中文', I18n.setLang('zh'), 'zh');
eq('html lang 还原', dom.doc.documentElement.lang, 'zh-CN');
eq('title 还原', dom.doc.title, '主页');
eq('文本还原', dom.homeText.nodeValue, '主页');
eq('动态改过的文本还原为改后的原文', dom.aboutText.nodeValue, '设置');
eq('属性还原', dom.main.getAttribute('title'), '关于');
eq('placeholder 还原', dom.main.getAttribute('placeholder'), '搜索角色名');
eq('data-tip 还原', dom.main.getAttribute('data-tip'), '主页');
eq('切回中文事件', dom.doc.events.length, 2);
eq('切回中文事件详情', dom.doc.events[1].detail.lang, 'zh');

/* ---------- 启动读取与存储异常 ---------- */

section('启动语言与存储异常');

storage.map.set('wwaxis_lang', 'en');
eq('init 读取已保存语言', I18n.init(), 'en');
eq('init 同步 html lang', dom.doc.documentElement.lang, 'en');

storage.map.set('wwaxis_lang', 'fr');
eq('非法语言回退中文', I18n.init(), 'zh');

storage.flags.throwGet = true;
eq('读取存储异常回退中文', I18n.init(), 'zh');
storage.flags.throwGet = false;

storage.flags.throwSet = true;
eq('写入存储异常不影响切换', I18n.setLang('en'), 'en');
storage.flags.throwSet = false;

/* ---------- 无 document / 无 localStorage ---------- */

section('无 document 环境');

const bare = {
  console: { log() {}, warn() {} },
  I18N_EN_BASE: { '主页': 'Home' },
  queueMicrotask
};
vm.createContext(bare);
vm.runInContext(SOURCE + '\n;globalThis.__I18n = I18n;', bare, {
  filename: 'js/i18n.js'
});
const BareI18n = bare.__I18n;
eq('无 document 默认中文', BareI18n.init(), 'zh');
eq('无 document 仍可切换', BareI18n.setLang('en'), 'en');
eq('无 document 时 t() 正常', BareI18n.t('主页'), 'Home');
eq('无 document 时 apply 返回 0', BareI18n.apply(), 0);

/* ---------- 汇总 ---------- */

console.log('\n' + '-'.repeat(56));
console.log('i18n DOM 单测: ' + (pass + fail) + ' 项 · 通过 ' + pass + ' · 失败 ' + fail);
if (fail) {
  console.log('失败项:');
  failures.forEach(name => console.log('  - ' + name));
  console.log('-'.repeat(56));
  process.exitCode = 1;
} else {
  console.log('全部通过');
  console.log('-'.repeat(56));
}
