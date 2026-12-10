import { escapeHtml, isCorrectAnswer, isAnswerComplete, toRelAsset } from './reader.js';

function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createAudioPlayer(src, { singlePlayLock, allowUnlock = true, label = '原声播放' }) {
  const wrap = document.createElement('div');
  wrap.className = 'audio-panel';

  const audio = document.createElement('audio');
  audio.src = toRelAsset(src);
  audio.preload = 'metadata';

  let playedOnce = false;
  let speed = 1.0;

  const ctrl = document.createElement('div');
  ctrl.className = 'audio-controls';

  const btnPlay = document.createElement('button');
  btnPlay.type = 'button';
  btnPlay.className = 'btn btn-primary';
  btnPlay.textContent = '播放原声';

  const btnBack = document.createElement('button');
  btnBack.type = 'button';
  btnBack.className = 'btn';
  btnBack.textContent = '-5秒';
  btnBack.style.display = singlePlayLock ? 'none' : 'inline-flex';

  const range = document.createElement('input');
  range.type = 'range';
  range.className = 'audio-progress';
  range.min = '0';
  range.max = '100';
  range.value = '0';
  range.disabled = singlePlayLock;

  const timeEl = document.createElement('span');
  timeEl.className = 'audio-time';
  timeEl.textContent = '00:00 / 00:00';

  const speedSel = document.createElement('select');
  speedSel.className = 'select-input';
  speedSel.style.width = 'auto';
  speedSel.innerHTML = '<option value="0.85">0.85x</option><option value="1" selected>1.0x</option><option value="1.15">1.15x</option><option value="1.25">1.25x</option>';
  speedSel.style.display = singlePlayLock ? 'none' : 'inline-block';

  ctrl.append(btnPlay, btnBack, range, timeEl, speedSel);

  const meta = document.createElement('div');
  meta.className = 'audio-meta-row';
  const statusEl = document.createElement('span');
  statusEl.textContent = singlePlayLock
    ? `${label} · 考场单遍锁已开启（播完即锁定，不可快退）`
    : `${label} · 自由精听模式（支持拖拽进度与倍速）`;
  meta.appendChild(statusEl);

  const btnUnlock = document.createElement('button');
  btnUnlock.type = 'button';
  btnUnlock.className = 'btn';
  btnUnlock.textContent = '重播一次';
  btnUnlock.style.display = 'none';
  if (allowUnlock) {
    btnUnlock.addEventListener('click', () => {
      playedOnce = false;
      audio.currentTime = 0;
      btnPlay.disabled = false;
      btnPlay.textContent = '播放原声';
      btnUnlock.style.display = 'none';
      statusEl.textContent = `${label} · 已重置，可再次单遍播放`;
    });
    meta.appendChild(btnUnlock);
  }

  wrap.append(ctrl, meta);

  audio.addEventListener('loadedmetadata', () => {
    timeEl.textContent = `00:00 / ${fmtTime(audio.duration)}`;
  });

  audio.addEventListener('timeupdate', () => {
    if (audio.duration) {
      range.value = String((audio.currentTime / audio.duration) * 100);
      timeEl.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
    }
  });

  audio.addEventListener('ended', () => {
    if (singlePlayLock) {
      playedOnce = true;
      btnPlay.textContent = '已播完 1 遍';
      btnPlay.disabled = true;
      statusEl.textContent = `${label} · 已完成单遍外放（考场锁定状态）`;
      if (allowUnlock) btnUnlock.style.display = 'inline-flex';
    } else {
      btnPlay.textContent = '重新播放';
    }
  });

  btnPlay.addEventListener('click', () => {
    if (singlePlayLock && playedOnce) return;
    if (audio.paused) {
      audio.playbackRate = speed;
      audio.play().catch(() => {});
      btnPlay.textContent = singlePlayLock ? '正在外放...' : '暂停';
      if (singlePlayLock) btnPlay.disabled = true;
    } else if (!singlePlayLock) {
      audio.pause();
      btnPlay.textContent = '继续播放';
    }
  });

  btnBack.addEventListener('click', () => {
    if (singlePlayLock) return;
    audio.currentTime = Math.max(0, audio.currentTime - 5);
  });

  range.addEventListener('input', () => {
    if (singlePlayLock || !audio.duration) return;
    audio.currentTime = (Number(range.value) / 100) * audio.duration;
  });

  speedSel.addEventListener('change', () => {
    speed = Number(speedSel.value);
    audio.playbackRate = speed;
  });

  return {
    el: wrap,
    audio,
    destroy() {
      audio.pause();
      audio.src = '';
    },
  };
}

export function renderListeningWorkspace(container, task, ctx) {
  const {
    answersMap,
    submitted,
    gradingMode,
    singlePlayLock,
    allowUnlock = true,
    onSelectAnswer,
    onSubmitTask,
    onResetTask,
    hideActions = false,
  } = ctx;

  const activePlayers = [];
  let showScript = false;
  let blurImage = Boolean(task.blurDefault);
  let activeQIdx = 0;

  const split = document.createElement('div');
  split.className = 'split-pane';

  const leftPane = document.createElement('section');
  leftPane.className = 'pane-left';
  leftPane.setAttribute('aria-label', '音频与原稿区');

  const rightPane = document.createElement('section');
  rightPane.className = 'pane-right';
  rightPane.setAttribute('aria-label', '听力作答区');

  split.append(leftPane, rightPane);
  container.appendChild(split);

  // Main audio player for Talk / Conversation / Long Lecture / Long Conversation
  let mainPlayer = null;
  if (task.audio) {
    const labelMap = {
      academic_talk: '短篇学术讲座原声',
      conversation: '短对话原声',
      long_conversation: '长对话原声（课程作业）',
      long_lecture: '长篇学术讲座原声（天文/环境生态）',
    };
    mainPlayer = createAudioPlayer(task.audio, {
      singlePlayLock,
      allowUnlock,
      label: labelMap[task.category] || '听力原声',
    });
    activePlayers.push(mainPlayer);
  }

  // Inline replay audio snippet player (shared single instance for KMF question stems/replays)
  const replayAudioEl = document.createElement('audio');
  replayAudioEl.preload = 'none';
  let activeReplayBtn = null;
  replayAudioEl.addEventListener('ended', () => {
    if (activeReplayBtn) activeReplayBtn.textContent = '▶ 听题干 / 重听片段';
    activeReplayBtn = null;
  });

  // Per-question inline audio players for Response tasks
  const respPlayers = new Map();
  if (task.category === 'response') {
    for (const q of task.questions) {
      if (q.audio) {
        const p = createAudioPlayer(q.audio, {
          singlePlayLock,
          allowUnlock,
          label: `第 ${q.num} 句原声`,
        });
        respPlayers.set(q.id, p);
        activePlayers.push(p);
      }
    }
  }

  function renderLeft() {
    leftPane.innerHTML = '';

    if (mainPlayer) {
      leftPane.appendChild(mainPlayer.el);
    }

    if (task.mode === 'image') {
      const bar = document.createElement('div');
      bar.className = 'scan-toolbar';
      bar.innerHTML = `
        <span style="font-size:var(--text-sm);color:var(--ink-muted);font-weight:600;">
          ${task.category === 'response' ? '原卷题面（含 4 选项）' : '原卷文稿与题面'}
        </span>
        <button type="button" class="btn" id="btnToggleBlur">
          ${blurImage ? '揭开原卷题面与文稿' : '开启盲听模糊遮罩'}
        </button>
      `;
      bar.querySelector('#btnToggleBlur').addEventListener('click', () => {
        blurImage = !blurImage;
        renderLeft();
      });
      leftPane.appendChild(bar);

      const stack = document.createElement('div');
      stack.className = 'scan-stack';
      for (const src of task.images || []) {
        const wrap = document.createElement('div');
        wrap.className = 'scan-img-wrap';
        wrap.innerHTML = `<img class="scan-img ${blurImage ? 'blurred' : ''}" src="${escapeHtml(toRelAsset(src))}" alt="${escapeHtml(task.title)}" />`;
        if (blurImage) {
          const curtain = document.createElement('div');
          curtain.className = 'blur-curtain';
          curtain.innerHTML = `
            <div>盲听防剧透遮罩已开启：请先播放上方音频并记笔记</div>
            <button type="button" class="btn btn-primary">听完揭开原卷做题</button>
          `;
          curtain.querySelector('button').addEventListener('click', () => {
            blurImage = false;
            renderLeft();
          });
          wrap.appendChild(curtain);
        }
        stack.appendChild(wrap);
      }
      leftPane.appendChild(stack);
      return;
    }

    // Pure-text T3/T4 Listening: clean blind-listening transcript toggle!
    if (task.category === 'response') {
      const info = document.createElement('div');
      info.style.cssText = 'color:var(--ink-secondary);font-size:var(--text-base);max-width:60ch;';
      info.innerHTML = `
        <h2 style="margin:0 0 8px;font-size:var(--text-lg);">听句选回应盲听模式</h2>
        <p style="margin:0 0 10px;">本套为纯文本结构化听力，右侧每道题均配有独立原声播放器。点击播放后直接选出最地道的美式间接回应，默认隐藏朗读原句防剧透。</p>
        <p style="margin:0;color:var(--ink-muted);font-size:var(--text-sm);">答题或点击「展开全部朗读原句」即可核对原文；键盘支持按 A/B/C/D 快捷作答。</p>
      `;
      const btnAll = document.createElement('button');
      btnAll.type = 'button';
      btnAll.className = 'btn';
      btnAll.style.marginTop = '14px';
      btnAll.textContent = showScript ? '隐藏全部朗读原句' : '展开全部朗读原句';
      btnAll.addEventListener('click', () => {
        showScript = !showScript;
        renderLeft();
        renderRight();
      });
      leftPane.append(info, btnAll);
      return;
    }

    // Talk / Conversation pure-text script toggle
    const scriptCtrl = document.createElement('div');
    scriptCtrl.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;';
    scriptCtrl.innerHTML = `<span style="font-weight:700;font-size:var(--text-base);">听力原文（默认隐藏，听完核对）</span>`;
    const btnScr = document.createElement('button');
    btnScr.type = 'button';
    btnScr.className = 'btn';
    btnScr.textContent = showScript ? '收起听力原文' : '展开听力原文';
    btnScr.addEventListener('click', () => {
      showScript = !showScript;
      renderLeft();
    });
    scriptCtrl.appendChild(btnScr);
    leftPane.appendChild(scriptCtrl);

    if (showScript) {
      const box = document.createElement('div');
      box.className = 'transcript-box';
      box.innerHTML = (task.transcript || []).map((p) => {
        const m = /^([A-Z][A-Z\s]{1,24}:)\s*(.*)$/.exec(p);
        if (m) return `<p><strong>${escapeHtml(m[1])}</strong> ${escapeHtml(m[2])}</p>`;
        return `<p>${escapeHtml(p)}</p>`;
      }).join('');
      leftPane.appendChild(box);
    } else {
      const placeholder = document.createElement('div');
      placeholder.style.cssText = 'padding:28px 20px;background:var(--surface-subtle);border:1px dashed var(--border-strong);border-radius:var(--radius);color:var(--ink-muted);font-size:var(--text-sm);';
      placeholder.textContent = '盲听中：请先点击上方「播放原声」，边听边记关键转折词、举例目的与下节预告，再在右侧作答。';
      leftPane.appendChild(placeholder);
    }
  }

  function renderRight() {
    rightPane.innerHTML = '';
    const qList = document.createElement('div');
    qList.className = 'q-list';

    task.questions.forEach((q, idx) => {
      const rec = answersMap[q.id];
      const chosen = rec?.chosen;
      const done = isAnswerComplete(q, chosen);
      const showGrade = gradingMode === 'instant' ? done : submitted;
      const ok = showGrade ? isCorrectAnswer(q, chosen) : false;

      const card = document.createElement('div');
      card.className = `q-item${idx === activeQIdx ? ' focused' : ''}${showGrade ? (ok ? ' graded-ok' : ' graded-err') : ''}`;
      card.addEventListener('click', () => {
        activeQIdx = idx;
        qList.querySelectorAll('.q-item').forEach((el, j) => el.classList.toggle('focused', j === idx));
      });

      const head = document.createElement('div');
      head.className = 'q-head';
      const stemText = task.mode === 'image' ? q.stem : `Q${q.num}. ${q.stem}`;
      head.innerHTML = `<div class="q-stem">${escapeHtml(stemText)}</div>`;
      if (q.replayAudio) {
        const rbtn = document.createElement('button');
        rbtn.type = 'button';
        rbtn.className = 'btn';
        rbtn.style.cssText = 'padding:4px 9px;font-size:var(--text-sm);flex-shrink:0;';
        rbtn.textContent = '▶ 听题干 / 重听片段';
        rbtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (activeReplayBtn === rbtn && !replayAudioEl.paused) {
            replayAudioEl.pause();
            rbtn.textContent = '▶ 听题干 / 重听片段';
            activeReplayBtn = null;
            return;
          }
          if (activeReplayBtn) activeReplayBtn.textContent = '▶ 听题干 / 重听片段';
          replayAudioEl.src = toRelAsset(q.replayAudio);
          replayAudioEl.play().catch(() => {});
          rbtn.textContent = '■ 停止片段';
          activeReplayBtn = rbtn;
        });
        head.appendChild(rbtn);
      }
      card.appendChild(head);

      // Attach per-question audio player for Response
      const rp = respPlayers.get(q.id);
      if (rp) {
        rp.el.style.marginBottom = '10px';
        card.appendChild(rp.el);
      }

      if (q.type === 'table') {
        const cols = q.columns || ['Yes', 'No'];
        const curArr = Array.isArray(chosen) ? [...chosen] : new Array((q.rows || []).length).fill('');
        const tbl = document.createElement('table');
        tbl.className = 'data-table';
        tbl.style.marginBottom = '4px';
        tbl.innerHTML = `
          <thead><tr><th>条目</th>${cols.map((c) => `<th style="text-align:center;width:78px;">${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody></tbody>
        `;
        const tbody = tbl.querySelector('tbody');
        (q.rows || []).forEach((rowTxt, ri) => {
          const tr = document.createElement('tr');
          const td0 = document.createElement('td');
          td0.textContent = rowTxt;
          tr.appendChild(td0);
          cols.forEach((colLabel, ci) => {
            const letter = String.fromCharCode(65 + ci);
            const td = document.createElement('td');
            td.style.textAlign = 'center';
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'opt-btn';
            b.style.cssText = 'justify-content:center;padding:5px 8px;font-weight:700;';
            b.textContent = colLabel;
            const isSel = curArr[ri] === letter;
            if (showGrade) {
              if (q.answer[ri] === letter) b.classList.add('correct');
              else if (isSel) b.classList.add('wrong');
            } else if (isSel) {
              b.classList.add('selected');
            }
            b.addEventListener('click', (e) => {
              e.stopPropagation();
              activeQIdx = idx;
              const next = [...curArr];
              next[ri] = letter;
              onSelectAnswer(q, next);
            });
            td.appendChild(b);
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        card.appendChild(tbl);
      } else {
        if (q.type === 'multi') {
          const need = Array.isArray(q.answer) ? q.answer.length : 2;
          const cnt = Array.isArray(chosen) ? chosen.length : 0;
          const tip = document.createElement('div');
          tip.style.cssText = 'font-size:var(--text-sm);color:var(--ink-muted);margin-bottom:8px;font-variant-numeric:tabular-nums;';
          tip.textContent = `多选题：请选择 ${need} 项（已选 ${cnt} / ${need}）`;
          card.appendChild(tip);
        }

        const optsWrap = document.createElement('div');
        const isCompact = task.mode === 'image' && q.options.length === 4 && q.options.every((o) => o.length === 1);
        optsWrap.className = isCompact ? 'opt-grid-4' : 'opt-list';

        q.options.forEach((optText, oi) => {
          const letter = isCompact ? optText : (optText.match(/^([A-F])\b/)?.[1] || String.fromCharCode(65 + oi));
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'opt-btn';
          btn.textContent = optText;
          const isSel = q.type === 'multi'
            ? Array.isArray(chosen) && chosen.includes(letter)
            : chosen === letter;

          if (showGrade) {
            const isTrueOpt = q.type === 'multi' ? q.answer.includes(letter) : q.answer === letter;
            if (isTrueOpt) btn.classList.add('correct');
            else if (isSel) btn.classList.add('wrong');
          } else if (isSel) {
            btn.classList.add('selected');
          }

          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            activeQIdx = idx;
            if (q.type === 'multi') {
              const need = Array.isArray(q.answer) ? q.answer.length : 2;
              const cur = Array.isArray(chosen) ? [...chosen] : [];
              const pos = cur.indexOf(letter);
              if (pos >= 0) cur.splice(pos, 1);
              else if (cur.length < need) cur.push(letter);
              onSelectAnswer(q, cur.sort());
            } else {
              onSelectAnswer(q, letter);
            }
          });
          optsWrap.appendChild(btn);
        });
        card.appendChild(optsWrap);
      }

      if (q.spoken && (showGrade || showScript)) {
        const sp = document.createElement('div');
        sp.className = 'spoken-reveal';
        sp.textContent = `原句：${q.spoken}`;
        card.appendChild(sp);
      }

      if (showGrade) {
        const fb = document.createElement('div');
        fb.className = 'q-feedback';
        const ansStr = q.type === 'table'
          ? q.answer.map((l, i) => `${i + 1}:${(q.columns || ['Yes', 'No'])[l.charCodeAt(0) - 65] || l}`).join(' / ')
          : (Array.isArray(q.answer) ? q.answer.join(' / ') : q.answer);
        fb.innerHTML = `<span class="${ok ? 'fb-ok' : 'fb-err'}">${ok ? `回答正确（${ansStr}）` : `回答错误 · 正确答案：${ansStr}`}</span>`;
        if (q.note) fb.innerHTML += `<span class="fb-note">${escapeHtml(q.note)}</span>`;
        card.appendChild(fb);
      }

      qList.appendChild(card);
    });

    rightPane.appendChild(qList);

    if (!hideActions) {
      const answeredCount = task.questions.filter((q) => isAnswerComplete(q, answersMap[q.id]?.chosen)).length;
      const correctCount = task.questions.filter((q) => isCorrectAnswer(q, answersMap[q.id]?.chosen)).length;
      const bar = document.createElement('div');
      bar.className = 'submit-bar';
      bar.innerHTML = `
        <div class="tabular" style="font-size:var(--text-sm);color:var(--ink-secondary);font-weight:600;">
          已作答 ${answeredCount} / ${task.questions.length} 题
          ${(submitted || gradingMode === 'instant') && answeredCount > 0 ? ` · 当前答对 ${correctCount} / ${task.questions.length}` : ''}
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="btnResetTask">重置本题</button>
          ${gradingMode === 'submit' && !submitted ? '<button type="button" class="btn btn-primary" id="btnSubmitTask">提交并判分</button>' : ''}
        </div>
      `;
      bar.querySelector('#btnResetTask').addEventListener('click', onResetTask);
      const subBtn = bar.querySelector('#btnSubmitTask');
      if (subBtn) subBtn.addEventListener('click', onSubmitTask);
      rightPane.appendChild(bar);
    }
  }

  renderLeft();
  renderRight();

  return {
    refresh() {
      renderRight();
    },
    destroy() {
      activePlayers.forEach((p) => p.destroy());
      replayAudioEl.pause();
      replayAudioEl.src = '';
    },
    getFocusedQuestion() {
      return task.questions[activeQIdx];
    },
  };
}
