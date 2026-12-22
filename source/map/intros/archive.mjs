import { filterIntros, introGroups, introSpeaker } from './catalog.mjs';
import { setupIntroVoice } from './voice.mjs';

const en = document.documentElement.lang.startsWith('en');
const t = (zh, english) => en ? english : zh;
const groups = introGroups(en);
const root = document.querySelector('.transmissions');
const el = selector => root.querySelector(selector);
const embedded = document.getElementById('tx-offline');
const total = el('.tx-total');
const panel = el('.tx-console');

function icon(path) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
}
const playIcon = icon('M6 4 20 12 6 20Z');
const pauseIcon = icon('M5 4H10V20H5ZM14 4H19V20H14Z');
const saveIcon = icon('M11 2h2v11l4-4 1.5 1.5-6.5 6.4-6.5-6.4L7 9l4 4ZM3 15h2v5h14v-5h2v7H3Z');
const play = t('播放', 'Play');
const pause = t('暂停', 'Pause');
const number = n => String(n).padStart(3, '0');
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
const summary = (count, clips) => en ? `${count} groups · ${clips} clips` : `${count} 组通讯 · ${clips} 段语音`;

async function load() {
  if (embedded) return JSON.parse(embedded.textContent);
  const response = await fetch('/map/atlas/intros.json' + new URL(import.meta.url).search);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return { rows: await response.json() };
}

function mount({ rows, audioFiles }) {
  const groupKeys = Object.keys(groups);
  rows.sort((a, b) => groupKeys.indexOf(a.group) - groupKeys.indexOf(b.group));
  const tracks = [];
  for (const row of rows) {
    row.tracks = [...row.lines, ...(row.override || [])].map((part, i) => {
      const alternate = i >= row.lines.length;
      const track = {
        ...part, alternate, group: row.group, no: number(tracks.length + 1),
        speaker: introSpeaker(part, en),
        text: en ? part.en : part.zh,
        continues: i + 1 < row.lines.length,
      };
      tracks.push(track);
      return track;
    });
  }
  const filters = groupKeys.map(key => ({ key, count: filterIntros(rows, key, '').length }));
  const filterLabel = t('通讯分类', 'Categories');
  const search = t('搜索角色、台词或语音编号', 'Find a speaker, line or clip ID');
  const hint = matchMedia('(max-width: 600px)').matches ? t('角色、台词、编号', 'Search clips') : search;
  total.textContent = summary(rows.length, tracks.length);
  panel.innerHTML = `<aside class="tx-side">
      <h2>${filterLabel}</h2>
      ${filters.map(({ key, count }) => `<button data-group="${key}">${groups[key]}<b>${count}</b></button>`).join('')}
      <p>${t('中英文原声按开局事件归类。实际播出取决于当局条件。', 'Chinese and English recordings grouped by entry event. Actual playback depends on run conditions.')}</p>
    </aside>
    <section class="tx-main">
      <div class="tx-tools">
        <select aria-label="${filterLabel}">${filters.map(({ key, count }) => `<option value="${key}">${groups[key]} · ${count}</option>`).join('')}</select>
        <input type="search" placeholder="${hint}" aria-label="${search}">
        <div class="intro-voice"></div>
        <label><input type="checkbox" class="tx-bilingual">${t('中英对照', 'Bilingual')}</label>
      </div>
      <div class="tx-result"><strong></strong><span aria-live="polite"></span></div>
      <div class="tx-list" role="region" aria-label="${t('语音列表', 'Recordings')}" tabindex="0"></div>
    </section>
    <div class="tx-player">
      <div class="tx-transport">
        <button class="tx-before" aria-label="${t('上一段', 'Previous')}">${icon('M4 5H6V19H4ZM20 5 8 12 20 19Z')}</button>
        <button class="tx-toggle" aria-label="${play}">${playIcon}</button>
        <button class="tx-next" aria-label="${t('下一段', 'Next')}">${icon('M18 5H20V19H18ZM4 5 16 12 4 19Z')}</button>
      </div>
      <div class="tx-current">
        <button class="tx-locate" title="${t('定位当前语音', 'Locate current clip')}"></button>
        <div class="tx-progress"><span>0:00</span><input type="range" min="0" max="1" step=".01" value="0" disabled aria-label="${t('播放进度', 'Seek')}"><span>--:--</span></div>
      </div>
      <label><input type="checkbox" class="tx-auto">${t('连续播放', 'Continuous')}</label>
    </div>
    <audio preload="none"></audio>`;

  const audio = el('audio');
  const list = el('.tx-list');
  const select = el('select');
  const query = el('input[type=search]');
  const seek = el('input[type=range]');
  const status = el('.tx-result span');
  const locate = el('.tx-locate');
  let visible = [], current, selectedButton;

  function labelDownload(button) {
    const label = audio.lang === 'en' ? t('下载英文语音', 'Download English audio') : t('下载中文语音', 'Download Chinese audio');
    button.title = label + ' · ' + button.dataset.save;
    button.setAttribute('aria-label', button.title);
  }
  const voice = setupIntroVoice(el('.intro-voice'), audio, en, {
    files: audioFiles,
    changed() { list.querySelectorAll('.tx-save').forEach(labelDownload); },
    failed() {
      status.textContent = t('无法播放，请重试。', 'Playback failed. Try again.');
      sync();
    },
  });

  function controls(button, active) {
    if (!button) return;
    button.innerHTML = active ? pauseIcon : playIcon;
    button.setAttribute('aria-label', active ? pause : play);
  }

  function sync() {
    const active = !audio.paused && !audio.ended;
    controls(el('.tx-toggle'), active);
    controls(selectedButton?.querySelector('.tx-icon'), active);
    panel.classList.toggle('tx-playing', active);
  }

  function progress() {
    const duration = audio.duration;
    seek.disabled = !Number.isFinite(duration) || !duration;
    seek.max = seek.disabled ? 1 : duration;
    seek.value = audio.currentTime || 0;
    seek.previousElementSibling.textContent = clock(audio.currentTime || 0);
    seek.nextElementSibling.textContent = seek.disabled ? '--:--' : clock(duration);
  }

  function center() {
    if (selectedButton) list.scrollTop = selectedButton.offsetTop - (list.clientHeight - selectedButton.offsetHeight) / 2;
  }

  function choose(track, reveal = false) {
    selectedButton?.removeAttribute('aria-current');
    controls(selectedButton?.querySelector('.tx-icon'), false);
    current = track;
    selectedButton = track && list.querySelector('[data-clip="' + track.clip + '"]');
    selectedButton?.setAttribute('aria-current', 'true');
    const i = visible.indexOf(track);
    el('.tx-before').disabled = i <= 0;
    el('.tx-next').disabled = i < 0 || i + 1 === visible.length;
    el('.tx-toggle').disabled = locate.disabled = !track;
    locate.textContent = track ? `${track.no}　${track.speaker}　/　${track.text}` : '';
    if (voice.clip && voice.clip !== track?.clip) {
      voice.stop();
      progress();
    }
    if (reveal) center();
    sync();
  }

  function start(track, reveal = false) {
    if (!track) return;
    choose(track, reveal);
    if (!embedded) {
      const url = new URL(location.href);
      if (select.value === 'all') url.searchParams.delete('group');
      else url.searchParams.set('group', select.value);
      url.hash = track.clip;
      history.replaceState(null, '', url);
    }
    voice.play(track.clip);
  }

  function toggle(track) {
    if (track === current && !audio.paused) audio.pause();
    else start(track);
  }

  function step(delta) {
    const track = visible[visible.indexOf(current) + delta];
    if (track) start(track, true);
  }

  audio.onplay = audio.onpause = sync;
  audio.ontimeupdate = audio.ondurationchange = progress;
  audio.onended = () => {
    if (current?.continues || el('.tx-auto').checked) step(1);
    sync();
  };
  seek.oninput = () => { audio.currentTime = Number(seek.value); };
  el('.tx-before').onclick = () => step(-1);
  el('.tx-next').onclick = () => step(1);
  el('.tx-toggle').onclick = () => toggle(current);
  locate.onclick = center;
  el('.tx-bilingual').onchange = event => list.classList.toggle('both', event.target.checked);

  function renderTrack(track, note) {
    const row = document.createElement('div');
    row.className = 'tx-track' + (track.alternate ? ' tx-signal' : '');
    row.innerHTML = `<button class="tx-line" data-clip="${track.clip}">
      <span class="tx-icon">${playIcon}</span>
      <span class="tx-copy"><small></small><span></span><span class="tx-alt" lang="${en ? 'zh-CN' : 'en'}"></span></span>
      </button><button class="tx-save">${saveIcon}</button>`;
    row.querySelector('small').textContent = [track.no, groups[track.group], track.speaker, note].filter(Boolean).join('  /  ');
    row.querySelector('.tx-copy span').textContent = track.text;
    row.querySelector('.tx-alt').textContent = en ? track.zh : track.en;
    row.querySelector('.tx-line').onclick = () => toggle(track);
    const save = row.querySelector('.tx-save');
    save.dataset.save = track.clip;
    labelDownload(save);
    save.onclick = () => {
      const link = document.createElement('a');
      link.href = voice.url(track.clip);
      link.download = [track.no, groups[track.group], track.speaker, track.clip, audio.lang].join('-') + '.m4a';
      link.click();
    };
    return row;
  }

  function render() {
    const result = filterIntros(rows, select.value, query.value);
    visible = result.flatMap(row => row.tracks);
    for (const button of panel.querySelectorAll('[data-group]')) {
      button.setAttribute('aria-pressed', String(button.dataset.group === select.value));
    }
    el('.tx-result strong').textContent = groups[select.value];
    status.textContent = summary(result.length, visible.length);
    const fragment = document.createDocumentFragment();
    for (const row of result) {
      for (const [index, track] of row.tracks.entries()) {
        if (row.override && index === row.lines.length) {
          const hint = document.createElement('p');
          hint.textContent = t(`信号覆盖后，${track.speaker}会接着说以下四句之一。`, `${track.speaker} follows the override with one of these four lines.`);
          fragment.append(hint);
        }
        const note = row.lines.length > 1 ? t('连句 ', 'Sequence ') + (index + 1) + '/' + row.lines.length : '';
        fragment.append(renderTrack(track, note));
      }
    }
    if (!result.length) {
      const empty = document.createElement('p');
      empty.textContent = t('没有匹配的通讯。试试其他分类或关键词。', 'No matches. Try another category or keyword.');
      fragment.append(empty);
    }
    list.replaceChildren(fragment);
    list.scrollTop = 0;
    choose(visible.includes(current) ? current : visible[0]);
  }

  for (const button of panel.querySelectorAll('[data-group]')) {
    button.onclick = () => { select.value = button.dataset.group; render(); };
  }
  select.onchange = query.oninput = render;
  const initialGroup = new URLSearchParams(location.search).get('group');
  if (Object.hasOwn(groups, initialGroup)) select.value = initialGroup;
  render();
  function followHash() {
    const track = tracks.find(item => item.clip === location.hash.slice(1));
    if (!track) return;
    if (!visible.includes(track)) {
      query.value = '';
      select.value = 'all';
      render();
    }
    choose(track, true);
  }
  followHash();
  window.addEventListener('hashchange', followHash);
}

load().then(mount).catch(error => {
  total.textContent = t('通讯加载失败，请重新打开。', 'Could not load dialogue. Reopen to retry.');
  total.style.display = 'block';
  console.error(error);
});
