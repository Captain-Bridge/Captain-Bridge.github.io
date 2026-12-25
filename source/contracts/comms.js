import { createDelivery } from '/js/asset-delivery.js';

const delivery = createDelivery();
const $ = selector => document.querySelector(selector);
const labels = { intro: '首次联络', accept: '接取通讯', complete: '完成通讯' };
const dialog = $('.ct-player'), film = $('.ct-film'), screen = $('.ct-screen');
const audio = $('.ct-film audio'), video = $('.ct-film video'), caption = $('.ct-caption');
const play = $('#ct-play'), mute = $('#ct-mute'), seek = $('#ct-seek'), expand = $('#ct-expand');
const transcript = $('.ct-script'), status = $('.ct-stream-status');
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
const pageLang = document.documentElement.lang.startsWith('en') ? 'en' : 'zh';
const traditional = document.documentElement.lang === 'zh-Hant';
const voiceKey = traditional ? 'marathon.contracts.voice.tw' : 'marathon.contracts.voice';
const voiceControl = $('.ct-filmbar .ct-voice');
let voice = traditional ? 'en' : pageLang, displayed;
let manifest, speakers, active, speaker, cueIndex, request, voiceRequest, loop, stallTimer;

function mediaPath(name, file = manifest.files[name]) {
  const version = file.sha256.slice(0, 12);
  const audioRoot = voice === 'en' && name.endsWith('.m4a') ? '/en' : '';
  return `${audioRoot}/contracts/comms/${name}?v=${version}`;
}

function recording(scene) {
  const dub = voice === pageLang ? null : scene.alternate;
  return {
    scene, file: dub?.file ?? manifest.files[scene.id + '.m4a'],
    duration: dub?.duration ?? scene.duration,
    cues: dub ? scene.cues.map(([, id, text], i) => [dub.starts[i], id, text]) : scene.cues,
  };
}

// Corresponding lines can have different lengths, even in equally long clips.
function matchingTime(from, to, seconds) {
  const ms = Math.round(seconds * 1000);
  const i = from.cues.findLastIndex(([start]) => start <= ms);
  const start = from.cues[i]?.[0] ?? 0, end = from.cues[i + 1]?.[0] ?? from.duration;
  const next = to.cues[i]?.[0] ?? 0, until = to.cues[i + 1]?.[0] ?? to.duration;
  const fraction = Math.min(1, (ms - start) / (end - start));
  return (next + fraction * (until - next)) / 1000;
}

function selectVoice(lang) {
  const changed = voice !== lang;
  voice = lang;
  for (const button of document.querySelectorAll('.ct-voice [data-voice]')) {
    button.setAttribute('aria-pressed', String(button.dataset.voice === voice));
  }
  for (const button of document.querySelectorAll('.ct-replays [data-replay]')) {
    button.querySelector('time').textContent = clock(recording(displayed[button.dataset.replay]).duration / 1000);
  }
  if (changed && active) startTrack(active.scene);
}

function restoreVoice() {
  let saved;
  try {
    saved = localStorage.getItem(voiceKey);
  } catch { /* The current page can still remember a choice. */ }
  selectVoice(saved === 'en' || saved === 'zh' ? saved : voice);
}
restoreVoice();
window.addEventListener('pageshow', event => { if (event.persisted) restoreVoice(); });
$('.ct').addEventListener('click', event => {
  const button = event.target.closest('.ct-voice [data-voice]');
  if (!button) return;
  try { localStorage.setItem(voiceKey, button.dataset.voice); } catch { /* Optional storage. */ }
  selectVoice(button.dataset.voice);
});

export async function loadComms(version) {
  try {
    const response = await fetch('/contracts/comms.json' + version);
    if (response.ok) manifest = await response.json();
  } catch { /* A missing recording index should not block the contract guide. */ }
}

export function commsFor(data, faction, contract) {
  if (!manifest || manifest.build !== data.build) return {};
  speakers ??= { uesc: 'UESC', ...Object.fromEntries(data.factions.map(f => [f.id, f.agent])) };
  const first = faction.priority[0]?.[0] === contract;
  return { ...(first && { intro: manifest.intro[faction.id] }), ...manifest.contracts[contract.id] };
}

export function commsButtons(scenes) {
  displayed = scenes;
  if (!Object.keys(scenes).length) return '';
  return '<div class="ct-transmissions">' + voiceControl.outerHTML +
    '<div class="ct-replays">' + Object.entries(scenes).map(([key, scene]) =>
    `<button type="button" data-replay="${key}" aria-haspopup="dialog">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1v14l11-7Z"/></svg>
      ${labels[key]}<time>${clock(recording(scene).duration / 1000)}</time>
    </button>`).join('') + '</div></div>';
}

function message(text) {
  status.textContent = text;
  status.hidden = !text;
}

function release(media) {
  media.pause();
  if (media === audio && media.src) URL.revokeObjectURL(media.src);
  media.removeAttribute('src');
  media.load();
}

function cleanup() {
  if (document.fullscreenElement === film) document.exitFullscreen().catch(() => {});
  active = speaker = loop = null;
  clearTimeout(stallTimer);
  request.abort();
  voiceRequest.abort();
  release(audio);
  release(video);
  transcript.open = false;
  transcript.querySelector('div').replaceChildren();
}

export function closeComms() {
  if (dialog.open) dialog.close();
  if (active) cleanup();
}

function startAudio() {
  const track = active;
  if (audio.ended) {
    audio.currentTime = 0;
    video.currentTime = 0;
    sync();
  }
  audio.play().catch(error => {
    if (track === active && error.name !== 'AbortError') {
      setPlaying(false);
      message(error.name === 'NotAllowedError' ? '请点击画面开始播放。' : '未能播放配音，请点播放重试，或展开通讯全文。');
    }
  });
}

// A blob keeps seeking possible on hosts that answer Range requests with HTTP 200.
async function loadVoice(track, signal) {
  try {
    const name = track.scene.id + '.m4a';
    const source = await delivery.source(mediaPath(name, track.file), track.file, signal);
    let blob = source;
    if (!(source instanceof Blob)) {
      const response = await fetch(source, { signal });
      if (!response.ok) throw new Error('Unavailable recording');
      blob = await response.blob();
    }
    if (signal.aborted) return;
    audio.preload = 'metadata';
    audio.src = URL.createObjectURL(blob);
    audio.load();
  } catch {
    if (!signal.aborted) voiceError();
  }
}

function voiceError() {
  play.disabled = false;
  setPlaying(false);
  message('配音载入失败，请点播放重试，或展开通讯全文。');
}

// Keep native streaming and seeking. A successful connection can still hang
// mid-loop, so watch the actual playback clock while the voice is playing.
function watchVideo() {
  clearTimeout(stallTimer);
  if (!loop?.alternate || audio.paused || audio.ended) return;
  const target = loop;
  let last = performance.now(), time = video.currentTime;
  function check() {
    if (target !== loop || audio.paused || audio.ended) return;
    const now = performance.now();
    if (document.hidden || video.currentTime !== time) {
      time = video.currentTime;
      last = now;
    } else if (now - last >= 3500) {
      retryVideo();
      return;
    }
    stallTimer = setTimeout(check, 500);
  }
  stallTimer = setTimeout(check, 500);
}

function attachVideo(path, src) {
  clearTimeout(stallTimer);
  loop = { path, alternate: src !== path };
  video.crossOrigin = 'anonymous';
  video.src = src;
  video.load();
  if (!audio.paused) startVideo();
}

function retryVideo() {
  if (!loop?.alternate) return false;
  delivery.failed();
  // The metadata callback resynchronizes this character's loop to the voice.
  // Leave voice, subtitles, transcript, mute and pause state untouched.
  attachVideo(loop.path, loop.path);
  return true;
}

async function changeSpeaker(id, signal) {
  clearTimeout(stallTimer);
  loop = null;
  const name = id + '.mp4', path = mediaPath(name);
  const src = await delivery.video(path, manifest.files?.[name]);
  if (!signal.aborted && speaker === id) attachVideo(path, src);
}

function startVideo() {
  if (!loop) return;
  const target = loop;
  watchVideo();
  video.play().catch(error => {
    if (target !== loop || error.name === 'AbortError') return;
    clearTimeout(stallTimer);
    if (error.name === 'NotAllowedError' || !retryVideo()) message('画面暂时无法播放，可继续听取配音和查看字幕。');
  });
}

// The voice track is the clock. Only the speaking character's loop is requested.
function sync(seeking = false) {
  if (!active) return;
  const time = active.pending?.time ?? audio.currentTime;
  seek.value = time;
  $('#ct-clock').textContent = clock(time);
  seek.setAttribute('aria-valuetext', clock(time) + ' / ' + clock(active.duration / 1000));
  const now = Math.round(time * 1000);
  const i = active.cues.findLastIndex(([ms]) => ms <= now);
  if (i === cueIndex && !seeking) return;
  cueIndex = i;
  const [, id, line] = active.cues[Math.max(0, i)];
  caption.textContent = i < 0 ? '' : line;
  if (id !== speaker) {
    speaker = id;
    $('.ct-speaker').textContent = speakers[id];
    changeSpeaker(id, request.signal);
  }
  if (seeking && loop && video.duration && video.seekable.length && video.seekable.end(0) > 0) {
    let first = Math.max(0, i);
    while (first > 0 && active.cues[first - 1][1] === id) first--;
    const start = first ? active.cues[first][0] / 1000 : 0;
    video.currentTime = Math.max(0, time - start) % video.duration;
  }
}

function startTrack(scene, resume = active?.pending?.resume ?? (!active || !audio.paused)) {
  const next = recording(scene);
  const time = active?.pending?.time ?? (audio.ended ? 0 : audio.currentTime);
  next.pending = {
    time: active ? matchingTime(active, next, time) : 0,
    resume,
  };
  voiceRequest?.abort();
  voiceRequest = new AbortController();
  if (audio.hasAttribute('src')) release(audio);
  video.pause();
  active = next;
  audio.lang = voice;
  cueIndex = null;
  $('#ct-end').textContent = clock(active.duration / 1000);
  seek.max = active.duration / 1000;
  play.disabled = seek.disabled = true;
  setPlaying(next.pending.resume);
  message('');
  for (const [i, label] of transcript.querySelectorAll('b').entries()) {
    const [ms, id] = active.cues[i];
    label.textContent = clock(ms / 1000) + '  ' + speakers[id];
  }
  // Request the recording first so the speaker video joins the same route decision.
  loadVoice(active, voiceRequest.signal);
  sync();
}

export function openComms(scene, phase, title) {
  if (!scene) return;
  request = new AbortController();
  $('#ct-phase').textContent = labels[phase];
  $('#ct-playing').textContent = title;
  const list = transcript.querySelector('div');
  for (const [i, [, , text]] of scene.cues.entries()) {
    const line = document.createElement('button'), label = document.createElement('b');
    line.append(label, text);
    line.onclick = () => {
      if (seek.disabled) return;
      audio.currentTime = active.cues[i][0] / 1000;
      sync(true);
      if (audio.paused) startAudio();
    };
    list.append(line);
  }
  dialog.showModal();
  dialog.scrollTop = 0;
  video.muted = true;
  startTrack(scene);
}

function toggle() {
  if (!active || play.disabled) return;
  if (active.pending || audio.error) {
    startTrack(active.scene, true);
    return;
  }
  if (audio.paused) startAudio();
  else audio.pause();
}

function setPlaying(playing) {
  play.setAttribute('aria-label', playing ? '暂停' : '播放');
  play.querySelector('path').setAttribute('d', playing ? 'M5 3h5v18H5zm9 0h5v18h-5z' : 'M6 3v18l15-9Z');
  screen.classList.toggle('is-paused', !playing);
}

audio.onloadedmetadata = () => {
  if (!active?.pending || !audio.readyState) return;
  const { time, resume } = active.pending;
  active.pending = null;
  if (time) audio.currentTime = time;
  play.disabled = seek.disabled = false;
  sync(true);
  if (resume) startAudio();
};
audio.onplaying = () => {
  if (!active || active.pending || audio.paused) return;
  if (!video.error) message('');
  setPlaying(true);
  startVideo();
};
audio.onwaiting = () => {
  clearTimeout(stallTimer);
  video.pause();
};
audio.onpause = () => {
  if (active?.pending || !audio.paused) return;
  clearTimeout(stallTimer);
  setPlaying(false);
  video.pause();
};
audio.ontimeupdate = () => sync();
audio.onseeked = () => sync(true);
video.onloadedmetadata = () => sync(true);
audio.onerror = () => { if (active && audio.error) voiceError(); };
video.onerror = () => {
  if (active && loop && !retryVideo()) message('画面载入失败，可继续听取配音和查看字幕。');
};
seek.oninput = () => {
  audio.currentTime = Number(seek.value);
  sync(true);
};
play.onclick = screen.onclick = toggle;
mute.onclick = () => {
  audio.muted = !audio.muted;
  mute.setAttribute('aria-label', audio.muted ? '取消静音' : '静音');
};
expand.hidden = !document.fullscreenEnabled;
expand.onclick = async () => {
  try {
    if (document.fullscreenElement === film) await document.exitFullscreen();
    else await film.requestFullscreen();
  } catch { message('当前浏览器无法切换全屏。'); }
};
film.onfullscreenchange = () => expand.setAttribute('aria-label', document.fullscreenElement === film ? '退出全屏' : '全屏');
$('#ct-close').onclick = closeComms;
dialog.onclick = e => { if (e.target === dialog) closeComms(); };
dialog.onclose = () => { if (!dialog.open && active) cleanup(); };
window.addEventListener('pagehide', closeComms);
