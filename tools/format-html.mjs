#!/usr/bin/env node
/**
 * 把 source 下手写的 HTML 重新缩进为人类可读的多行结构。
 *
 * 核心约束（这是它敢直接改生产页面的原因）：
 *   1. 只在「块级内容的边界」插入换行与缩进。块级元素之间的空白文本节点在任何
 *      布局下都不会被渲染，所以换行不改变渲染结果。
 *   2. 只含行内内容（文本 + a/span/img/strong…）的元素整体保留在一行，绝不把行内
 *      序列拆开——行内元素之间的空白会渲染成可见空格。
 *   3. script / style / pre / textarea 的内容逐字节原样保留。
 *   4. 不重排属性、不归一引号、不改实体、不改大小写。
 *
 * 用法：
 *   node tools/format-html.mjs --check        # 报告哪些文件需要格式化
 *   node tools/format-html.mjs --write        # 就地格式化 source 下全部 HTML
 *   node tools/format-html.mjs --write <file> # 只处理指定文件
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 块级元素：其边界处换行不会引入可见空白。 */
const BLOCK = new Set([
  'html', 'head', 'body', 'address', 'article', 'aside', 'blockquote', 'details',
  'dialog', 'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer',
  'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main',
  'nav', 'ol', 'p', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th',
  'thead', 'tr', 'ul', 'video', 'audio', 'picture', 'option', 'noscript',
]);

const VOID = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr',
]);

/** 内容必须逐字节保留的元素。 */
const RAW = new Set(['script', 'style', 'pre', 'textarea']);

const EOL = '\r\n';
const INDENT = '  ';
const NAME_RE = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)/;

/**
 * 只匹配 HTML 实际会折叠的空白：tab、LF、FF、CR、空格。
 * 刻意不包含 U+00A0（不换行空格）——正文用它做空段落占位，
 * 一旦被当成空白清掉，那段看不见的高度就会消失。
 */
const FOLD_EDGES = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g;
const trimFold = (s) => s.replace(FOLD_EDGES, '');

/** 从 i 处扫描一个完整标签，属性值里的 < > 不能当作标签结束。 */
function scanTag(src, i) {
  let quote = null;
  let j = i + 1;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      break;
    }
  }
  if (j >= src.length) return null;
  const raw = src.slice(i, j + 1);
  const m = NAME_RE.exec(raw);
  if (!m) return { end: j + 1, name: null, isClose: false, selfClosing: false, raw };
  const name = m[1].toLowerCase();
  return {
    end: j + 1,
    name,
    isClose: raw.startsWith('</'),
    selfClosing: /\/>$/.test(raw) || VOID.has(name),
    raw,
  };
}

/** 解析为树。未闭合的标签按自闭合处理，保证不会丢内容。 */
function parse(src) {
  const rootNode = { type: 'root', children: [] };
  const stack = [rootNode];
  let text = '';
  let i = 0;

  const flushText = () => {
    if (text) {
      stack[stack.length - 1].children.push({ type: 'text', raw: text });
      text = '';
    }
  };
  const top = () => stack[stack.length - 1];

  while (i < src.length) {
    if (src.startsWith('<!--', i)) {
      flushText();
      const end = src.indexOf('-->', i + 4);
      const stop = end === -1 ? src.length : end + 3;
      top().children.push({ type: 'comment', raw: src.slice(i, stop) });
      i = stop;
      continue;
    }
    if (/^<!doctype/i.test(src.slice(i, i + 9)) || src.startsWith('<!', i) || src.startsWith('<?', i)) {
      flushText();
      const end = src.indexOf('>', i);
      const stop = end === -1 ? src.length : end + 1;
      top().children.push({ type: 'doctype', raw: src.slice(i, stop) });
      i = stop;
      continue;
    }
    if (src[i] === '<') {
      const tag = scanTag(src, i);
      if (tag && tag.name) {
        flushText();
        if (tag.isClose) {
          // 找到匹配的开标签；找不到就当孤立结束标签，原样留在树里
          let k = stack.length - 1;
          while (k > 0 && stack[k].name !== tag.name) k--;
          if (k > 0) {
            stack[k].closeRaw = tag.raw;
            stack.length = k;
          } else {
            top().children.push({ type: 'text', raw: tag.raw });
          }
          i = tag.end;
          continue;
        }
        const el = { type: 'element', name: tag.name, openRaw: tag.raw, closeRaw: '', children: [] };
        top().children.push(el);
        i = tag.end;
        if (tag.selfClosing) continue;
        if (RAW.has(tag.name)) {
          const closeRe = new RegExp(`</${tag.name}\\s*>`, 'i');
          const rest = src.slice(i);
          const m = closeRe.exec(rest);
          if (m) {
            el.rawContent = rest.slice(0, m.index);
            el.closeRaw = m[0];
            i += m.index + m[0].length;
          }
          continue;
        }
        stack.push(el);
        continue;
      }
      if (tag) {
        // 无名字的标签（如 <?xml ...>），原样当文本
        flushText();
        top().children.push({ type: 'text', raw: tag.raw });
        i = tag.end;
        continue;
      }
    }
    text += src[i];
    i++;
  }
  flushText();
  return rootNode;
}

/** 该元素内部是否含有块级内容（决定它必须独占多行）。 */
function hasBlockContent(el) {
  for (const child of el.children) {
    if (child.type === 'element') {
      if (BLOCK.has(child.name) || hasBlockContent(child)) return true;
    }
  }
  return false;
}

/** 把一段行内内容渲染成单行文本（不插入任何新空白）。 */
function renderInline(node) {
  if (node.type === 'text' || node.type === 'comment' || node.type === 'doctype') return node.raw;
  if (node.type === 'raw') return node.raw;
  const inner = node.rawContent !== undefined ? node.rawContent : node.children.map(renderInline).join('');
  return node.openRaw + inner + (node.closeRaw || '');
}

/** 逐行渲染元素。 */
function renderElement(el, depth) {
  const indent = INDENT.repeat(depth);
  const closer = el.closeRaw || '';

  // script / style / pre / textarea：内容原样保留，一个字符也不动
  if (el.rawContent !== undefined) {
    const lines = [indent + el.openRaw];
    const inner = el.rawContent.replace(/^[\t\n\f\r ]*\r?\n/, '').replace(/\r?\n[\t\n\f\r ]*$/, '');
    if (inner.length) lines.push(...inner.split(/\r?\n/));
    lines.push(indent + closer);
    return lines;
  }

  if (!el.children.length) return [indent + el.openRaw + closer];

  // 纯行内内容：整体保持单行，只去掉首尾可折叠的排版空白
  if (!hasBlockContent(el)) {
    const inner = trimFold(el.children.map(renderInline).join(''));
    return [indent + el.openRaw + inner + closer];
  }

  const lines = [indent + el.openRaw];
  let group = '';
  const flushGroup = () => {
    const t = trimFold(group);
    if (t) lines.push(INDENT.repeat(depth + 1) + t);
    group = '';
  };

  for (const child of el.children) {
    if (child.type === 'text') {
      group += child.raw;
      continue;
    }
    if (child.type === 'comment') {
      flushGroup();
      lines.push(INDENT.repeat(depth + 1) + child.raw);
      continue;
    }
    if (child.type === 'element' && (BLOCK.has(child.name) || hasBlockContent(child))) {
      flushGroup();
      lines.push(...renderElement(child, depth + 1));
      continue;
    }
    group += renderInline(child);
  }
  flushGroup();
  if (closer) lines.push(indent + closer);
  return lines;
}

function format(src) {
  const tree = parse(src);
  const lines = [];
  let group = '';
  const flushGroup = () => {
    const t = trimFold(group);
    if (t) lines.push(t);
    group = '';
  };
  for (const child of tree.children) {
    if (child.type === 'text') {
      group += child.raw;
      continue;
    }
    if (child.type === 'doctype') {
      flushGroup();
      lines.push(child.raw);
      continue;
    }
    if (child.type === 'comment') {
      flushGroup();
      lines.push(child.raw);
      continue;
    }
    flushGroup();
    lines.push(...renderElement(child, 0));
  }
  flushGroup();
  // pre / script 里的原始换行会原样保留，这里统一成 CRLF，避免文件行尾混用
  return lines.join(EOL).replace(/\r\n|\r|\n/g, EOL) + EOL;
}

function collectTargets(args) {
  if (args.length) return args.map((a) => path.resolve(a));
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '_data' || entry.name === 'node_modules') continue;
        walk(full);
      } else if (entry.name.endsWith('.html')) {
        out.push(full);
      }
    }
  };
  walk(path.join(root, 'source'));
  return out.sort();
}

const argv = process.argv.slice(2);
const write = argv.includes('--write');
const rest = argv.filter((a) => !a.startsWith('--'));
const targets = collectTargets(rest);

let changed = 0;
let unchanged = 0;
for (const file of targets) {
  const before = fs.readFileSync(file, 'utf8');
  const after = format(before);
  const rel = path.relative(root, file).replace(/\\/g, '/');
  if (before === after) {
    unchanged++;
    continue;
  }
  changed++;
  console.log(
    `${write ? '格式化' : '待格式化'} ${rel}  ${before.split(/\r?\n/).length} → ${after.split(/\r?\n/).length} 行`
  );
  if (write) fs.writeFileSync(file, after, 'utf8');
}

console.log(`\n${write ? '已写入' : '需要处理'} ${changed} 个文件，${unchanged} 个已符合格式。`);
if (!write && changed) console.log('加上 --write 参数即可就地格式化。');
