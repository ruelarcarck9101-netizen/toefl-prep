export function toRelAsset(src) {
  if (!src) return '';
  if (/^https?:\/\//i.test(src) || src.startsWith('./')) return src;
  return '.' + (src.startsWith('/') ? src : '/' + src);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function isAnswerComplete(q, chosen) {
  if (q.type === 'multi') {
    const need = Array.isArray(q.answer) ? q.answer.length : 3;
    return Array.isArray(chosen) && chosen.length === need;
  }
  if (q.type === 'table') {
    const rows = (q.rows || []).length;
    return Array.isArray(chosen) && chosen.length === rows && chosen.every(Boolean);
  }
  return Boolean(chosen);
}

export function isCorrectAnswer(q, chosen) {
  if (q.type === 'multi') {
    if (!Array.isArray(chosen) || !Array.isArray(q.answer)) return false;
    const a = [...chosen].sort().join(',');
    const b = [...q.answer].sort().join(',');
    return a === b;
  }
  if (q.type === 'table') {
    if (!Array.isArray(chosen) || !Array.isArray(q.answer) || chosen.length !== q.answer.length) return false;
    return q.answer.every((val, i) => chosen[i] === val);
  }
  return chosen === q.answer;
}

export function multiScorePoints(q, chosen) {
  if (!Array.isArray(chosen) || !Array.isArray(q.answer)) return 0;
  const set = new Set(q.answer);
  const hits = chosen.filter((c) => set.has(c)).length;
  if (hits === 3 && chosen.length === 3) return 2;
  if (hits === 2 && chosen.length === 3) return 1;
  return 0;
}

function highlightParagraph(text, highlightWord, insertPara, insertSelected, onInsertClick) {
  if (insertPara && text.replace(/\s+/g, ' ').trim().slice(0, 48) === insertPara.replace(/\[[A-D]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48)) {
    let out = escapeHtml(insertPara);
    for (const letter of ['A', 'B', 'C', 'D']) {
      const sel = insertSelected === letter ? ' selected' : '';
      out = out.replace(
        `[${letter}]`,
        `<button type="button" class="insert-slot-btn${sel}" data-slot="${letter}">[${letter}]</button>`
      );
    }
    return { html: out, focused: true };
  }
  let out = escapeHtml(text);
  let focused = false;
  if (highlightWord) {
    const terms = highlightWord.split('/').map((s) => s.trim()).filter((s) => s.length >= 2);
    for (const term of terms) {
      const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(${safe})`, 'gi');
      if (re.test(out)) {
        out = out.replace(re, '<mark class="hl-hit">$1</mark>');
        focused = true;
      }
    }
  }
  return { html: out, focused };
}

export function renderReadingWorkspace(container, task, ctx) {
  const {
    answersMap,
    submitted,
    gradingMode,
    onSelectAnswer,
    onSubmitTask,
    onResetTask,
    hideActions = false,
  } = ctx;

  let activeQIdx = 0;
  let zoomPct = 100;

  const split = document.createElement('div');
  split.className = 'split-pane';

  const leftPane = document.createElement('section');
  leftPane.className = 'pane-left';
  leftPane.setAttribute('aria-label', '文章原稿');

  const rightPane = document.createElement('section');
  rightPane.className = 'pane-right';
  rightPane.setAttribute('aria-label', '题目作答区');

  split.append(leftPane, rightPane);
  container.appendChild(split);

  function renderLeft() {
    leftPane.innerHTML = '';
    if (task.mode === 'image') {
      const bar = document.createElement('div');
      bar.className = 'scan-toolbar';
      bar.innerHTML = `
        <span style="font-size:var(--text-sm);color:var(--ink-muted);font-weight:600;">高清原卷（已去除非考纲题型）</span>
        <div class="mode-switch">
          <button type="button" class="mini-seg ${zoomPct === 100 ? 'active' : ''}" data-z="100">100%</button>
          <button type="button" class="mini-seg ${zoomPct === 125 ? 'active' : ''}" data-z="125">125%</button>
          <button type="button" class="mini-seg ${zoomPct === 150 ? 'active' : ''}" data-z="150">150%</button>
        </div>
      `;
      bar.querySelectorAll('[data-z]').forEach((btn) => {
        btn.addEventListener('click', () => {
          zoomPct = Number(btn.dataset.z);
          renderLeft();
        });
      });
      leftPane.appendChild(bar);

      const stack = document.createElement('div');
      stack.className = 'scan-stack';
      for (const src of task.images || []) {
        const wrap = document.createElement('div');
        wrap.className = 'scan-img-wrap';
        wrap.style.width = `${zoomPct}%`;
        wrap.innerHTML = `<img class="scan-img" src="${escapeHtml(toRelAsset(src))}" alt="${escapeHtml(task.title)}" loading="lazy" />`;
        stack.appendChild(wrap);
      }
      leftPane.appendChild(stack);
      return;
    }

    // Pure-text passage with smart highlight & inline insert buttons
    const curQ = task.questions[activeQIdx] || {};
    const curAns = answersMap[curQ.id]?.chosen;
    const prose = document.createElement('article');
    prose.className = 'passage-prose';

    let firstFocusedEl = null;
    (task.paragraphs || []).forEach((para, idx) => {
      const pEl = document.createElement('p');
      const { html, focused } = highlightParagraph(
        para,
        curQ.highlight || '',
        curQ.type === 'insert' ? curQ.insertPara : '',
        curQ.type === 'insert' ? curAns : ''
      );
      if (focused) {
        pEl.classList.add('para-focus');
        if (!firstFocusedEl) firstFocusedEl = pEl;
      }
      const prefix = task.category === 'daily_life' ? '' : `<span class="p-idx">P${idx + 1}</span>`;
      pEl.innerHTML = `${prefix}${html}`;
      prose.appendChild(pEl);
    });

    prose.querySelectorAll('.insert-slot-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const letter = btn.dataset.slot;
        if (curQ && curQ.type === 'insert') {
          onSelectAnswer(curQ, letter);
        }
      });
    });

    leftPane.appendChild(prose);
    if (firstFocusedEl) {
      requestAnimationFrame(() => {
        firstFocusedEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }

  function renderRight() {
    rightPane.innerHTML = '';
    const qList = document.createElement('div');
    qList.className = 'q-list';

    task.questions.forEach((q, idx) => {
      const rec = answersMap[q.id];
      const chosen = rec?.chosen;
      const showGrade = gradingMode === 'instant'
        ? (q.type === 'multi' ? Array.isArray(chosen) && chosen.length === 3 : Boolean(chosen))
        : submitted;
      const ok = showGrade ? isCorrectAnswer(q, chosen) : false;

      const card = document.createElement('div');
      card.className = `q-item${idx === activeQIdx ? ' focused' : ''}${showGrade ? (ok ? ' graded-ok' : ' graded-err') : ''}`;
      card.dataset.qid = q.id;
      card.addEventListener('click', (e) => {
        if (activeQIdx !== idx) {
          activeQIdx = idx;
          renderLeft();
          qList.querySelectorAll('.q-item').forEach((el, j) => el.classList.toggle('focused', j === idx));
        }
      });

      const head = document.createElement('div');
      head.className = 'q-head';
      const stemLabel = task.mode === 'image' ? q.stem : `Q${q.num}. ${q.stem}`;
      head.innerHTML = `<div class="q-stem">${escapeHtml(stemLabel)}</div>`;
      card.appendChild(head);

      if (q.highlight) {
        const hint = document.createElement('div');
        hint.className = 'q-hl-hint';
        hint.textContent = `定位原文高亮词：${q.highlight}`;
        hint.addEventListener('click', () => {
          activeQIdx = idx;
          renderLeft();
        });
        card.appendChild(hint);
      }

      if (q.type === 'insert' && q.insertSentence) {
        const box = document.createElement('div');
        box.className = 'q-callout';
        box.innerHTML = `<strong>待插入句：</strong>${escapeHtml(q.insertSentence)}`;
        card.appendChild(box);
      }

      if (q.intro) {
        const box = document.createElement('div');
        box.className = 'q-callout';
        box.innerHTML = `<strong>引导句：</strong>${escapeHtml(q.intro)}`;
        card.appendChild(box);
      }

      if (q.type === 'multi') {
        const cnt = Array.isArray(chosen) ? chosen.length : 0;
        const tip = document.createElement('div');
        tip.style.cssText = 'font-size:var(--text-sm);color:var(--ink-muted);margin-bottom:8px;font-variant-numeric:tabular-nums;';
        tip.textContent = `多选总结题：请选择 3 个核心主旨项（已选 ${cnt} / 3）`;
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
            const cur = Array.isArray(chosen) ? [...chosen] : [];
            const pos = cur.indexOf(letter);
            if (pos >= 0) cur.splice(pos, 1);
            else if (cur.length < 3) cur.push(letter);
            onSelectAnswer(q, cur.sort());
          } else {
            onSelectAnswer(q, letter);
          }
        });
        optsWrap.appendChild(btn);
      });
      card.appendChild(optsWrap);

      if (showGrade) {
        const fb = document.createElement('div');
        fb.className = 'q-feedback';
        const ansStr = Array.isArray(q.answer) ? q.answer.join(' / ') : q.answer;
        if (q.type === 'multi') {
          const pts = multiScorePoints(q, chosen);
          fb.innerHTML = `<span class="${ok ? 'fb-ok' : 'fb-err'}">${ok ? '完全正确（得 2/2 分）' : `部分或未中（得 ${pts}/2 分）· 正确答案：${ansStr}`}</span>`;
        } else {
          fb.innerHTML = `<span class="${ok ? 'fb-ok' : 'fb-err'}">${ok ? `回答正确（${ansStr}）` : `回答错误 · 正确答案：${ansStr}`}</span>`;
        }
        if (q.note) {
          fb.innerHTML += `<span class="fb-note">勘误与提示：${escapeHtml(q.note)}</span>`;
        }
        card.appendChild(fb);
      }

      qList.appendChild(card);
    });

    rightPane.appendChild(qList);

    if (!hideActions) {
      const answeredCount = task.questions.filter((q) => {
        const c = answersMap[q.id]?.chosen;
        return q.type === 'multi' ? Array.isArray(c) && c.length === 3 : Boolean(c);
      }).length;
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
      renderLeft();
      renderRight();
    },
    getFocusedQuestion() {
      return task.questions[activeQIdx];
    },
  };
}
