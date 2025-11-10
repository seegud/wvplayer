const player = document.getElementById('ios-player');
const video = document.getElementById('video');
const controls = document.getElementById('controls');
const btnPlay = document.getElementById('btnPlay');
const btnMute = document.getElementById('btnMute');
const btnFullscreen = document.getElementById('btnFullscreen');
const iconPlay = document.getElementById('iconPlay');
const iconMute = document.getElementById('iconMute');
const iconFullscreen = document.getElementById('iconFullscreen');
const btnPip = document.getElementById('btnPip');
const iconPip = document.getElementById('iconPip');
const volumeOverlay = document.getElementById('volumeOverlay');
const fileInput = document.getElementById('fileInput');
const btnChoose = document.getElementById('btnChoose');
const btnClear = document.getElementById('btnClear');
const fileName = document.getElementById('fileName');
const timeCurrent = document.getElementById('timeCurrent');
const timeTotal = document.getElementById('timeTotal');
const progress = document.getElementById('progress');
const progressTrack = progress.querySelector('.progress-track');
const progressFill = progress.querySelector('.progress-fill');
const progressThumb = progress.querySelector('.progress-thumb');
const progressBuffer = progress.querySelector('.progress-buffer');
const volumeSlider = document.getElementById('volumeSlider');
const volumeTrack = volumeSlider.querySelector('.volume-track');
const volumeFill = volumeSlider.querySelector('.volume-fill');
const volumeThumb = volumeSlider.querySelector('.volume-thumb');
// 拖动时间预览提示元素（挂载到进度条）
const scrubHint = document.createElement('div');
scrubHint.className = 'scrub-hint';
progress.appendChild(scrubHint);

// 全屏右侧上下滑动调节音量（移动端）所需状态
let volumeGestureActive = false;
let volumeGesturePointerId = null;
let volumeGestureStartY = 0;
let volumeGestureStartVol = 0;
const VOLUME_GESTURE_ZONE_RATIO = 0.28; // 右侧 28% 作为音量手势区域
const VOLUME_GESTURE_SENSITIVITY = 240; // 垂直 240px 约等于音量 100%

let hideTimer = null;
let draggingProgress = false;
let draggingVolume = false;
let volumeOverlayTimer = null;
let currentBlobUrl = null;
const defaultSrc = video.getAttribute('src');
// 设备能力检测：移动端（粗指针或触控）
const isMobile = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
                 ('ontouchstart' in window) ||
                 (navigator.maxTouchPoints && navigator.maxTouchPoints > 0);
let dragPointerId = null;
let pendingSeekRatio = null;
let seekRafId = null;
let lastSeekTs = 0;

function hideControls(){
  controls.classList.add('hide');
  if(hideTimer){
    clearTimeout(hideTimer);
    hideTimer = null;
  }
}

// 使用 requestAnimationFrame 提升进度条更新的丝滑度
let rafId = null;
let ticking = false;
function tick(){
  if(!ticking) return;
  // 拖动时不强制更新，避免抖动
  if(!draggingProgress){
    updateProgressUI();
  }
  updateTimes();
  rafId = requestAnimationFrame(tick);
}
function startTick(){
  if(!ticking){
    ticking = true;
    rafId = requestAnimationFrame(tick);
  }
}
function stopTick(){
  ticking = false;
  if(rafId){
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

// 根据视频元数据自适应播放器宽高比，使控件随容器适配
function applyPlayerAspectRatio(){
  const w = video.videoWidth || 16;
  const h = video.videoHeight || 9;
  const isPortraitVideo = h > w;
  // 新规则：仅在移动端且为竖屏视频时动态适配容器比例；
  // 桌面端保持默认 16:9，不把竖屏视频横向几乎全屏。
  if(isMobile && isPortraitVideo){
    player.style.aspectRatio = `${w} / ${h}`;
  }else{
    // 恢复为样式表中的默认值
    player.style.aspectRatio = '';
  }
}

function pad(n){return String(Math.floor(n)).padStart(2,'0');}
function formatTime(sec){
  if(!isFinite(sec)) return '00:00';
  const h = Math.floor(sec/3600);
  const m = Math.floor((sec%3600)/60);
  const s = Math.floor(sec%60);
  return h>0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function showControls(){
  controls.classList.remove('hide');
  if(hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(()=>{controls.classList.add('hide');}, 2500);
}

function updatePlayIcon(){
  if(video.paused){
    iconPlay.src = 'svg/Play.svg';
  }else{
    iconPlay.src = 'svg/player pause.svg';
  }
}

function updateFullscreenIcon(){
  // 只有一个“全屏”图标资源，保持一致显示
  iconFullscreen.src = 'svg/Screen Full.svg';
}

// 画中画支持与状态判断
function isPipSupported(){
  return (document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function') ||
         (typeof video.webkitSupportsPresentationMode === 'function' &&
          video.webkitSupportsPresentationMode('picture-in-picture'));
}
function isPipActive(){
  return (document.pictureInPictureElement === video) ||
         (typeof video.webkitPresentationMode === 'string' &&
          video.webkitPresentationMode === 'picture-in-picture');
}
function updatePipButton(){
  if(!btnPip) return;
  if(!isPipSupported()){
    btnPip.disabled = true;
    btnPip.title = '当前浏览器不支持画中画';
  }else{
    btnPip.disabled = false;
    btnPip.title = '';
  }
}

function updateVolumeUI(){
  const vol = video.muted ? 0 : video.volume;
  volumeFill.style.width = `${vol*100}%`;
  volumeThumb.style.left = `${vol*100}%`;
  if(video.muted || vol === 0){
    iconMute.src = 'svg/volume cross.svg';
  }else if(vol < 0.5){
    iconMute.src = 'svg/volume low.svg';
  }else{
    iconMute.src = 'svg/volume high.svg';
  }
}

function updateTimes(){
  timeCurrent.textContent = formatTime(video.currentTime);
  timeTotal.textContent = formatTime(video.duration);
}

function updateProgressUI(){
  const d = video.duration || 0;
  const c = video.currentTime || 0;
  const pct = d ? Math.min(100, Math.max(0, (c/d)*100)) : 0;
  progressFill.style.width = pct + '%';
  progressThumb.style.left = pct + '%';
}

function updateBufferedUI(){
  try{
    const b = video.buffered;
    if(b && b.length){
      const end = b.end(b.length-1);
      const d = video.duration || 0;
      const pct = d ? Math.min(100, Math.max(0, (end/d)*100)) : 0;
      progressBuffer.style.width = pct + '%';
    }
  }catch(_){/* noop */}
}

function seekByRatio(r){
  if(!isFinite(video.duration)) return;
  const clamped = Math.min(1, Math.max(0, r));
  video.currentTime = clamped * video.duration;
}

function setVolumeByRatio(r){
  const clamped = Math.min(1, Math.max(0, r));
  video.volume = clamped;
  video.muted = clamped === 0;
}

// 拖动时间预览：在移动端显示目标时间并跟随指针位置
function updateScrubHint(r){
  if(!isMobile) return;
  const d = video.duration || 0;
  const t = Math.min(d, Math.max(0, r * d));
  scrubHint.textContent = formatTime(t);
  const rect = progress.getBoundingClientRect();
  const px = Math.min(rect.width - 6, Math.max(6, r * rect.width));
  scrubHint.style.setProperty('--x', String(px));
}
function showScrubHint(){ if(isMobile) scrubHint.classList.add('show'); }
function hideScrubHint(){ scrubHint.classList.remove('show'); }

// 拖动进度条时，通过 rAF 节流设置 currentTime，减少抖动
function startSeekLoop(){
  if(seekRafId) return;
  const loop = ()=>{
    if(!draggingProgress){
      seekRafId = null;
      return;
    }
    const now = performance.now();
    const throttleMs = isMobile ? 60 : 40; // 移动端更保守节流，提升流畅度
    if(pendingSeekRatio != null && now - lastSeekTs > throttleMs){
      seekByRatio(pendingSeekRatio);
      lastSeekTs = now;
    }
    seekRafId = requestAnimationFrame(loop);
  };
  seekRafId = requestAnimationFrame(loop);
}
function stopSeekLoop(){
  if(seekRafId){
    cancelAnimationFrame(seekRafId);
    seekRafId = null;
  }
}

// 音量提示位置与淡出时长调节说明：
// - 位置：在 styles.css 的 `.volume-overlay` 中修改 `right`（增大向左移）、`bottom`（增大向上移）
// - 淡出时长：调整下方 setTimeout 的 1200 毫秒即可
function showVolumeOverlay(forceHideControls=false){
  // 仅在全屏时显示音量提示
  if(!document.fullscreenElement) return;
  const vol = video.muted ? 0 : video.volume;
  volumeOverlay.textContent = `音量 ${Math.round(vol*100)}%`;
  volumeOverlay.classList.add('show');
  if(forceHideControls){
    hideControls();
  }
  if(volumeOverlayTimer) clearTimeout(volumeOverlayTimer);
  volumeOverlayTimer = setTimeout(()=>{
    volumeOverlay.classList.remove('show');
  }, 1200);
}

btnPlay.addEventListener('click', ()=>{
  if(video.paused) video.play(); else video.pause();
  showControls();
});

btnMute.addEventListener('click', ()=>{
  video.muted = !video.muted;
  updateVolumeUI();
  showControls();
});

btnFullscreen.addEventListener('click', async ()=>{
  if(document.fullscreenElement){
    await document.exitFullscreen();
  }else{
    await player.requestFullscreen();
  }
  updateFullscreenIcon();
  showControls();
});

// 切换画中画（跨浏览器）
btnPip.addEventListener('click', async ()=>{
  if(!isPipSupported()) return;
  try{
    // 某些浏览器不支持全屏状态下进入 PiP，先退出全屏
    if(document.fullscreenElement){
      try{ await document.exitFullscreen(); }catch(_){/* noop */}
    }
    if(isPipActive()){
      if(document.pictureInPictureElement){
        await document.exitPictureInPicture();
      }else if(typeof video.webkitSetPresentationMode === 'function'){
        video.webkitSetPresentationMode('inline');
      }
    }else{
      if(typeof video.requestPictureInPicture === 'function'){
        await video.requestPictureInPicture();
      }else if(typeof video.webkitSetPresentationMode === 'function'){
        video.webkitSetPresentationMode('picture-in-picture');
      }
    }
  }catch(err){
    console.warn('PiP 操作失败：', err);
  }
  showControls();
});

// 双击切换全屏
player.addEventListener('dblclick', async ()=>{
  // 移动端不使用双击切换全屏
  if(isMobile) return;
  if(document.fullscreenElement){
    await document.exitFullscreen();
  }else{
    await player.requestFullscreen();
  }
  updateFullscreenIcon();
  showControls();
});

progress.addEventListener('pointerdown', (e)=>{
  draggingProgress = true;
  progress.classList.add('dragging');
  dragPointerId = e.pointerId;
  try{ progress.setPointerCapture(dragPointerId); }catch(_){/* noop */}
  const rect = progress.getBoundingClientRect();
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  pendingSeekRatio = ratio;
  // 初次立即设置一次，提升响应速度
  seekByRatio(ratio);
  // UI 直接跟随光标位置，避免依赖视频时间
  const pct = ratio * 100;
  progressFill.style.width = pct + '%';
  progressThumb.style.left = pct + '%';
  updateScrubHint(ratio);
  showScrubHint();
  startSeekLoop();
  showControls();
});
window.addEventListener('pointermove', (e)=>{
  if(draggingProgress){
    const rect = progress.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    pendingSeekRatio = ratio;
    const pct = ratio * 100;
    progressFill.style.width = pct + '%';
    progressThumb.style.left = pct + '%';
    updateScrubHint(ratio);
  }
  if(draggingVolume){
    const rect = volumeSlider.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    setVolumeByRatio(ratio);
    updateVolumeUI();
  }
});
window.addEventListener('pointerup', ()=>{
  if(draggingProgress){
    draggingProgress = false;
    progress.classList.remove('dragging');
    stopSeekLoop();
    if(pendingSeekRatio != null){
      seekByRatio(pendingSeekRatio);
    }
    try{ if(dragPointerId != null) progress.releasePointerCapture(dragPointerId); }catch(_){/* noop */}
    dragPointerId = null;
    pendingSeekRatio = null;
    hideScrubHint();
  }
  draggingVolume = false;
});

volumeSlider.addEventListener('pointerdown', (e)=>{
  draggingVolume = true;
  const rect = volumeSlider.getBoundingClientRect();
  const ratio = (e.clientX - rect.left) / rect.width;
  setVolumeByRatio(ratio);
  updateVolumeUI();
  showControls();
});

// 选择本地视频并播放
fileInput.addEventListener('change', ()=>{
  const file = fileInput.files && fileInput.files[0];
  if(!file) return;
  if(currentBlobUrl){
    URL.revokeObjectURL(currentBlobUrl);
    currentBlobUrl = null;
  }
  const url = URL.createObjectURL(file);
  currentBlobUrl = url;
  video.src = url;
  video.load();
  video.play().catch(()=>{});
  fileName.textContent = file.name || '已选择本地视频';
  btnClear.hidden = false;
});

// 打开文件选择对话框
btnChoose.addEventListener('click', ()=>{
  fileInput.click();
});

// 清除本地示例视频并恢复默认源
btnClear.addEventListener('click', ()=>{
  try{
    if(currentBlobUrl){
      URL.revokeObjectURL(currentBlobUrl);
      currentBlobUrl = null;
    }
  }catch(_){/* noop */}
  video.src = defaultSrc;
  video.load();
  video.play().catch(()=>{});
  fileInput.value = '';
  fileName.textContent = '未选择';
  btnClear.hidden = true;
});

// 点击行为：区分移动端与桌面端
if(isMobile){
  let lastTapTime = 0;
  player.addEventListener('click', (e)=>{
    const now = Date.now();
    if(now - lastTapTime <= 300){
      // 移动端双击：播放/暂停
      video.paused ? video.play() : video.pause();
      lastTapTime = 0;
    }else{
      // 移动端单击：仅显示播放控件
      lastTapTime = now;
      showControls();
    }
  });
}else{
  // 桌面端单击：播放/暂停
  video.addEventListener('click', ()=>{
    if(video.paused) video.play(); else video.pause();
  });
}

// 在手势或拖动期间不显示控制栏，避免干扰
player.addEventListener('pointermove', (e)=>{
  if(volumeGestureActive || draggingProgress || draggingVolume) return;
  showControls();
});

// 判断是否在右侧音量手势区域（仅在全屏和移动端生效）
function inRightVolumeZone(e){
  if(!isMobile) return false;
  if(document.fullscreenElement !== player) return false;
  const rect = player.getBoundingClientRect();
  const zoneLeft = rect.right - rect.width * VOLUME_GESTURE_ZONE_RATIO;
  return e.clientX >= zoneLeft;
}

// 开始音量手势：避免与控件拖动冲突，仅在点击视频或空白区域时触发
player.addEventListener('pointerdown', (e)=>{
  if(draggingProgress || draggingVolume) return;
  if(!isMobile || document.fullscreenElement !== player) return;
  if(controls.contains(e.target) || e.target.closest('.progress') || e.target.closest('.volume-slider')) return;
  if(!inRightVolumeZone(e)) return;

  volumeGestureActive = true;
  volumeGesturePointerId = e.pointerId;
  try{ player.setPointerCapture(volumeGesturePointerId); }catch(_){/* noop */}
  volumeGestureStartY = e.clientY;
  volumeGestureStartVol = video.muted ? 0 : video.volume;
  showVolumeOverlay(true);
});

// 手势过程中根据垂直位移调节音量，上滑增大、下滑减小
player.addEventListener('pointermove', (e)=>{
  if(!volumeGestureActive) return;
  e.preventDefault();
  const dy = e.clientY - volumeGestureStartY;
  const delta = -dy / VOLUME_GESTURE_SENSITIVITY;
  const next = Math.min(1, Math.max(0, volumeGestureStartVol + delta));
  setVolumeByRatio(next);
  // 反复调用保持提示可见并更新数值
  showVolumeOverlay(true);
});

// 结束音量手势
player.addEventListener('pointerup', ()=>{
  if(!volumeGestureActive) return;
  volumeGestureActive = false;
  try{ if(volumeGesturePointerId != null) player.releasePointerCapture(volumeGesturePointerId); }catch(_){/* noop */}
  volumeGesturePointerId = null;
  // 最后再显示一次提示，随后自动淡出
  showVolumeOverlay(true);
});

// 处理指针取消（如系统手势或浏览器打断）
player.addEventListener('pointercancel', ()=>{
  if(!volumeGestureActive) return;
  volumeGestureActive = false;
  try{ if(volumeGesturePointerId != null) player.releasePointerCapture(volumeGesturePointerId); }catch(_){/* noop */}
  volumeGesturePointerId = null;
  showVolumeOverlay(true);
});

document.addEventListener('keydown', (e)=>{
  if(e.key === ' '){ e.preventDefault(); video.paused ? video.play() : video.pause(); showControls(); }
  else if(e.key === 'ArrowRight'){ video.currentTime = Math.min(video.duration, video.currentTime + 5); showControls(); }
  else if(e.key === 'ArrowLeft'){ video.currentTime = Math.max(0, video.currentTime - 5); showControls(); }
  else if(e.key === 'ArrowUp'){
    setVolumeByRatio(Math.min(1, (video.muted?0:video.volume) + 0.05));
    updateVolumeUI();
    // 全屏下仅显示右下角音量提示，不显示进度条/控制栏
    if(document.fullscreenElement){
      showVolumeOverlay(true);
    }else{
      showControls();
    }
  }
  else if(e.key === 'ArrowDown'){
    setVolumeByRatio(Math.max(0, (video.muted?0:video.volume) - 0.05));
    updateVolumeUI();
    // 全屏下仅显示右下角音量提示，不显示进度条/控制栏
    if(document.fullscreenElement){
      showVolumeOverlay(true);
    }else{
      showControls();
    }
  }
});

video.addEventListener('loadedmetadata', ()=>{ updateTimes(); updateProgressUI(); updateBufferedUI(); applyPlayerAspectRatio(); });
video.addEventListener('timeupdate', ()=>{ updateTimes(); updateProgressUI(); });
video.addEventListener('progress', updateBufferedUI);
video.addEventListener('play', ()=>{ updatePlayIcon(); startTick(); });
video.addEventListener('pause', ()=>{ updatePlayIcon(); stopTick(); });
video.addEventListener('ended', ()=>{ stopTick(); updatePlayIcon(); });
async function handleFullscreenChange(){
  updateFullscreenIcon();
  const isFs = !!document.fullscreenElement;
  if(isFs && document.fullscreenElement === player){
    // 仅在移动端且视频为横版时尝试横向显示
    const isLandscapeVideo = (video.videoWidth || 16) >= (video.videoHeight || 9);
    if(isMobile && isLandscapeVideo){
      try{
        if(screen.orientation && screen.orientation.lock){
          await screen.orientation.lock('landscape');
          player.classList.remove('fs-landscape-rotate');
        }else{
          player.classList.add('fs-landscape-rotate');
        }
      }catch(_){
        // 锁定失败，使用旋转回退
        player.classList.add('fs-landscape-rotate');
      }
    }else{
      player.classList.remove('fs-landscape-rotate');
    }
  }else{
    // 退出全屏，移除旋转并尝试解锁
    player.classList.remove('fs-landscape-rotate');
    try{
      if(screen.orientation && screen.orientation.unlock){
        screen.orientation.unlock();
      }
    }catch(_){/* noop */}
  }
}
document.addEventListener('fullscreenchange', handleFullscreenChange);
// iOS Safari 等浏览器使用 webkit 前缀事件
document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
video.addEventListener('volumechange', updateVolumeUI);
// 画中画事件：进入/退出后保持控件提示更新
video.addEventListener('enterpictureinpicture', ()=>{ showControls(); });
video.addEventListener('leavepictureinpicture', ()=>{ showControls(); });

updatePlayIcon();
updateFullscreenIcon();
updatePipButton();
updateVolumeUI();
showControls();