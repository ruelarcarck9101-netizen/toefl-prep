import { escapeHtml, isCorrectAnswer, multiScorePoints, renderReadingWorkspace } from './reader.js';
import { renderListeningWorkspace } from './listener.js';
import { renderWritingWorkspace, countEnglishWords } from './writer.js';

function pickRandom(arr, n) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

function buildExamBlueprint(bank) {
  const items = bank.items;
  // Pick 2 Daily Life (one 2-Q + one 3-Q = exact 5 Qs = 5 pts!)
  const dl2 = items.filter((x) => x.category === 'daily_life' && x.questions.length === 2);
  const dl3 = items.filter((x) => x.category === 'daily_life' && x.questions.length === 3);
  const pickedDl = [pickRandom(dl2, 1)[0], pickRandom(dl3, 1)[0]].filter(Boolean);

  // Pick 2 Short Academic (10 Qs × 2 pts = 20 pts)
  const pickedSa = pickRandom(items.filter((x) => x.category === 'short_academic'), 2);

  // Pick 1 KMF Easy or Medium Long Academic (10 Qs × 2 pts = 20 pts)
  const pickedLa = pickRandom(items.filter((x) => x.priority === 'P2-A' || x.priority === 'P2-B'), 1);

  // Pick 1 Writing Academic Discussion (15 pts)
  const pickedWrite = pickRandom(items.filter((x) => x.category === 'writing'), 1);

  // Part 2 Listening (Single-play locked!):
  // Pick 4 Responses (from a pure-text T3/T4 set for crisp blind listening, or any set)
  const respPool = items.filter((x) => x.category === 'response' && x.mode === 'text');
  const chosenRespSet = pickRandom(respPool.length ? respPool : items.filter((x) => x.category === 'response'), 1)[0];
  const resp4Task = {
    ...chosenRespSet,
    id: `exam_resp_${Date.now()}`,
    title: `考场外放 · Response 听句选回应（抽选 4 句 · 8 分）`,
    questions: pickRandom(chosenRespSet.questions, 4).map((q, i) => ({ ...q, num: i + 1 })),
  };

  const pickedConv = pickRandom(items.filter((x) => x.category === 'conversation'), 1);
  const pickedLongConv = pickRandom(items.filter((x) => x.priority === 'P2-D'), 1);
  const pickedTalk = pickRandom(items.filter((x) => x.category === 'academic_talk'), 1);
  const pickedLongLec = pickRandom(items.filter((x) => x.priority === 'P2-C'), 1);

  return {
    part1: [
      { label: 'Daily Life 1', pts: 2, task: pickedDl[0] },
      { label: 'Daily Life 2', pts: 3, task: pickedDl[1] },
      { label: '短学术 1', pts: 10, task: pickedSa[0] },
      { label: '短学术 2', pts: 10, task: pickedSa[1] },
      { label: '长学术(KMF)', pts: 20, task: pickedLa[0] },
      { label: '写作 Discussion', pts: 15, task: pickedWrite[0] },
    ],
    part2: [
      { label: 'Response 4句', pts: 8, task: resp4Task },
      { label: '短对话', pts: 4, task: pickedConv[0] },
      ...(pickedLongConv[0] ? [{ label: '长对话(课程作业)', pts: 10, task: pickedLongConv[0] }] : []),
      { label: '短讲座', pts: 8, task: pickedTalk[0] },
      ...(pickedLongLec[0] ? [{ label: '长讲座(天文/生态)', pts: 12, task: pickedLongLec[0] }] : []),
    ],
  };
}

export function renderExamView(container, bank, progress, onCommitExam) {
  let state = 'lobby'; // 'lobby' | 'part1' | 'part2' | 'result'
  let blueprint = null;
  let stepIdx = 0;
  let remainSec = 60 * 60;
  let clockId = null;
  let activeSubView = null;
  let examAnswers = {};
  let examWriting = { text: '', wordCount: 0 };

  function cleanup() {
    clearInterval(clockId);
    clockId = null;
    if (activeSubView?.destroy) activeSubView.destroy();
    activeSubView = null;
  }

  function render() {
    if (activeSubView?.destroy) activeSubView.destroy();
    activeSubView = null;
    container.innerHTML = '';

    if (state === 'lobby') {
      const scroll = document.createElement('div');
      scroll.className = 'page-scroll';
      scroll.innerHTML = `
        <div class="page-inner">
          <h1 class="page-title">60 分钟全真考场模拟模式</h1>
          <p class="page-lead">严格按你的课程考纲自动抽卷，完整还原「前 60 分钟阅读写作 + 第 54 分钟预读提醒 + 第 60 分钟强制切入单遍外放听力」节奏。</p>

          <div class="kpi-strip">
            <div class="kpi-cell"><div class="kpi-val">60 分钟</div><div class="kpi-label">上半场：阅读 45 分 + 写作 15 分</div></div>
            <div class="kpi-cell"><div class="kpi-val">单遍锁定</div><div class="kpi-label">下半场：雨课堂原声不可回放</div></div>
            <div class="kpi-cell"><div class="kpi-val">100 分</div><div class="kpi-label">100% 完整考纲（含网站长阅读与长听力）</div></div>
            <div class="kpi-cell"><div class="kpi-val">${(progress.examHistory || []).length} 次</div><div class="kpi-label">历史模考归档记录</div></div>
          </div>

          <table class="data-table">
            <thead><tr><th>阶段</th><th>抽题组成</th><th>分值</th><th>考场机制模拟</th></tr></thead>
            <tbody>
              <tr><td>上半场 · 阅读</td><td>2 篇 Daily Life（5 题）+ 2 篇短学术（10 题）+ 1 篇考满分易/中考古历史长篇（10 题）</td><td>45 分</td><td>整卷交卷判分，不提前泄答案</td></tr>
              <tr><td>上半场 · 写作</td><td>1 道 Academic Discussion（≥100 词）</td><td>15 分</td><td>实时计词，交卷后对照高分范文</td></tr>
              <tr><td>下半场 · 听力</td><td>4 句 Response + 1 短 1 长对话（课程作业）+ 1 短 1 长讲座（天文/环境生态）</td><td>40 分</td><td>第 60 分钟强切进入，音频强制单遍锁死</td></tr>
            </tbody>
          </table>

          <button type="button" class="btn btn-primary" id="btnStartExam" style="padding:10px 22px;font-size:var(--text-base);">随机抽卷并开始 60 分钟全真模考</button>

          ${(progress.examHistory || []).length ? `
            <h2 style="margin:28px 0 10px;font-size:var(--text-lg);">历史模考成绩单</h2>
            <table class="data-table">
              <thead><tr><th>交卷时间</th><th>客观题得分</th><th>写作字数</th><th>阅读正确率</th><th>听力正确率</th></tr></thead>
              <tbody>
                ${[...(progress.examHistory || [])].reverse().map((h) => `
                  <tr>
                    <td class="tabular">${escapeHtml(new Date(h.date).toLocaleString())}</td>
                    <td class="tabular"><strong>${h.objScore} / ${h.objTotal} 分</strong></td>
                    <td class="tabular">${h.wordCount} 词 ${h.wordCount >= 100 ? '(达标)' : '(不足100词)'}</td>
                    <td class="tabular">${h.readCorrect} / ${h.readTotal}</td>
                    <td class="tabular">${h.listenCorrect} / ${h.listenTotal}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          ` : ''}
        </div>
      `;
      scroll.querySelector('#btnStartExam').addEventListener('click', startExam);
      container.appendChild(scroll);
      return;
    }

    if (state === 'part1' || state === 'part2') {
      const list = state === 'part1' ? blueprint.part1 : blueprint.part2;
      const cur = list[stepIdx];

      const banner = document.createElement('div');
      banner.className = 'exam-banner';
      const clockText = state === 'part1'
        ? `${String(Math.floor(remainSec / 60)).padStart(2, '0')}:${String(remainSec % 60).padStart(2, '0')}`
        : '外放听力进行中（单遍锁）';

      banner.innerHTML = `
        <div style="display:flex;align-items:center;gap:14px;">
          <span class="exam-clock ${state === 'part1' && remainSec <= 360 ? (remainSec <= 120 ? 'urgent' : 'warn') : ''}" id="examClock">${clockText}</span>
          <span style="font-size:var(--text-sm);color:#cbd5e1;">${state === 'part1' ? '上半场：阅读 + 写作' : '下半场：听力单遍外放'}</span>
        </div>
        <div class="exam-steps">
          ${list.map((s, i) => `<button type="button" class="exam-step-btn ${i === stepIdx ? 'active' : ''}" data-step="${i}">${escapeHtml(s.label)}</button>`).join('')}
        </div>
        <div style="display:flex;gap:8px;">
          ${state === 'part1'
            ? '<button type="button" class="btn btn-primary" id="btnNextPhase">交上半场 · 进入外放听力</button>'
            : '<button type="button" class="btn btn-primary" id="btnFinishExam">结束模考 · 立即出分</button>'}
        </div>
      `;

      banner.querySelectorAll('[data-step]').forEach((b) => {
        b.addEventListener('click', () => {
          stepIdx = Number(b.dataset.step);
          render();
        });
      });

      const np = banner.querySelector('#btnNextPhase');
      if (np) {
        np.addEventListener('click', () => {
          clearInterval(clockId);
          clockId = null;
          state = 'part2';
          stepIdx = 0;
          render();
        });
      }

      const fin = banner.querySelector('#btnFinishExam');
      if (fin) {
        fin.addEventListener('click', finishExam);
      }

      container.appendChild(banner);

      if (state === 'part1' && remainSec <= 360) {
        const alert = document.createElement('div');
        alert.className = 'note-banner';
        alert.textContent = '考场节点提醒：距离第 60 分钟外放听力已不足 6 分钟，请尽快收尾写作并做好切入听力准备！';
        container.appendChild(alert);
      }

      const body = document.createElement('div');
      body.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden;';
      container.appendChild(body);

      if (cur.task.category === 'writing') {
        activeSubView = renderWritingWorkspace(body, cur.task, {
          savedDraft: examWriting,
          hideModel: true,
          onSaveDraft: (_id, text, wc) => {
            examWriting = { text, wordCount: wc };
          },
        });
      } else if (state === 'part1') {
        activeSubView = renderReadingWorkspace(body, cur.task, {
          answersMap: examAnswers,
          submitted: false,
          gradingMode: 'submit',
          hideActions: true,
          onSelectAnswer: (q, chosen) => {
            examAnswers[q.id] = { chosen, taskId: cur.task.id };
            activeSubView.refresh();
          },
        });
      } else {
        activeSubView = renderListeningWorkspace(body, cur.task, {
          answersMap: examAnswers,
          submitted: false,
          gradingMode: 'submit',
          singlePlayLock: true,
          allowUnlock: false,
          hideActions: true,
          onSelectAnswer: (q, chosen) => {
            examAnswers[q.id] = { chosen, taskId: cur.task.id };
            activeSubView.refresh();
          },
        });
      }
      return;
    }

    // Result Screen
    const res = computeResult();
    const scroll = document.createElement('div');
    scroll.className = 'page-scroll';
    scroll.innerHTML = `
      <div class="page-inner">
        <h1 class="page-title">全真模考成绩与弱项诊断</h1>
        <p class="page-lead">所有本次答错的客观题已自动收入「错题本」，写作草稿已同步归档。</p>

        <div class="kpi-strip">
          <div class="kpi-cell"><div class="kpi-val">${res.objScore} / ${res.objTotal}</div><div class="kpi-label">客观题实测得分（阅读 45 + 听力 40）</div></div>
          <div class="kpi-cell"><div class="kpi-val">${res.readCorrect} / ${res.readTotal}</div><div class="kpi-label">阅读答对题数</div></div>
          <div class="kpi-cell"><div class="kpi-val">${res.listenCorrect} / ${res.listenTotal}</div><div class="kpi-label">听力答对题数</div></div>
          <div class="kpi-cell"><div class="kpi-val">${examWriting.wordCount} 词</div><div class="kpi-label">写作字数（要求 ≥100 词）</div></div>
        </div>

        <table class="data-table">
          <thead><tr><th>模块</th><th>抽中篇目</th><th>对/总</th><th>得分</th></tr></thead>
          <tbody>
            ${res.rows.map((r) => `
              <tr>
                <td>${escapeHtml(r.label)}</td>
                <td>${escapeHtml(r.title)}</td>
                <td class="tabular">${r.correct} / ${r.total}</td>
                <td class="tabular"><strong>${r.score} / ${r.maxScore} 分</strong></td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <div class="model-panel">
          <h3>本次写作题参考范文对照（${escapeHtml(blueprint.part1[5].task.title)}）</h3>
          <p style="font-size:var(--text-sm);color:var(--ink-secondary);">${escapeHtml(blueprint.part1[5].task.tips || '')}</p>
          <p class="model-essay">${escapeHtml(blueprint.part1[5].task.modelEssay || '')}</p>
        </div>

        <div style="margin-top:20px;display:flex;gap:10px;">
          <button type="button" class="btn btn-primary" id="btnAgain">再抽一套新模考</button>
          <button type="button" class="btn" id="btnBackLobby">返回模考主页</button>
        </div>
      </div>
    `;
    scroll.querySelector('#btnAgain').addEventListener('click', startExam);
    scroll.querySelector('#btnBackLobby').addEventListener('click', () => {
      state = 'lobby';
      render();
    });
    container.appendChild(scroll);
  }

  function startExam() {
    cleanup();
    blueprint = buildExamBlueprint(bank);
    examAnswers = {};
    examWriting = { text: '', wordCount: 0 };
    stepIdx = 0;
    remainSec = 60 * 60;
    state = 'part1';
    clockId = setInterval(() => {
      if (state !== 'part1') return;
      remainSec -= 1;
      const el = container.querySelector('#examClock');
      if (el) {
        el.textContent = `${String(Math.floor(remainSec / 60)).padStart(2, '0')}:${String(remainSec % 60).padStart(2, '0')}`;
        el.classList.toggle('warn', remainSec <= 360 && remainSec > 120);
        el.classList.toggle('urgent', remainSec <= 120);
      }
      if (remainSec === 360) render();
      if (remainSec <= 0) {
        clearInterval(clockId);
        clockId = null;
        state = 'part2';
        stepIdx = 0;
        render();
      }
    }, 1000);
    render();
  }

  function computeResult() {
    const rows = [];
    let objScore = 0, objTotal = 0;
    let readCorrect = 0, readTotal = 0;
    let listenCorrect = 0, listenTotal = 0;
    const wrongRecords = [];

    const allObj = [
      ...blueprint.part1.filter((s) => s.task.category !== 'writing').map((s) => ({ ...s, isRead: true })),
      ...blueprint.part2.map((s) => ({ ...s, isRead: false })),
    ];

    for (const s of allObj) {
      const qs = s.task.questions || [];
      const perQ = s.task.category === 'daily_life' ? 1 : 2;
      let cor = 0;
      let sc = 0;
      let maxSc = 0;
      for (const q of qs) {
        maxSc += perQ;
        const chosen = examAnswers[q.id]?.chosen;
        const ok = isCorrectAnswer(q, chosen);
        if (ok) {
          cor += 1;
          sc += perQ;
        } else {
          if (q.type === 'multi') sc += multiScorePoints(q, chosen);
          wrongRecords.push({ q, chosen, taskId: s.task.id.startsWith('exam_resp_') ? q.id.replace(/_q\d+$/, '') : s.task.id });
        }
      }
      objScore += sc;
      objTotal += maxSc;
      if (s.isRead) { readCorrect += cor; readTotal += qs.length; }
      else { listenCorrect += cor; listenTotal += qs.length; }
      rows.push({ label: s.label, title: s.task.title, correct: cor, total: qs.length, score: sc, maxScore: maxSc });
    }
    return { objScore, objTotal, readCorrect, readTotal, listenCorrect, listenTotal, rows, wrongRecords };
  }

  function finishExam() {
    cleanup();
    const res = computeResult();
    const writeTask = blueprint.part1[5].task;
    onCommitExam({
      date: new Date().toISOString(),
      objScore: res.objScore,
      objTotal: res.objTotal,
      readCorrect: res.readCorrect,
      readTotal: res.readTotal,
      listenCorrect: res.listenCorrect,
      listenTotal: res.listenTotal,
      wordCount: countEnglishWords(examWriting.text),
      writingTaskId: writeTask.id,
      writingText: examWriting.text,
      wrongRecords: res.wrongRecords,
    });
    state = 'result';
    render();
  }

  render();
  return { destroy: cleanup };
}
