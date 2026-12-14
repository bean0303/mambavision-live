// Only the authenticated presenter view mounts the editor. The stage uses its own scene data.
export function initNoteEditor(deck, auth, releaseControl) {
  const endpoint = '/api/notes?' + auth;
  const steps = [...document.querySelectorAll('#steps > .step')];
  const dialog = document.createElement('dialog');
  dialog.className = 'note-editor';
  dialog.setAttribute('aria-labelledby', 'note-heading');
  dialog.innerHTML = `<form><h2 id="note-heading"></h2><textarea aria-labelledby="note-heading" rows="8" required></textarea>
    <div class="note-feedback" role="status"></div><details hidden><summary></summary><pre></pre></details>
    <footer><button type="button" data-load hidden></button><button type="button" data-cancel></button><button type="submit"></button></footer></form>`;
  document.body.append(dialog);
  const area = dialog.querySelector('textarea'), feedback = dialog.querySelector('[role=status]');
  const cancel = dialog.querySelector('[data-cancel]'), save = dialog.querySelector('[type=submit]');
  const load = dialog.querySelector('[data-load]'), comparison = dialog.querySelector('details');
  const chinese = () => (document.getElementById('story').lang || deck.lang).startsWith('zh');
  const tr = (zh, en) => chinese() ? zh : en;
  let notes = {}, request = 0, active = null, saving = false, ready = false, anchor = null;

  const entries = steps.map((element, k) => {
    const paragraphs = [...element.querySelectorAll(':scope > p')];
    const body = document.createElement('div');
    body.className = 'note-body';
    const button = document.createElement('button');
    button.className = 'edit-note tbtn'; button.type = 'button';
    paragraphs[0].before(button, body);
    body.append(...paragraphs);
    button.onclick = () => edit(k);
    return {body, button};
  });

  function source(k) {
    const st = deck.STEPS[k];
    const lang = st.txt && typeof st.txt === 'object' ? deck.lang : 'shared';
    const base = st.paragraphs ? st.paragraphs.join('\n\n') : deck.T(st.txt);
    return {key: `${deck.scenes[st.scene].noteId ?? st.scene}:${st.j}:${lang}`, base};
  }
  function effective({key, base}) { return notes[key]?.base === base ? notes[key].text : base; }
  function render() {
    const pos = deck.posFromScroll();
    const beforeFirst = pos.k === 0 && pos.f === 0;
    let changed = false;
    entries.forEach(({body, button}, k) => {
      button.textContent = tr('编辑本段', 'Edit notes');
      const text = effective(source(k));
      if (body.firstElementChild.textContent === text) return;
      body.firstElementChild.textContent=text;
      changed = true;
    });
    if (changed && !beforeFirst && !dialog.open) deck.scrollToPos(pos.k, pos.f);
  }
  async function refresh() {
    const id = ++request;
    try {
      const response = await fetch(endpoint, {cache: 'no-store'});
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (id === request) { notes = data; ready = true; render(); }
    } catch { /* A failed refresh leaves the last good copy available. */ }
    return ready;
  }
  function clearConflict() {
    comparison.hidden = load.hidden = true; comparison.open = false;
    save.textContent = tr('保存', 'Save');
  }
  async function edit(k) {
    if (dialog.open) return;
    releaseControl();
    anchor = deck.posFromScroll();
    const st = deck.STEPS[k], current = source(k);
    active = {...current, revision: notes[current.key]?.revision || ''};
    dialog.querySelector('h2').textContent = tr(`编辑讲稿 · 第 ${st.scene + 1} 页`, `Edit notes · Page ${st.scene + 1}`);
    feedback.textContent = ''; clearConflict();
    cancel.textContent = tr('取消', 'Cancel');
    area.value = effective(current); area.disabled = save.disabled = !ready;
    dialog.showModal();
    if (ready) { area.focus(); return; }
    if (await refresh()) {
      if (!active || active.key !== current.key) return;
      area.value = effective(current); active.revision = notes[current.key]?.revision || '';
      area.disabled = save.disabled = false; area.focus();
    } else {
      feedback.textContent = tr('读取失败。请检查连接，重新打开本段编辑。', 'Could not load notes. Check the connection and reopen the editor.');
    }
  }
  // Restore the reading position synchronously. A delayed close event must
  // never undo a keyboard or remote jump made just after saving.
  function closeEditor() {
    const pos = anchor;
    anchor = active = null;
    dialog.close();
    if (pos) deck.scrollToPos(pos.k, pos.f);
  }
  dialog.oncancel = e => { e.preventDefault(); if (!saving) closeEditor(); };
  cancel.onclick = closeEditor;
  load.onclick = () => {
    area.value = comparison.querySelector('pre').textContent;
    feedback.textContent = ''; clearConflict(); area.focus();
  };
  dialog.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (!active || saving) return;
    const text = area.value.replace(/\s*[\r\n]+\s*/g,chinese()?'':' ').trim();
    if (!text.trim()) { feedback.textContent = tr('请输入讲稿正文。', 'Please enter speaker notes.'); return; }
    saving = cancel.disabled = save.disabled = area.readOnly = load.disabled = true;
    feedback.textContent = tr('正在保存…', 'Saving…');
    try {
      const response = await fetch(endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...active, text})});
      if (!response.ok && response.status !== 409) throw new Error();
      const data = await response.json();
      ++request; notes = data; render();
      if (response.status === 409) {
        active.revision = notes[active.key]?.revision || '';
        comparison.hidden = load.hidden = false;
        comparison.querySelector('summary').textContent = tr('查看已保存版本', 'View saved version');
        comparison.querySelector('pre').textContent = effective(active);
        load.textContent = tr('载入已存稿', 'Load saved version');
        save.textContent = tr('保存我的版本', 'Save my version');
        feedback.textContent = tr('另一位讲者已修改本段。你的草稿仍在上方。', 'Another presenter edited this step. Your draft is still above.');
      } else {
        closeEditor();
      }
    } catch {
      feedback.textContent = tr('保存失败，草稿已保留。请检查连接后重试。', 'Save failed. Your draft is still here. Check the connection and retry.');
    } finally {
      saving = cancel.disabled = save.disabled = area.readOnly = load.disabled = false;
    }
  };
  deck.onLang(render);
  render();
  return {refresh, get open() { return dialog.open; }, follow(k, f) { if (dialog.open) anchor = {k, f}; }};
}
