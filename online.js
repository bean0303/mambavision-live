
// Online controller. Each browser owns its position and clock; only notes are shared by default.
const deck = createDeck({scenes, i18n});
addPacing(deck);
(() => {
  const tr = (zh, en) => deck.lang === 'en' ? en : zh;
  const full = doc => (doc.fullscreenElement ? doc.exitFullscreen?.() :
    doc.documentElement.requestFullscreen?.())?.catch(() => {});
  const json = async (url, body) => {
    const response = await fetch(url, {
      cache: 'no-store',
      ...(body === undefined ? {} : {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
      })
    });
    if (!response.ok) throw Error('Sync unavailable');
    return body === undefined ? response.json() : true;
  };

  // A remote screen never publishes its own navigation or mounts a notes editor.
  if (deck.MODE === 'screen') {
    const room = new URLSearchParams(location.search).get('room');
    if (!room) return;
    const cover = document.createElement('div');
    cover.className = 'sdead';
    document.body.append(cover);
    const status = (message) => {
      cover.textContent = message;
      cover.hidden = !message;
    };
    status(tr('正在连接演讲者…', 'Connecting to presenter…'));
    if (!/^[0-9a-f]{16,32}$/.test(room)) {
      status(tr('放映链接无效。', 'Invalid screen link.'));
      return;
    }
    let latest = -1, misses = 0, waiting = 0;
    let hideMouse;
    const showCursor = () => {
      clearTimeout(hideMouse);
      document.body.classList.remove('idle');
      hideMouse = setTimeout(() => document.body.classList.add('idle'), 1300);
    };
    showCursor();
    window.addEventListener('pointermove', showCursor);
    window.addEventListener('keydown', e => {
      if (!e.ctrlKey && !e.altKey && !e.metaKey &&
        /^(Arrow(Up|Down|Right|Left)|Page(Up|Down)|Home|End|Enter|Backspace| |p|r|\[|\])$/i.test(e.key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    async function follow() {
      try {
        const {state, ageMs} = await json('/api/screen?room=' + room);
        misses = 0;
        if (!state) {
          // The link may have been opened while its first state was still being saved.
          if (latest < 0 && waiting++ < 4) { setTimeout(follow, 750); return; }
          status(tr('放映已结束或链接已失效。', 'The presentation has ended or the link expired.'));
          return;
        }
        if (state.seq !== latest) {
          latest = state.seq;
          deck.setLang(state.lang, false);
          deck.restoreMotion(state.k, state, Math.max(0, Number(ageMs) || 0));
        }
        if (!cover.hidden) {
          requestAnimationFrame(() => requestAnimationFrame(() => status('')));
        }
      } catch {
        if (latest < 0 && ++misses >= 3) status(tr('连接中断，正在重试…', 'Reconnecting…'));
      }
      setTimeout(follow, document.hidden ? 2500 : 650);
    }
    follow();
    return;
  }

  const bar = document.querySelector('.topbar');
  const menu = $('ppanel');
  const stageButton = $('bPresent');
  const brand = bar.querySelector('.brand');
  const sync = document.createElement('span');
  sync.id = 'noteSync';
  sync.setAttribute('role', 'status');
  brand.replaceWith(sync);
  stageButton.hidden = false;
  const button = (id, parent, action) => {
    const b = document.createElement('button');
    b.id = id; b.type = 'button'; b.className = 'tbtn'; b.onclick = action;
    parent.append(b);
    return b;
  };
  const castButton = button('bProject', bar, popupScreen);
  const linksButton = button('bRemote', bar, () => menu.hidden ? showMenu() : hideMenu());
  linksButton.setAttribute('aria-controls', 'ppanel');
  linksButton.setAttribute('aria-expanded','false');
  const exitButton = button('bSignOut', bar, () => window.signOut());
  bar.append(stageButton);
  let synced;
  const syncLabels = () => {
    sync.textContent = synced === false ? tr('同步中断，正在重试', 'Reconnecting') :
      synced === true ? tr('讲稿已同步', 'Notes synced') : tr('协作讲稿', 'Shared notes');
    sync.classList.toggle('retry', synced === false);
    sync.title = tr('讲稿保存后会同步到其他演讲者的设备。','Saved edits are shared with the other presenters.');
  };
  window.notesSynced = ok => { if (synced !== ok) { synced = ok; syncLabels(); } };
  const editor = initNoteEditor(deck, '', () => hideMenu());
  let resume = null;
  try {
    if (performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      const snap = JSON.parse(sessionStorage.getItem('mv19-playback'));
      if (snap && scenes[snap.k] && Date.now() - snap.at < 90000) resume = snap;
    }
    sessionStorage.removeItem('mv19-playback');
  } catch {}
  window.addEventListener('pagehide',() => {
    const { k, f } = deck.active();
    const { p, playing } = deck.animation();
    try {
      sessionStorage.setItem('mv19-playback',JSON.stringify({k,f,p,play:playing,at:Date.now()}));
    } catch {}
  });
  async function pollNotes() {
    try {
      if (!document.hidden && !editor.open && !overlay.open) {
        const ready = await editor.refresh();
        if (ready && resume) {
          const { k, f, p, play, at } = resume;
          resume = null;
          deck.scrollToPos(k, f);
          deck.restoreMotion(k, {p, play}, Date.now()-at);
        }
      }
    } finally {
      setTimeout(pollNotes, 1400);
    }
  }

  // Keep slide navigation and animation in the original engine, including while a popup has focus.
  function mirror(target, canvas, active) {
    const ctx = canvas.getContext('2d');
    const draw = deck.makeDraw(ctx);
    let previous;
    function paint() {
      if (!active()) return;
      const {k, p, step, playing} = deck.animation();
      const key = [k, p, deck.lang, Math.floor(performance.now() / 500)].join('/');
      if (previous !== key) {
        ctx.clearRect(0,0,canvas.width,canvas.height);
        scenes[k].draw(draw,p,{step,clock:performance.now()/1000,dt:1/60});
        canvas.dataset.page = String(k + 1);
        canvas.dataset.phase = String(step + 1);
        canvas.dataset.progress = p.toFixed(5);
        canvas.dataset.playing = String(playing);
        if (target !== window) target.document.documentElement.lang = deck.lang === 'en' ? 'en' : 'zh-CN';
        else {
          prev.disabled = k === 0;
          next.disabled = k === scenes.length-1;
        }
        previous = key;
      }
      target.requestAnimationFrame(paint);
    }
    paint();
  }
  let popup = null;
  function popupScreen() {
    hideMenu();
    if (popup && !popup.closed) { popup.focus(); return; }
    const win = window.open('','_blank','popup,width=1280,height=720');
    if (!win) {
      alert(tr('请允许此网站打开投影窗口，再点一次。','Please allow popups for this site and try again.'));
      return;
    }
    popup = win;
    const doc = win.document;
    doc.title = 'MambaVision';
    doc.body.style.cssText='margin:0;height:100dvh;background:black;display:grid;place-items:center;overflow:hidden;cursor:none';
    const canvas = doc.createElement('canvas');
    canvas.width = 1920; canvas.height = 1080;
    canvas.style.cssText='width:min(100vw,177.7777778dvh);height:auto;display:block';
    doc.body.append(canvas);
    win.addEventListener('dblclick', () => full(doc));
    win.addEventListener('keydown', e => deck.handleKey(e, () => full(doc)));
    mirror(win, canvas, () => !win.closed && win.document === doc);
  }
  window.addEventListener('pagehide', () => { if (popup && !popup.closed) popup.close(); });

  // Use a modal stage. The script column keeps its scroll metrics behind it.
  const overlay = document.createElement('dialog');
  overlay.id = 'liveShow';
  const canvas = document.createElement('canvas');
  canvas.width = 1920; canvas.height = 1080;
  const controls = document.createElement('div');
  controls.id = 'liveTools';
  overlay.append(canvas, controls);
  document.body.append(overlay);
  const back = button('bSpeaker', controls, () => closeStage());
  const prev = button('stagePrev', controls, () => deck.go(-1));
  const next = button('stageNext', controls, () => deck.go(1));
  const replay = button('stageReplay', controls, () => deck.animate('replay'));
  const expand = button('stageFull', controls, () => full(document));
  let hideTimer, hitTimer, generation = 0, lastX = 0;
  let alreadyFull = false;
  function revealTools() {
    clearTimeout(hideTimer);
    overlay.classList.add('tools');
    hideTimer = setTimeout(() => {
      overlay.classList.remove('tools');
      if (controls.contains(document.activeElement)) overlay.focus({preventScroll:true});
    }, 2200);
  }
  function openStage() {
    if (editor.open || overlay.open) return;
    hideMenu();
    if (document.body.classList.contains('expand')) $('eClose').click();
    alreadyFull = Boolean(document.fullscreenElement);
    overlay.classList.remove('tools');
    overlay.showModal();
    overlay.focus({preventScroll:true});
    const token = ++generation;
    mirror(window, canvas, () => overlay.open && token === generation);
  }
  function closeStage() {
    clearTimeout(hideTimer); clearTimeout(hitTimer);
    if (!overlay.open) return;
    if (document.fullscreenElement && !alreadyFull) document.exitFullscreen?.().catch(()=>{});
    overlay.close();
    stageButton.blur();
    editor.refresh();
  }
  stageButton.onclick = openStage;
  overlay.oncancel = e => { e.preventDefault(); closeStage(); };
  overlay.addEventListener('wheel', e => e.preventDefault(), {passive:false});
  overlay.addEventListener('pointermove', revealTools);
  overlay.addEventListener('pointerdown', e => { lastX = e.clientX; revealTools(); });
  overlay.addEventListener('click', e => {
    if (controls.contains(e.target)) return;
    clearTimeout(hitTimer);
    const side = e.clientX / innerWidth;
    if (Math.abs(e.clientX-lastX)>25) return;
    if (side < .34 || side > .66) hitTimer = setTimeout(() => deck.go(side < .34 ? -1 : 1), 240);
  });
  overlay.addEventListener('pointerup', e => {
    if (controls.contains(e.target)) return;
    const dx = e.clientX-lastX;
    if (Math.abs(dx)>50) deck.go(dx < 0 ? 1 : -1);
  });
  overlay.addEventListener('dblclick', e => {
    if (controls.contains(e.target)) return;
    clearTimeout(hitTimer);
    full(document);
  });
  window.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('textarea,input,select,[contenteditable],.note-editor')) return;
    const key = e.key.toLowerCase();
    if (key === 'escape' && !menu.hidden) { hideMenu(); return; }
    if (key === 's' && !editor.open) { e.preventDefault(); overlay.open ? closeStage() : openStage(); }
    else if (overlay.open && key === 'f') { e.preventDefault(); full(document); }
    else if (overlay.open && key === 'tab') revealTools();
  });


  // Explicit remote pairing. Unpaired collaborators only share script changes.
  menu.innerHTML = '<div class="pair-title"><h3 id="pairTitle"></h3><button type="button" id="closeLinks"></button></div>' +
    '<p id="pairInstructions"></p><div class="btns"><button class="pri" type="button" id="pairStart"></button></div>' +
    '<div id="pairOptions" hidden><div class="row"><input id="screenLink" type="text" readonly><button id="copyScreen" type="button"></button></div>' +
    '<p id="pairNote"></p><button id="pairStop" type="button"></button></div>' +
    '<div id="pairStatus" role="status"></div><div id="pairExtra" class="btns"></div>';
  menu.setAttribute('aria-labelledby', 'pairTitle');
  const extraCast = button('compactCast', $('pairExtra'), popupScreen);
  const extraExit = button('compactExit', $('pairExtra'), () => window.signOut());
  function showMenu() {
    menu.hidden = false;
    linksButton.setAttribute('aria-expanded', 'true');
  }
  function hideMenu() {
    menu.hidden = true;
    linksButton.setAttribute('aria-expanded', 'false');
  }
  $('closeLinks').onclick = hideMenu;
  window.addEventListener('pointerdown', e => {
    if (!menu.hidden && !menu.contains(e.target) && !linksButton.contains(e.target)) hideMenu();
  });
  let room='', last='', seq=0, busy=false, stopPending=false, retryAt=0, fault=false;
  function updateCast() {
    const live = !!room;
    linksButton.textContent = live ? tr('放映中', 'Casting') : tr('远程放映','Remote');
    linksButton.classList.toggle('casting', live && !fault);
    linksButton.classList.toggle('retry',fault);
    $('pairStart').hidden = live;
    $('pairOptions').hidden = !live;
    $('pairStop').disabled = stopPending;
    $('pairStatus').textContent = fault ? tr('连接中断，正在重试…','Connection lost. Retrying…') :
      stopPending ? tr('正在结束放映…','Stopping…') : '';
    $('screenLink').value = live ? location.origin+'/?screen=1&room='+room : '';
  }
  function rememberRoom(id) {
    try {
      if (id) sessionStorage.setItem('mv19-remote',id);
      else sessionStorage.removeItem('mv19-remote');
    } catch {}
  }
  async function broadcast() {
    if (!room || busy || resume || Date.now() < retryAt) return;
    const {k,p,playing} = deck.animation();
    const key = [k,deck.motionVersion,deck.lang].join('/');
    if (last === key && !stopPending) return;
    busy = true;
    const stopping = stopPending;
    seq = Math.max(Date.now(),seq+1);
    const state = stopping ? null : {k,p,play:playing,lang:deck.lang,seq};
    try {
      await json('/api/screen',{room,state});
      fault=false;
      if (stopping) {
        room=''; last=''; stopPending=false;
        rememberRoom('');
      } else {
        last=key;
        rememberRoom(room);
      }
    } catch {
      retryAt = Date.now()+1700;
      fault=true;
    } finally {
      busy=false;
      updateCast();
    }
  }
  try {
    const stored=sessionStorage.getItem('mv19-remote');
    if (performance.getEntriesByType('navigation')[0]?.type==='reload' && /^[a-f0-9]{16,32}$/.test(stored)) room=stored;
  } catch {}
  $('pairStart').onclick = () => {
    room = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2,'0')).join('');
    updateCast();
    broadcast();
  };
  $('pairStop').onclick = () => { stopPending=true; updateCast(); broadcast(); };
  $('copyScreen').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('screenLink').value);
      $('copyScreen').textContent = tr('已复制','Copied');
    } catch {
      $('screenLink').select();
      $('copyScreen').textContent = tr('长按复制','Copy text');
    }
    setTimeout(() => $('copyScreen').textContent = tr('复制链接','Copy link'),2000);
  };
  function relabel() {
    syncLabels();
    stageButton.textContent = tr('演示模式','Present');
    stageButton.title = tr('仅显示幻灯片。按 S 切换模式。','Slides only. Press S to switch modes.');
    $('h1').textContent = tr('演讲模式','Presenter mode');
    castButton.textContent = extraCast.textContent = tr('投影窗口','Projector');
    exitButton.textContent = extraExit.textContent = tr('退出登录','Sign out');
    $('howto').textContent = tr(
      '点「编辑本段」修改讲稿，保存后会同步给其他讲者。翻页和计时由各自的设备控制。按 S 切换演讲和演示模式。方向键翻页，P 暂停或继续动画，R 重播，[ 和 ] 切换阶段。演示时按 F 全屏，按 Esc 返回。扩展屏请用「投影窗口」，另一台设备请用「远程放映」。',
      'Edit and save notes to share changes. Each device controls its own position and timer. S toggles presenter mode, arrows change slides, P pauses or resumes, R replays, and [ or ] steps through cues. In presentation mode, press F for full screen or Esc to return. Use Projector for a second display or Remote for another device.');
    back.textContent = tr('演讲模式','Presenter');
    prev.textContent = tr('上一页','Prev');
    next.textContent = tr('下一页','Next');
    replay.textContent = tr('重播','Replay');
    expand.textContent = tr('全屏','Full');
    overlay.setAttribute('aria-label',stageButton.textContent);
    $('pairTitle').textContent = tr('远程放映','Remote presentation');
    $('closeLinks').textContent = tr('关闭','Close');
    $('pairInstructions').textContent = tr(
      '用这台设备控制翻页、语言和动画。另一台设备打开下方链接，输入访问密码后只显示放映画面。',
      'Control slides, language and animations here. Open the link on the second device and enter the access password to follow the slides.');
    $('pairNote').textContent = tr('放映时请保持此页开启。其他讲者可使用原网址改稿。','Keep this page open. Other presenters can edit notes at the main address.');
    $('pairStart').textContent = tr('创建放映链接','Create screen link');
    $('pairStop').textContent = tr('结束远程放映','Stop remote presentation');
    $('copyScreen').textContent = tr('复制链接','Copy link');
    $('screenLink').setAttribute('aria-label',tr('放映链接','Screen link'));
    updateCast();
  }
  deck.onLang(relabel);
  relabel();
  // Explicit navigation while the first cloud read is pending wins over the snapshot.
  for (const evt of ['keydown','pointerdown','wheel']) window.addEventListener(evt, () => { resume = null; }, {once:true, passive:true});
  setInterval(broadcast,130);
  pollNotes();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !editor.open && !overlay.open) editor.refresh();
  });
})();

