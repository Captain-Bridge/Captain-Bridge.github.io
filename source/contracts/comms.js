import { createDelivery } from '/js/asset-delivery.js';

const delivery = createDelivery();
const $ = selector => document.querySelector(selector);
const labels = { intro: '首次联络', accept: '接取通讯', complete: '完成通讯' };
const dialog = $('.ct-player'), film = $('.ct-film'), screen = $('.ct-screen');
const audio = $('.ct-film audio'), video = $('.ct-film video'), caption = $('.ct-caption');
const play = $('#ct-play'), mute = $('#ct-mute'), seek = $('#ct-seek'), expand = $('#ct-expand');
const transcript = $('.ct-script'), status = $('.ct-stream-status');
const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
let manifest, speakers, active, speaker, cueIndex, request, loop, stallTimer;

function mediaPath(name) {
  const version = manifest.files?.[name]?.sha256.slice(0, 12) || manifest.build;
  const audioRoot = document.documentElement.lang === 'en' && name.endsWith('.m4a') ? '/en' : '';
  return `${audioRoot}/contracts/comms/${name}?v=${version}`;
}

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
  if (!Object.keys(scenes).length) return '';
  return '<div class="ct-replays">' + Object.entries(scenes).map(([key, scene]) =>
    `<button type="button" data-replay="${key}" aria-haspopup="dialog">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1v14l11-7Z"/></svg>
      ${labels[key]}<time>${clock(scene.duration / 1000)}</time>
    </button>`).join('') + '</div>';
}

function message(text) {
  status.textContent = text;
  status.hidden = !text;
}

function release(media) {
  media.pause();
  media.removeAttribute('src');
  media.load();
}

function cleanup() {
  if (document.fullscreenElement === film) document.exitFullscreen().catch(() => {});
  active = speaker = loop = null;
  clearTimeout(stallTimer);
  request.abort();
  URL.revokeObjectURL(audio.src);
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
  if (audio.ended) {
    audio.currentTime = 0;
    video.currentTime = 0;
    sync();
  }
  audio.play().catch(error => {
    if (active && error.name !== 'AbortError') {
      setPlaying(false);
      message(error.name === 'NotAllowedError' ? '请点击画面开始播放。' : '未能播放配音，请点播放重试，或展开通讯全文。');
    }
  });
}

// The largest voice file is under 640 KiB. A blob keeps seeking possible on
// static hosts that answer Range requests with the entire file (HTTP 200).
async function loadVoice(scene, signal) {
  try {
    const name = scene.id + '.m4a';
    const source = await delivery.source(mediaPath(name), manifest.files?.[name], signal);
    let blob = source;
    if (!(source instanceof Blob)) {
      const response = await fetch(source, { signal });
      if (!response.ok) throw new Error('Unavailable recording');
      blob = await response.blob();
    }
    if (signal.aborted) return;
    audio.src = URL.createObjectURL(blob);
    play.disabled = false;
    audio.load();
    startAudio();
  } catch {
    if (!signal.aborted) message('配音载入失败，可展开通讯全文。');
  }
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
  const time = audio.currentTime;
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

export function openComms(scene, phase, title) {
  if (!scene) return;
  active = scene;
  request = new AbortController();
  cueIndex = null;
  $('#ct-phase').textContent = labels[phase];
  $('#ct-playing').textContent = title;
  $('#ct-end').textContent = clock(scene.duration / 1000);
  seek.max = scene.duration / 1000;
  play.disabled = seek.disabled = true;
  screen.classList.remove('is-paused');
  message('');
  const list = transcript.querySelector('div');
  for (const [ms, id, text] of scene.cues) {
    const line = document.createElement('button'), label = document.createElement('b');
    label.textContent = clock(ms / 1000) + '  ' + speakers[id];
    line.append(label, text);
    line.onclick = () => {
      if (seek.disabled) return;
      audio.currentTime = ms / 1000;
      sync(true);
      if (audio.paused) startAudio();
    };
    list.append(line);
  }
  dialog.showModal();
  dialog.scrollTop = 0;
  video.muted = true;
  // Start the voice request first so the video joins the same route decision.
  loadVoice(scene, request.signal);
  sync();
}

function toggle() {
  if (play.disabled) return;
  if (audio.paused) startAudio();
  else audio.pause();
}

function setPlaying(playing) {
  play.setAttribute('aria-label', playing ? '暂停' : '播放');
  play.querySelector('path').setAttribute('d', playing ? 'M5 3h5v18H5zm9 0h5v18h-5z' : 'M6 3v18l15-9Z');
  screen.classList.toggle('is-paused', !playing);
}

audio.onloadedmetadata = () => { seek.disabled = false; };
audio.onplaying = () => {
  if (!active) return;
  if (!video.error) message('');
  setPlaying(true);
  startVideo();
};
audio.onwaiting = () => {
  clearTimeout(stallTimer);
  video.pause();
};
audio.onpause = () => {
  clearTimeout(stallTimer);
  setPlaying(false);
  video.pause();
};
audio.ontimeupdate = () => sync();
audio.onseeked = () => sync(true);
video.onloadedmetadata = () => sync(true);
audio.onerror = () => { if (active) message('配音载入失败，可展开通讯全文。'); };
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
