import { escapeHtml as esc } from './archive-markdown.mjs';

const locales = { cn: 0, tw: 1, en: 2 };
const labels = {
  item: ['物品', '物品', 'Item'],
  ammo: ['弹药', '彈藥', 'Ammo'],
  mch: ['机械状态 · MCH', '機械狀態 · MCH', 'Mechanical · MCH'],
  os: ['操作系统状态 · OS', '作業系統狀態 · OS', 'Operating system · OS'],
  skill: ['外壳技能', '軀殼技能', 'Shell ability'],
  weapon: ['武器', '武器', 'Weapon'],
  enemy: ['敌对目标', '敵對目標', 'Hostile'],
  stat: ['属性', '屬性', 'Stat'],
  effect: ['机制', '機制', 'Mechanic'],
};
const closeLabels = ['关闭说明', '關閉說明', 'Close definition'];
const quotePattern = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Match the original plain text once. Longer names win, e.g. OS Debug before OS.
export function createGlossary(entries) {
  const matchers = new Map();
  function matcher(lang) {
    if (matchers.has(lang)) return matchers.get(lang);
    const names = new Map();
    for (const [id, term] of entries.entries()) {
      for (const name of term.names[locales[lang]]?.split('|') || []) {
        names.set(name.toLowerCase(), id);
      }
    }
    const options = [...names.keys()].sort((a, b) => b.length - a.length).map(quotePattern).join('|');
    const pattern = lang === 'en' ? `(?<![a-z0-9_])(?:${options})(?![a-z0-9_])` : options;
    const result = { names, regex: new RegExp(pattern, 'giu') };
    matchers.set(lang, result);
    return result;
  }

  function* matches(text, lang) {
    const { names, regex } = matcher(lang);
    for (const { 0: word, index } of text.matchAll(regex)) {
      // Two Chinese strings say 机械包 where the paired English record says MCH.
      const paired = text.startsWith('或操作系统状态', index + word.length);
      if (word === '机械' && !paired) continue;
      const key = paired && word === '机械包' ? '机械' : word.toLowerCase();
      const id = names.get(key);
      const entry = entries[id];
      if (entry.accept && !entry.accept(text, index, word)) continue;
      yield { index, word, id };
    }
  }

  function keywords(text, lang) {
    const aliases = new Set();
    for (const { id } of matches(text, lang)) {
      for (const label of entries[id].names) {
        for (const alias of label?.split('|') || []) aliases.add(alias);
      }
    }
    return [...aliases];
  }

  function annotate(text, lang) {
    if (!text) return '';
    let html = '', end = 0;
    for (const { index, word, id } of matches(text, lang)) {
      html += esc(text.slice(end, index)) +
        `<button type="button" class="term-trigger" data-term="${id}" data-term-lang="${lang}" aria-haspopup="dialog" aria-expanded="false">${esc(word)}</button>`;
      end = index + word.length;
    }
    return html + esc(text.slice(end));
  }

  return { annotate, keywords, bind: root => bindCards(root, entries) };
}

function bindCards(root, entries) {
  const card = document.createElement('aside');
  card.className = 'term-card';
  card.id = 'term-card';
  card.hidden = true;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', 'term-name');
  card.setAttribute('aria-describedby', 'term-description');
  document.body.append(card);
  let active, timer, pinned = false, restoring = false;

  function close(restore = false) {
    clearTimeout(timer);
    if (!active) return;
    active.setAttribute('aria-expanded', 'false');
    active.removeAttribute('aria-controls');
    active.removeAttribute('aria-describedby');
    card.hidden = true;
    if (restore) {
      restoring = true;
      active.focus({ preventScroll: true });
      restoring = false;
    }
    active = null;
    pinned = false;
  }

  function position() {
    const rect = active.getBoundingClientRect();
    const gap = 8, edge = 12;
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const below = height - rect.bottom - gap - edge;
    const above = rect.top - gap - edge;
    card.style.maxHeight = '';
    const down = below >= card.offsetHeight || below >= above;
    card.style.maxHeight = Math.max(80, down ? below : above) + 'px';
    const left = Math.min(width - card.offsetWidth - edge, Math.max(edge, rect.left + (rect.width - card.offsetWidth) / 2));
    card.style.left = left + 'px';
    card.style.top = (down ? rect.bottom + gap : rect.top - gap - card.offsetHeight) + 'px';
    card.dataset.side = down ? 'bottom' : 'top';
    card.style.setProperty('--pointer', Math.min(card.offsetWidth - 18, Math.max(18, rect.left + rect.width / 2 - left)) + 'px');
  }

  function open(button) {
    clearTimeout(timer);
    if (active === button) return;
    close();
    active = button;
    const { term, termLang: lang } = button.dataset;
    const { names, description, type, links = [], image } = entries[term];
    const i = locales[lang];
    card.lang = ['zh-CN', 'zh-TW', 'en'][i];
    card.dataset.group = type;
    const actions = links.map(({ href, title }) => {
      const path = typeof href === 'function' ? href(lang) : href;
      const locale = lang === 'en' ? '/en' : document.documentElement.lang === 'zh-Hant' ? '/zh-hant' : '';
      const url = path.startsWith('/') && !path.startsWith('/zh-hant/') ? locale + path : path;
      return `<a href="${esc(url)}">${esc(title[i])} <span aria-hidden="true">↗</span></a>`;
    });
    card.innerHTML = `<div class="term-head">
        ${image ? `<img src="${esc(image)}" width="56" height="56" alt="">` : ''}
        <div><small>${esc(labels[type][i])}</small><strong id="term-name">${esc(names[i].split('|')[0])}</strong></div>
        <button type="button" aria-label="${closeLabels[i]}">×</button>
      </div>
      <p id="term-description">${esc(description[i])}</p>
      ${actions.length ? `<div class="term-actions">${actions.join('')}</div>` : ''}`;
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', card.id);
    button.setAttribute('aria-describedby', 'term-description');
    card.hidden = false;
    card.scrollTop = 0;
    position();
  }

  const inside = target => active && (active.contains(target) || card.contains(target));
  function leave() {
    clearTimeout(timer);
    if (!pinned && !inside(document.activeElement)) timer = setTimeout(close, 210);
  }
  // A rerender can put a new term under a stationary pointer. Wait for movement.
  root.addEventListener('pointermove', event => {
    if (pinned || event.pointerType === 'touch' || !event.target.matches('.term-trigger')) return;
    if (!card.contains(document.activeElement)) open(event.target);
  });
  root.addEventListener('pointerout', event => {
    if (active === event.target && !inside(event.relatedTarget)) leave();
  });
  card.addEventListener('pointerenter', () => clearTimeout(timer));
  card.addEventListener('pointerleave', leave);
  root.addEventListener('focusin', event => {
    if (!restoring && event.target.matches('.term-trigger')) open(event.target);
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('.term-trigger');
    if (!button) return;
    if (button === active && pinned) return close();
    open(button);
    pinned = true;
    if (event.detail === 0) (card.querySelector('a') || card.querySelector('button')).focus({ preventScroll: true });
  });
  card.addEventListener('click', event => {
    if (event.target.closest('button')) close(true);
  });
  document.addEventListener('pointerdown', event => {
    if (active && !inside(event.target)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (active && !inside(event.target)) close();
    else clearTimeout(timer);
  });
  document.addEventListener('keydown', event => {
    if (!active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close(inside(document.activeElement));
    } else if (event.key === 'Tab' && inside(event.target)) {
      const actions = card.querySelectorAll('button, a');
      if (event.target === active && !event.shiftKey) {
        event.preventDefault();
        (card.querySelector('a') || actions[0]).focus({ preventScroll: true });
      } else if (event.target === actions[0] && event.shiftKey) {
        event.preventDefault();
        close(true);
      } else if (event.target === actions[actions.length - 1] && !event.shiftKey) {
        // Continue the tab order from the text, not from the end of the document.
        close(true);
      }
    }
  });
  document.addEventListener('scroll', event => {
    if (!active || event.target === card) return;
    // Tabbing can scroll a term into view immediately after focusin.
    if (active.matches(':focus-visible') && !pinned) {
      const rect = active.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) return position();
    }
    close();
  }, true);
  window.addEventListener('resize', () => close());
  window.addEventListener('pagehide', () => close());
  return close;
}
