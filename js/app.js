import { escapeHtml, isCorrectAnswer, renderReadingWorkspace } from './reader.js';
import { renderListeningWorkspace } from './listener.js';
import { renderWritingWorkspace } from './writer.js';
import { renderExamView } from './exam.js';

const LS_KEY = 'toefl_prep_progress_v1';

let bank = null;
let progress = null;
let hasLocalApi = false;
let currentView = 'practice'; // 'practice' | 'exam' | 'mistakes' | 'stats'
let activeTaskId = null;
let filterPriority = 'ALL';
let filterStatus = 'all';
let submittedTasks = new Set();
let activeController = null;
let saveDebounce = null;

function defaultProgress() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    answers: {},
    mistakes: {},
    stars: {},
    writings: {},
    examHistory: [],
    prefs: { gradingMode: 'instant', singlePlayLock: true },
  };
}

function readLocalStorageProgress() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return defaultProgress();
    return { ...defaultProgress(), ...JSON.parse(raw) };
  } catch {
    return defaultProgress();
  }
}

function writeLocalStorageProgress(data) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ ...data, updatedAt: new Date().toISOString() }));
  } catch {}
}

function isLikelyLocalHost() {
  const h = location.hostname;
  return h === 'localhost' || h === '127.0.0.1' || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

const elSidebar = document.getElementById('sidebar');
const elBackdrop = document.getElementById('sidebarBackdrop');
const elWorkspace = document.getElementById('workspace');
const elTaskList = document.getElementById('taskList');
const elFilterPrio = document.getElementById('filterPriority');
const elSaveInd = document.getElementById('saveIndicator');
const elMistakeCount = document.getElementById('navMistakeCount');
const elChkSinglePlay = document.getElementById('chkSinglePlay');
const elPracticeControls = document.getElementById('practiceControls');
const elSinglePlayWrap = document.getElementById('singlePlayWrap');

function taskMap() {
  const m = new Map();
  for (const it of bank.items) m.set(it.id, it);
  return m;
}

function questionLookup() {
  const m = new Map();
  for (const it of bank.items) {
    for (const q of it.questions || []) {
      m.set(q.id, { q, task: it });
    }
  }
  return m;
}

function scheduleSave() {
  progress.updatedAt = new Date().toISOString();
  writeLocalStorageProgress(progress);
  if (!hasLocalApi) {
    elSaveInd.textContent = '已存本机浏览器';
    return;
  }
  elSaveInd.textContent = '保存中...';
  clearTimeout(saveDebounce);
  saveDebounce = setTimeout(async () => {
    try {
      const r = await fetch('./api/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(progress),
      });
      elSaveInd.textContent = r.ok ? '已同步本地文件' : '已存浏览器缓存';
    } catch {
      elSaveInd.textContent = '已存浏览器缓存';
    }
  }, 260);
}

function updateMistakeBadge() {
  const cnt = Object.keys(progress.mistakes || {}).length;
  elMistakeCount.textContent = String(cnt);
}

function getTaskProgress(task) {
  if (task.category === 'writing') {
    const w = progress.writings?.[task.id];
    return { done: w && w.wordCount >= 100 ? 1 : 0, total: 1, wrong: 0, wc: w?.wordCount || 0 };
  }
  const qs = task.questions || [];
  let done = 0, wrong = 0;
  for (const q of qs) {
    const a = progress.answers?.[q.id];
    const has = q.type === 'multi' ? Array.isArray(a?.chosen) && a.chosen.length === 3 : Boolean(a?.chosen);
    if (has) {
      done += 1;
      if (!isCorrectAnswer(q, a.chosen)) wrong += 1;
    }
  }
  return { done, total: qs.length, wrong };
}

function renderSidebar() {
  elTaskList.innerHTML = '';
  const groups = new Map();
  for (const p of bank.priorities) groups.set(p.id, []);

  for (const it of bank.items) {
    if (filterPriority !== 'ALL' && it.priority !== filterPriority) continue;
    const st = getTaskProgress(it);
    if (filterStatus === 'todo' && st.done >= st.total) continue;
    if (filterStatus === 'wrong' && st.wrong === 0) continue;
    if (filterStatus === 'starred' && !progress.stars?.[it.id]) continue;
    groups.get(it.priority)?.push(it);
  }

  let any = false;
  for (const p of bank.priorities) {
    const list = groups.get(p.id) || [];
    if (!list.length) continue;
    any = true;

    const hdr = document.createElement('div');
    hdr.className = 'prio-group-hdr';
    hdr.innerHTML = `<span>${escapeHtml(p.label)}</span><span>${list.length} 项</span>`;
    elTaskList.appendChild(hdr);

    for (const it of list) {
      const st = getTaskProgress(it);
      const starred = Boolean(progress.stars?.[it.id]);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `task-row${it.id === activeTaskId ? ' active' : ''}`;
      let statusHtml = '';
      if (it.category === 'writing') {
        statusHtml = st.wc > 0
          ? `<span class="${st.wc >= 100 ? 'status-ok' : ''}">${st.wc} 词</span>`
          : '未写';
      } else if (st.done === 0) {
        statusHtml = `0/${st.total}`;
      } else if (st.wrong > 0) {
        statusHtml = `<span class="status-err">${st.done}/${st.total} · 错${st.wrong}</span>`;
      } else if (st.done === st.total) {
        statusHtml = `<span class="status-ok">全对 ${st.total}/${st.total}</span>`;
      } else {
        statusHtml = `${st.done}/${st.total}`;
      }

      btn.innerHTML = `
        <div class="task-row-title">${starred ? '<span class="status-star">★ </span>' : ''}${escapeHtml(it.title)}</div>
        <div class="task-row-meta">
          <span>${escapeHtml(it.source)}</span>
          <span>${statusHtml}</span>
        </div>
      `;
      btn.addEventListener('click', () => {
        activeTaskId = it.id;
        currentView = 'practice';
        closeMobileDrawer();
        syncNavUI();
        renderWorkspace();
        renderSidebar();
      });
      elTaskList.appendChild(btn);
    }
  }

  if (!any) {
    elTaskList.innerHTML = '<div style="padding:20px 10px;color:var(--ink-muted);font-size:var(--text-sm);">当前筛选条件下暂无题目。</div>';
  }
}

function recordAnswer(task, q, chosen) {
  const complete = q.type === 'multi' ? Array.isArray(chosen) && chosen.length === 3 : Boolean(chosen);
  const ok = complete ? isCorrectAnswer(q, chosen) : false;
  progress.answers[q.id] = { chosen, correct: ok, taskId: task.id, ts: Date.now() };

  const shouldCheckMistake = progress.prefs.gradingMode === 'instant' ? complete : submittedTasks.has(task.id);
  if (shouldCheckMistake && complete) {
    if (!ok) {
      const prev = progress.mistakes[q.id] || { taskId: task.id, wrongCount: 0, note: '' };
      progress.mistakes[q.id] = {
        ...prev,
        taskId: task.id,
        wrongCount: prev.wrongCount + 1,
        lastChosen: chosen,
        ts: Date.now(),
      };
    }
  }
  updateMistakeBadge();
  scheduleSave();
}

function renderPracticeView() {
  const tm = taskMap();
  if (!activeTaskId || !tm.has(activeTaskId)) {
    activeTaskId = bank.items[0]?.id;
  }
  const task = tm.get(activeTaskId);
  if (!task) return;

  const idxInAll = bank.items.findIndex((x) => x.id === task.id);
  const starred = Boolean(progress.stars?.[task.id]);

  // Task Header Bar
  const bar = document.createElement('div');
  bar.className = 'task-bar';
  bar.innerHTML = `
    <div class="task-bar-main">
      <h1>${escapeHtml(task.title)}</h1>
      <div class="task-bar-sub">
        <span>${escapeHtml(task.priority)}</span>
        <span>${escapeHtml(task.source)}</span>
        ${task.zhTitle ? `<span>${escapeHtml(task.zhTitle)}</span>` : ''}
        ${task.url ? `<a href="${escapeHtml(task.url)}" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:none;">考满分原页 ↗</a>` : ''}
      </div>
    </div>
    <div class="task-bar-actions">
      <button type="button" class="btn btn-star ${starred ? 'starred' : ''}" id="btnStar">${starred ? '★ 已标星' : '☆ 标星'}</button>
      <button type="button" class="btn" id="btnPrev" ${idxInAll <= 0 ? 'disabled' : ''}>上一项</button>
      <button type="button" class="btn" id="btnNext" ${idxInAll >= bank.items.length - 1 ? 'disabled' : ''}>下一项</button>
    </div>
  `;
  bar.querySelector('#btnStar').addEventListener('click', () => {
    if (progress.stars[task.id]) delete progress.stars[task.id];
    else progress.stars[task.id] = true;
    scheduleSave();
    renderPracticeViewClean();
    renderSidebar();
  });
  bar.querySelector('#btnPrev').addEventListener('click', () => {
    if (idxInAll > 0) {
      activeTaskId = bank.items[idxInAll - 1].id;
      renderWorkspace();
      renderSidebar();
    }
  });
  bar.querySelector('#btnNext').addEventListener('click', () => {
    if (idxInAll < bank.items.length - 1) {
      activeTaskId = bank.items[idxInAll + 1].id;
      renderWorkspace();
      renderSidebar();
    }
  });
  elWorkspace.appendChild(bar);

  if (task.note) {
    const nb = document.createElement('div');
    nb.className = 'note-banner';
    nb.textContent = task.note;
    elWorkspace.appendChild(nb);
  }

  const commonCtx = {
    answersMap: progress.answers,
    submitted: submittedTasks.has(task.id),
    gradingMode: progress.prefs.gradingMode,
    singlePlayLock: progress.prefs.singlePlayLock,
    onSelectAnswer: (q, chosen) => {
      recordAnswer(task, q, chosen);
      if (activeController?.refresh) activeController.refresh();
      renderSidebar();
    },
    onSubmitTask: () => {
      submittedTasks.add(task.id);
      for (const q of task.questions || []) {
        const a = progress.answers[q.id];
        if (a && !isCorrectAnswer(q, a.chosen)) {
          const prev = progress.mistakes[q.id] || { taskId: task.id, wrongCount: 0, note: '' };
          progress.mistakes[q.id] = {
            ...prev,
            taskId: task.id,
            wrongCount: prev.wrongCount + 1,
            lastChosen: a.chosen,
            ts: Date.now(),
          };
        }
      }
      updateMistakeBadge();
      scheduleSave();
      renderWorkspace();
      renderSidebar();
    },
    onResetTask: () => {
      submittedTasks.delete(task.id);
      for (const q of task.questions || []) delete progress.answers[q.id];
      scheduleSave();
      renderWorkspace();
      renderSidebar();
    },
  };

  if (task.category === 'writing') {
    activeController = renderWritingWorkspace(elWorkspace, task, {
      savedDraft: progress.writings?.[task.id],
      onSaveDraft: (id, text, wordCount) => {
        progress.writings[id] = { text, wordCount, updatedAt: new Date().toISOString() };
        scheduleSave();
        renderSidebar();
      },
    });
  } else if (['academic_talk', 'conversation', 'response'].includes(task.category)) {
    activeController = renderListeningWorkspace(elWorkspace, task, commonCtx);
  } else {
    activeController = renderReadingWorkspace(elWorkspace, task, commonCtx);
  }
}

function renderPracticeViewClean() {
  if (activeController?.destroy) activeController.destroy();
  activeController = null;
  elWorkspace.innerHTML = '';
  renderPracticeView();
}

function renderMistakesView() {
  const ql = questionLookup();
  const entries = Object.entries(progress.mistakes || {})
    .map(([qid, meta]) => ({ qid, meta, ref: ql.get(qid) }))
    .filter((x) => Boolean(x.ref))
    .sort((a, b) => (b.meta.ts || 0) - (a.meta.ts || 0));

  const scroll = document.createElement('div');
  scroll.className = 'page-scroll';
  const inner = document.createElement('div');
  inner.className = 'page-inner';

  inner.innerHTML = `
    <h1 class="page-title">错题本与错因复盘</h1>
    <p class="page-lead">所有刷题和模考做错的题目自动收录于此，支持直接跳回原题重刷、记录错因笔记或标记已掌握移出。</p>
  `;

  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'model-panel';
    empty.innerHTML = '<h3>目前还没有错题记录</h3><p style="margin:6px 0 0;color:var(--ink-secondary);">在「优先级刷题」或「60分钟模考」中做错的客观题会自动出现在这里。</p>';
    inner.appendChild(empty);
  } else {
    const list = document.createElement('div');
    list.className = 'q-list';
    for (const { qid, meta, ref } of entries) {
      const { q, task } = ref;
      const ansStr = Array.isArray(q.answer) ? q.answer.join(' / ') : q.answer;
      const chosenStr = Array.isArray(meta.lastChosen) ? meta.lastChosen.join(' / ') : (meta.lastChosen || '未选');

      const card = document.createElement('div');
      card.className = 'q-item graded-err';
      card.innerHTML = `
        <div class="q-head">
          <div>
            <div style="font-size:var(--text-sm);color:var(--ink-muted);margin-bottom:4px;">
              ${escapeHtml(task.priority)} · ${escapeHtml(task.source)} · ${escapeHtml(task.title)} · 错 ${meta.wrongCount || 1} 次
            </div>
            <div class="q-stem">${escapeHtml(task.mode === 'image' ? q.stem : `Q${q.num}. ${q.stem}`)}</div>
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0;">
            <button type="button" class="btn btn-primary" data-go="${escapeHtml(task.id)}">跳回原题重刷</button>
            <button type="button" class="btn" data-del="${escapeHtml(qid)}">已掌握 · 移出</button>
          </div>
        </div>
        <div style="font-size:var(--text-sm);margin-top:4px;">
          <span class="fb-err">上次选择：${escapeHtml(chosenStr)}</span> &nbsp;|&nbsp;
          <span class="fb-ok">正确答案：${escapeHtml(ansStr)}</span>
        </div>
        ${q.spoken ? `<div class="spoken-reveal">听力原句：${escapeHtml(q.spoken)}</div>` : ''}
        <input type="text" class="mistake-note-input" placeholder="记录你的错因笔记（自动保存）..." value="${escapeHtml(meta.note || '')}" />
      `;
      card.querySelector('[data-go]').addEventListener('click', () => {
        delete progress.answers[qid];
        activeTaskId = task.id;
        currentView = 'practice';
        syncNavUI();
        renderWorkspace();
        renderSidebar();
      });
      card.querySelector('[data-del]').addEventListener('click', () => {
        delete progress.mistakes[qid];
        updateMistakeBadge();
        scheduleSave();
        renderWorkspace();
      });
      const inp = card.querySelector('.mistake-note-input');
      inp.addEventListener('input', () => {
        progress.mistakes[qid].note = inp.value;
        scheduleSave();
      });
      list.appendChild(card);
    }
    inner.appendChild(list);
  }

  scroll.appendChild(inner);
  elWorkspace.appendChild(scroll);
}

function renderStatsView() {
  const totalObj = bank.items.reduce((s, it) => s + (it.questions?.length || 0), 0);
  let answered = 0, correct = 0;
  for (const it of bank.items) {
    for (const q of it.questions || []) {
      const a = progress.answers?.[q.id];
      const has = q.type === 'multi' ? Array.isArray(a?.chosen) && a.chosen.length === 3 : Boolean(a?.chosen);
      if (has) {
        answered += 1;
        if (isCorrectAnswer(q, a.chosen)) correct += 1;
      }
    }
  }
  const acc = answered ? Math.round((correct / answered) * 100) : 0;
  const writtenCnt = Object.values(progress.writings || {}).filter((w) => (w?.wordCount || 0) >= 100).length;

  const tierRows = bank.priorities.map((p) => {
    const its = bank.items.filter((x) => x.priority === p.id);
    let tot = 0, dn = 0, cor = 0;
    for (const it of its) {
      if (it.category === 'writing') {
        tot += 1;
        if ((progress.writings?.[it.id]?.wordCount || 0) >= 100) { dn += 1; cor += 1; }
      } else {
        for (const q of it.questions || []) {
          tot += 1;
          const a = progress.answers?.[q.id];
          const has = q.type === 'multi' ? Array.isArray(a?.chosen) && a.chosen.length === 3 : Boolean(a?.chosen);
          if (has) {
            dn += 1;
            if (isCorrectAnswer(q, a.chosen)) cor += 1;
          }
        }
      }
    }
    const pct = tot ? Math.round((dn / tot) * 100) : 0;
    const tAcc = dn ? `${Math.round((cor / dn) * 100)}%` : '—';
    return `
      <tr>
        <td><strong>${escapeHtml(p.label)}</strong></td>
        <td>${escapeHtml(p.desc)}</td>
        <td class="tabular"><span class="progress-track"><span class="progress-fill" style="width:${pct}%;"></span></span>${dn} / ${tot} (${pct}%)</td>
        <td class="tabular">${tAcc}</td>
      </tr>
    `;
  }).join('');

  const scroll = document.createElement('div');
  scroll.className = 'page-scroll';
  scroll.innerHTML = `
    <div class="page-inner">
      <h1 class="page-title">学习进度与优先级掌握看板</h1>
      <p class="page-lead">${hasLocalApi
        ? '当前运行在<strong>电脑本地模式</strong>：进度自动落盘到 <code>data/user_progress.json</code>，也可用下方按钮导出传给手机同步。'
        : '当前运行在<strong>纯网页/移动端模式</strong>：进度实时保存在本机浏览器中；换设备刷题时，点击下方「导出 / 导入进度 JSON」即可 3 秒跨端同步。'}</p>

      <div class="kpi-strip">
        <div class="kpi-cell"><div class="kpi-val">${answered} / ${totalObj}</div><div class="kpi-label">已完成客观题</div></div>
        <div class="kpi-cell"><div class="kpi-val">${acc}%</div><div class="kpi-label">总体客观题正确率</div></div>
        <div class="kpi-cell"><div class="kpi-val">${writtenCnt} / 6</div><div class="kpi-label">达标写作题（≥100 词）</div></div>
        <div class="kpi-cell"><div class="kpi-val">${Object.keys(progress.mistakes || {}).length}</div><div class="kpi-label">待消灭错题数</div></div>
      </div>

      <table class="data-table">
        <thead><tr><th>优先级模块</th><th>说明</th><th>完成进度</th><th>正确率</th></tr></thead>
        <tbody>${tierRows}</tbody>
      </table>

      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
        <button type="button" class="btn btn-primary" id="btnExportProgress">导出进度备份 JSON</button>
        <button type="button" class="btn" id="btnImportProgress">导入进度 JSON（手机↔电脑同步）</button>
        <input type="file" id="fileImportProgress" accept=".json,application/json" style="display:none;" />
        <button type="button" class="btn" id="btnClearProgress" style="color:var(--err);border-color:var(--err);">清空全部刷题记录</button>
      </div>
      <div id="syncMsg" style="margin-top:10px;font-size:var(--text-sm);color:var(--ok);"></div>
    </div>
  `;

  scroll.querySelector('#btnExportProgress').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(progress, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dt = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    a.href = url;
    a.download = `toefl_progress_${dt}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    scroll.querySelector('#syncMsg').textContent = `已导出进度文件 toefl_progress_${dt}.json，发到手机/电脑导入即可同步。`;
  });

  const fileInp = scroll.querySelector('#fileImportProgress');
  scroll.querySelector('#btnImportProgress').addEventListener('click', () => fileInp.click());
  fileInp.addEventListener('change', async () => {
    const f = fileInp.files?.[0];
    if (!f) return;
    try {
      const incoming = JSON.parse(await f.text());
      if (!incoming || typeof incoming !== 'object') throw new Error('格式无效');
      // Smart merge: keep newest entries from both devices
      progress.answers = { ...(progress.answers || {}), ...(incoming.answers || {}) };
      progress.mistakes = { ...(progress.mistakes || {}), ...(incoming.mistakes || {}) };
      progress.stars = { ...(progress.stars || {}), ...(incoming.stars || {}) };
      progress.writings = { ...(progress.writings || {}), ...(incoming.writings || {}) };
      const histMap = new Map();
      for (const h of [...(progress.examHistory || []), ...(incoming.examHistory || [])]) {
        histMap.set(h.date, h);
      }
      progress.examHistory = [...histMap.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      updateMistakeBadge();
      scheduleSave();
      renderWorkspace();
      renderSidebar();
      const msg = elWorkspace.querySelector('#syncMsg');
      if (msg) msg.textContent = `已成功合并导入 ${f.name}！`;
    } catch (err) {
      alert(`导入失败：请确认选择的是本软件导出的进度 JSON 文件（${err.message}）。`);
    }
  });
  scroll.querySelector('#btnClearProgress').addEventListener('click', () => {
    if (!confirm('确定清空所有刷题记录、错题本和写作草稿？此操作不可撤销（建议先点左侧导出备份）。')) return;
    progress.answers = {};
    progress.mistakes = {};
    progress.stars = {};
    progress.writings = {};
    progress.examHistory = [];
    submittedTasks.clear();
    updateMistakeBadge();
    scheduleSave();
    renderWorkspace();
    renderSidebar();
  });
  elWorkspace.appendChild(scroll);
}

function renderWorkspace() {
  if (activeController?.destroy) activeController.destroy();
  activeController = null;
  elWorkspace.innerHTML = '';

  const showSidebar = currentView === 'practice';
  elSidebar.classList.toggle('hidden', !showSidebar);
  elPracticeControls.classList.toggle('is-hidden', !showSidebar);
  elSinglePlayWrap.classList.toggle('is-hidden', !showSidebar);

  if (currentView === 'practice') {
    renderPracticeView();
  } else if (currentView === 'exam') {
    activeController = renderExamView(elWorkspace, bank, progress, (summary) => {
      progress.examHistory = progress.examHistory || [];
      progress.examHistory.push({
        date: summary.date,
        objScore: summary.objScore,
        objTotal: summary.objTotal,
        readCorrect: summary.readCorrect,
        readTotal: summary.readTotal,
        listenCorrect: summary.listenCorrect,
        listenTotal: summary.listenTotal,
        wordCount: summary.wordCount,
      });
      if (summary.writingText?.trim()) {
        progress.writings[summary.writingTaskId] = {
          text: summary.writingText,
          wordCount: summary.wordCount,
          updatedAt: summary.date,
        };
      }
      for (const wr of summary.wrongRecords || []) {
        const prev = progress.mistakes[wr.q.id] || { taskId: wr.taskId, wrongCount: 0, note: '' };
        progress.mistakes[wr.q.id] = {
          ...prev,
          taskId: wr.taskId,
          wrongCount: prev.wrongCount + 1,
          lastChosen: wr.chosen,
          ts: Date.now(),
        };
      }
      updateMistakeBadge();
      scheduleSave();
    });
  } else if (currentView === 'mistakes') {
    renderMistakesView();
  } else if (currentView === 'stats') {
    renderStatsView();
  }
}

function syncNavUI() {
  document.querySelectorAll('.seg-btn[data-view]').forEach((b) => {
    const active = b.dataset.view === currentView;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
}

function closeMobileDrawer() {
  elSidebar.classList.remove('open');
  elBackdrop.classList.remove('open');
}

function bindGlobalEvents() {
  document.querySelectorAll('.seg-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentView = btn.dataset.view;
      closeMobileDrawer();
      syncNavUI();
      renderWorkspace();
    });
  });

  document.getElementById('brandHome').addEventListener('click', (e) => {
    e.preventDefault();
    currentView = 'practice';
    syncNavUI();
    renderWorkspace();
  });

  document.getElementById('btnToggleSidebar').addEventListener('click', () => {
    elSidebar.classList.toggle('open');
    elBackdrop.classList.toggle('open');
  });
  elBackdrop.addEventListener('click', closeMobileDrawer);

  elFilterPrio.addEventListener('change', () => {
    filterPriority = elFilterPrio.value;
    renderSidebar();
  });

  document.querySelectorAll('.ftab[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterStatus = btn.dataset.filter;
      document.querySelectorAll('.ftab').forEach((b) => b.classList.toggle('active', b === btn));
      renderSidebar();
    });
  });

  document.querySelectorAll('.mini-seg[data-grading]').forEach((btn) => {
    btn.addEventListener('click', () => {
      progress.prefs.gradingMode = btn.dataset.grading;
      document.querySelectorAll('.mini-seg[data-grading]').forEach((b) => b.classList.toggle('active', b === btn));
      scheduleSave();
      if (currentView === 'practice') renderWorkspace();
    });
  });

  elChkSinglePlay.addEventListener('change', () => {
    progress.prefs.singlePlayLock = elChkSinglePlay.checked;
    scheduleSave();
    if (currentView === 'practice') renderWorkspace();
  });

  // Keyboard shortcuts (A/B/C/D for active question when not typing)
  window.addEventListener('keydown', (e) => {
    if (currentView !== 'practice') return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const key = e.key.toUpperCase();
    if (['A', 'B', 'C', 'D'].includes(key) && activeController?.getFocusedQuestion) {
      const q = activeController.getFocusedQuestion();
      const task = taskMap().get(activeTaskId);
      if (q && task && q.type !== 'multi') {
        recordAnswer(task, q, key);
        if (activeController.refresh) activeController.refresh();
        renderSidebar();
      }
    }
  });
}

async function init() {
  try {
    // Load bank from static relative JSON (works on both local Node server and pure static web hosts!)
    const bRes = await fetch('./data/bank.json');
    if (!bRes.ok) throw new Error(`HTTP ${bRes.status} loading ./data/bank.json`);
    bank = await bRes.json();

    // Probe local progress API only on local/LAN hostnames (zero 404 noise on static cloud hosts)
    hasLocalApi = false;
    if (isLikelyLocalHost()) {
      try {
        const hRes = await fetch('./api/health', { cache: 'no-store' });
        if (hRes.ok) {
          const j = await hRes.json();
          if (j && j.ok) hasLocalApi = true;
        }
      } catch {}
    }

    if (hasLocalApi) {
      const pRes = await fetch('./api/progress', { cache: 'no-store' });
      progress = { ...defaultProgress(), ...(await pRes.json()) };
      elSaveInd.textContent = '已同步本地文件';
    } else {
      progress = readLocalStorageProgress();
      elSaveInd.textContent = '已存本机浏览器';
    }

    progress.prefs = { gradingMode: 'instant', singlePlayLock: true, ...(progress.prefs || {}) };

    // Populate priority filter select
    for (const p of bank.priorities) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      elFilterPrio.appendChild(opt);
    }

    // External KMF listening links
    const extBox = document.getElementById('extLinks');
    extBox.innerHTML = (bank.externalLinks || []).map((lk) =>
      `<a href="${escapeHtml(lk.url)}" target="_blank" rel="noopener">${escapeHtml(lk.title)} ↗</a>`
    ).join('');

    // Sync controls to persisted prefs
    elChkSinglePlay.checked = Boolean(progress.prefs.singlePlayLock);
    document.querySelectorAll('.mini-seg[data-grading]').forEach((b) => {
      b.classList.toggle('active', b.dataset.grading === progress.prefs.gradingMode);
    });

    updateMistakeBadge();
    bindGlobalEvents();
    activeTaskId = bank.items[0]?.id;
    renderSidebar();
    renderWorkspace();
  } catch (err) {
    elWorkspace.innerHTML = `<div class="loading-state" style="color:var(--err);">题库加载失败：${escapeHtml(String(err))}</div>`;
  }
}

init();
