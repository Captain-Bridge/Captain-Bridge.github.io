import { escapeHtml as esc } from '/js/archive-markdown.mjs';
import { filterIntros, introGroups, introSpeaker } from '/map/intros/catalog.mjs';
import { setupIntroVoice } from '/map/intros/voice.mjs';

const en = document.documentElement.lang.startsWith('en');
const T = (zh, english) => en ? english : zh;
const atlas = document.querySelector('.atlas');
const close = T('关闭', 'Close');

function dialog(className, title) {
  const box = document.createElement('dialog');
  box.className = 'field-dialog ' + className;
  box.setAttribute('aria-label', title);
  box.innerHTML = `<header><h2>${title}</h2><button type="button" aria-label="${close}" autofocus>
    <svg aria-hidden="true"><use href="#i-close"/></svg></button></header>`;
  box.querySelector('button').onclick = () => box.close();
  box.addEventListener('click', event => {
    if (event.target !== box) return;
    const rect = box.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) box.close();
  });
  atlas.append(box);
  return box;
}

const captions = {
  m: T('目标模型', 'Target model'),
  p: T('点位环境', 'Site surroundings'),
  n: T('附近环境', 'Nearby view'),
};

export function createLocationPreview(card) {
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'site-preview';
  open.hidden = true;
  open.setAttribute('aria-haspopup', 'dialog');
  card.querySelector('h2').before(open);

  const viewer = dialog('site-viewer', T('游戏内位置', 'In-game location'));
  viewer.insertAdjacentHTML('beforeend', `<div class="site-frame"></div>
    <footer><span></span><button type="button" aria-pressed="true">${T('目标标记', 'Target marker')}</button></footer>`);
  const frame = viewer.querySelector('.site-frame');
  const marker = viewer.querySelector('footer button');
  marker.onclick = () => marker.setAttribute('aria-pressed', String(frame.classList.toggle('has-target')));
  let current;
  viewer.addEventListener('close', () => frame.replaceChildren());

  return (point, label) => {
    if (current === point && !open.hidden) return;
    current = point;
    open.hidden = true;
    open.replaceChildren();
    if (!point?.view) return;
    const type = point.view.split('/').pop()[0];
    const caption = captions[type];
    const title = label || point.name;
    const img = new Image();
    img.decoding = 'async';
    img.width = 912;
    img.height = 600;
    img.alt = title + ' · ' + caption;
    img.onerror = () => { if (current === point) open.hidden = true; };
    const text = document.createElement('span');
    text.textContent = caption + ' ↗';
    open.replaceChildren(img, text);
    open.classList.toggle('has-target', type === 'm');
    open.setAttribute('aria-label', T('放大位置图', 'Enlarge location') + ' · ' + img.alt);
    open.hidden = false;
    img.src = point.view;
    open.onclick = () => {
      viewer.querySelector('h2').textContent = title;
      viewer.querySelector('footer span').textContent = caption + ' · ' + (type === 'n'
        ? T('根据附近可站立位置渲染，仅供辨认环境。', 'Rendered near the site. Use for orientation only.')
        : T('游戏模型渲染，实际陈设以当局为准。', 'Game model render. Objects may vary by run.'));
      frame.replaceChildren(img.cloneNode());
      frame.classList.toggle('has-target', type === 'm');
      marker.hidden = type !== 'm';
      marker.setAttribute('aria-pressed', String(!marker.hidden));
      viewer.showModal();
    };
  };
}

const groups = introGroups(en);

export function setupIntros(getZone, version) {
  const toggle = document.createElement('button');
  const title = T('开局通讯', 'Run intros');
  toggle.className = 'intro-toggle';
  toggle.title = title;
  toggle.setAttribute('aria-label', title);
  toggle.setAttribute('aria-haspopup', 'dialog');
  toggle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 10v4m4-9v14M10 2v20m4-16v12m4-10v8m4-6v4"/></svg><span>${title}</span>`;
  atlas.querySelector('.atlas-help').before(toggle);

  const box = dialog('intro-browser', title);
  const filter = T('筛选通讯', 'Filter intros');
  const search = T('搜索角色或台词', 'Find a speaker or line');
  const play = T('播放', 'Play');
  const pause = T('暂停', 'Pause');
  box.insertAdjacentHTML('beforeend', `<div class="intro-tools">
    <select aria-label="${filter}">${Object.entries(groups).map(([key, label]) =>
      `<option value="${key}">${label}</option>`).join('')}</select>
    <input aria-label="${search}" type="search" placeholder="${T('角色或台词', 'Speaker or line')}">
    </div><div class="intro-summary">
      <p class="intro-count" aria-live="polite"></p><div class="intro-voice"></div>
    </div>
    <div class="intro-list"></div>
    <footer>${T('可用中英文角色名或台词搜索。', 'Search either language by speaker or line.')}
      <a href="${en ? '/en' : document.documentElement.lang === 'zh-Hant' ? '/zh-hant' : ''}/map/intros/">${T('完整语音库', 'Audio library')} ↗</a></footer>`);
  const select = box.querySelector('select');
  const query = box.querySelector('input');
  const status = box.querySelector('.intro-count');
  const list = box.querySelector('.intro-list');
  const library = box.querySelector('footer a');
  const audio = new Audio();
  let rows, playing, queue = [];
  const voice = setupIntroVoice(box.querySelector('.intro-voice'), audio, en, {
    failed() {
      clear();
      status.textContent = T('音频未能加载，可重试。', 'Audio unavailable. Try again.');
    },
  });

  function state(button, active) {
    if (!button) return;
    button.setAttribute('aria-pressed', String(active));
    button.title = active ? pause : play;
    button.setAttribute('aria-label', button.title + ' · ' + button.querySelector('span').textContent);
  }
  function clear() {
    voice.stop();
    state(playing, false);
    playing = null;
    queue = [];
  }
  function next() {
    const clip = queue.shift();
    if (!clip) { clear(); return; }
    library.hash = clip;
    state(playing, true);
    voice.play(clip);
  }
  audio.onended = next;
  box.addEventListener('close', clear);
  list.onclick = event => {
    const button = event.target.closest('button[data-clips]');
    if (!button) return;
    if (playing === button && !audio.paused) {
      audio.pause();
      state(button, false);
    } else if (playing === button) {
      state(button, true);
      voice.play(voice.clip);
    } else {
      clear();
      playing = button;
      queue = button.dataset.clips.split(' ');
      next();
    }
  };

  function line(parts) {
    const text = parts.map(p => en ? p.en : p.zh).join(' ');
    return `<button type="button" data-clips="${parts.map(p => p.clip).join(' ')}"
      aria-pressed="false" aria-label="${play} · ${esc(text)}" title="${play}"><span>${esc(text)}</span></button>`;
  }

  function render() {
    if (!rows) return;
    clear();
    const result = filterIntros(rows, select.value, query.value);
    library.search = select.value === 'all' ? '' : '?group=' + select.value;
    library.hash = query.value.trim() ? result[0]?.lines[0].clip || '' : '';
    const count = result.reduce((sum, row) => sum + row.lines.length + (row.override?.length || 0), 0);
    status.textContent = en ? `${result.length} groups · ${count} clips` : `${result.length} 组通讯 · ${count} 段语音`;
    list.innerHTML = result.map(row => `<article>
      <small>${groups[row.group]}　/　${esc(introSpeaker(row.lines[0], en))}</small>${line(row.lines)}
      ${row.override ? `<section><small>${esc(introSpeaker(row.override[0], en))}　/　${T('接续其中一句', 'One of the following')}</small>
        ${row.override.map(p => line([p])).join('')}</section>` : ''}
    </article>`).join('') || `<p>${T('没有匹配的台词，试试其他地图或关键词。', 'No matching lines. Try a different map or keyword.')}</p>`;
    list.scrollTop = 0;
  }
  select.onchange = query.oninput = render;
  toggle.onclick = async () => {
    const zone = getZone();
    select.value = Object.hasOwn(groups, zone) ? zone : 'all';
    query.value = '';
    box.showModal();
    if (!rows) {
      status.textContent = T('正在读取通讯…', 'Loading intros…');
      try {
        const response = await fetch('/map/atlas/intros.json' + version);
        if (!response.ok) throw new Error(response.status);
        rows = await response.json();
      } catch {
        status.textContent = T('通讯未能加载，请重新打开。', 'Could not load intros. Reopen to try again.');
        return;
      }
    }
    render();
  };
}
