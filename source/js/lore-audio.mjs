import { syncDialogue } from './lore-sync.mjs';

// Both editions of the Codex share a listening preference. Only the
// control labels use the page language.
const traditional = document.documentElement.lang === 'zh-Hant';
const key = traditional ? 'marathon.lore.voice.tw' : 'marathon.lore.voice';
const version = new URL(import.meta.url).search;
let preference = traditional ? 'en' : 'zh';
const english = document.documentElement.lang.startsWith('en');
const labels = english
  ? { voice: 'Voice', zh: 'Chinese audio', en: 'English audio', shared: 'Shared audio',
      follow: 'Follow', stopFollow: 'Stop following dialogue', resume: 'Resume scroll',
      play: 'Play', pause: 'Pause', retry: 'Retry audio' }
  : { voice: '语音', zh: '中文语音', en: '英文语音', shared: '中英共用音轨',
      follow: '跟随', stopFollow: '暂停跟随对白', resume: '恢复跟随',
      play: '播放', pause: '暂停', retry: '重新加载音频' };

function readPreference() {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'zh' || saved === 'en') preference = saved;
  } catch { /* Use the in-memory choice when storage is disabled. */ }
  return preference;
}

function time(value) {
  const s = Math.floor(value || 0);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function player(host, choose, pauseOthers, signal) {
  const audio = host.querySelector('audio');
  const source = audio.querySelector('source');
  const recording = path => path?.endsWith('.opus') ? path + version : path;
  const choices = { zh: recording(source.getAttribute('src')), en: recording(audio.dataset.voiceEn) };
  const shared = choices.en === choices.zh;
  const selector = choices.en && !shared ? `
    <div class="voice-switch" role="group" aria-label="${labels.voice}">
      <button type="button" data-voice="zh" aria-label="${labels.zh}" title="${labels.zh}">${english ? 'ZH' : '中文'}</button>
      <button type="button" data-voice="en" aria-label="${labels.en}" title="${labels.en}">EN</button>
    </div>` : '';
  host.insertAdjacentHTML('afterbegin', `
    <div class="voice-bar">
      <span class="voice-label"><i aria-hidden="true"></i>${shared ? labels.shared : labels.voice}</span>
      ${selector}
      <span class="voice-time" aria-live="off"></span>
    </div>
    <div class="voice-transport">
      <button type="button" class="voice-play"><i aria-hidden="true"></i></button>
      <div class="detail-audio-track" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="100" data-audio-track="true">
        <div class="detail-audio-track-fill" data-audio-fill="true"></div>
      </div>
    </div>`);
  const buttons = host.querySelectorAll('[data-voice]');
  const play = host.querySelector('.voice-play');
  const clock = host.querySelector('.voice-time');
  const track = host.querySelector('[data-audio-track]');
  track.setAttribute('aria-label', audio.getAttribute('aria-label'));
  audio.hidden = true;
  audio.controls = false;
  const eager = !host.closest('.lore-article');
  let pending = null;
  let failed = false;
  let drag;
  const on = (el, event, handler) => el.addEventListener(event, handler, { signal });
  const duration = () => Number.isFinite(audio.duration) ? audio.duration : 0;
  const ratio = () => pending?.fraction ?? (duration() ? audio.currentTime / duration() : 0);
  const toggle = () => audio.paused || failed ? start() : audio.pause();
  const dialogue = syncDialogue(host, audio, labels, toggle, signal);

  function update() {
    const percent = Math.min(100, Math.max(0, ratio() * 100));
    const value = time(audio.currentTime) + (duration() ? ' / ' + time(audio.duration) : '');
    host.dataset.playing = String(!audio.paused && !failed);
    const action = failed ? labels.retry : audio.paused ? labels.play : labels.pause;
    play.setAttribute('aria-label', action);
    play.title = action;
    const text = failed ? labels.retry : value;
    if (clock.textContent !== text) clock.textContent = text;
    track.style.setProperty('--played', percent + '%');
    track.setAttribute('aria-valuenow', String(Math.round(percent)));
    track.setAttribute('aria-valuetext', value);
    if (failed) dialogue?.clear();
    else if (!pending) dialogue?.refresh();
  }

  function start() {
    if (failed) {
      failed = false;
      audio.load();
    }
    audio.play().catch(error => {
      if (signal.aborted || error.name === 'AbortError') return;
      failed = true;
      update();
    });
  }

  function select(lang) {
    if (!choices.en) lang = 'zh';
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.voice === lang));
    const previous = audio.lang || 'zh';
    audio.lang = shared ? 'zxx' : lang;
    if (source.getAttribute('src') === choices[lang]) return;
    // Keep the original anchor through rapid switches before metadata arrives.
    const playing = !audio.paused && !audio.ended;
    if (!pending && !audio.ended && audio.currentTime > 0) {
      pending = { ms: audio.currentTime * 1000, lang: previous, fraction: ratio() };
    }
    dialogue?.suspend();
    audio.pause();
    failed = false;
    source.setAttribute('src', choices[lang]);
    audio.preload = eager || pending ? 'metadata' : 'none';
    // Explicit load() overrides preload="none" in Chromium. On a page with
    // several logs, only the one being listened to should fetch audio.
    audio.src = choices[lang];
    if (playing) start();
    update();
  }

  on(audio, 'loadedmetadata', () => {
    if (pending && duration()) {
      const ms = pending.lang === audio.lang ? pending.ms : dialogue?.translate(pending.ms, pending.lang);
      audio.currentTime = Math.min(duration(), ms == null ? pending.fraction * duration() : ms / 1000);
      pending = null;
    }
    update();
  });
  on(audio, 'play', () => pauseOthers(audio));
  on(audio, 'playing', () => dialogue?.activate());
  for (const event of ['play', 'pause', 'timeupdate', 'durationchange', 'ended', 'seeking', 'seeked', 'ratechange']) on(audio, event, update);
  for (const node of [source, audio]) on(node, 'error', () => { failed = true; update(); });
  for (const button of buttons) on(button, 'click', () => choose(button.dataset.voice));

  on(play, 'click', toggle);
  function seek(fraction) {
    pending = null;
    audio.currentTime = Math.max(0, Math.min(1, fraction)) * duration();
    update();
  }
  on(track, 'pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    track.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, moved: false };
  });
  on(track, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.x) > 4) drag.moved = true;
    if (!drag.moved || !duration()) return;
    const rect = track.getBoundingClientRect();
    seek((event.clientX - rect.left) / rect.width);
  });
  on(track, 'pointerup', event => {
    if (drag?.id === event.pointerId && !drag.moved) toggle();
    drag = null;
  });
  on(track, 'pointercancel', () => { drag = null; });
  on(track, 'keydown', event => {
    if (event.key === ' ' || event.key === 'Enter') toggle();
    else if (event.key === 'Home') seek(0);
    else if (event.key === 'End') seek(1);
    else if (['ArrowLeft', 'ArrowDown'].includes(event.key)) seek(ratio() - 0.02);
    else if (['ArrowRight', 'ArrowUp'].includes(event.key)) seek(ratio() + 0.02);
    else return;
    event.preventDefault();
  });

  select(preference);
  if (eager) audio.preload = 'metadata';
  update();
  return { audio, select, dialogue };
}

export function setupAudioControls(root) {
  const hosts = root.querySelectorAll('[data-audio-control]');
  if (!hosts.length) return null;
  const controller = new AbortController();
  const { signal } = controller;
  readPreference();
  function choose(lang) {
    preference = lang;
    try { localStorage.setItem(key, lang); } catch { /* Keep the session preference. */ }
    for (const p of players) p.select(lang);
  }
  function pauseOthers(active) {
    for (const p of players) {
      if (p.audio === active) continue;
      if (!p.audio.paused) p.audio.pause();
      p.dialogue?.clear();
    }
  }
  const players = [...hosts].map(host => player(host, choose, pauseOthers, signal));
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      const lang = readPreference();
      for (const p of players) p.select(lang);
    }
  }, { signal });
  return () => {
    controller.abort();
    for (const { audio } of players) audio.pause();
  };
}

// The static reading pages retain native controls when JavaScript is off.
const article = document.querySelector('.lore-article');
if (article) setupAudioControls(article);
