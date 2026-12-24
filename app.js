(() => {
  const LETTERS = ["A", "B", "C", "D"];
  const STORAGE_KEY = "vit_toan10_progress_v1";
  const STUDENT_KEY = "vit_toan10_student_v1";
  // Dán URL Google Apps Script Web App của bạn vào đây để tự động gửi điểm về Google Sheet:
  const SHEET_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbztyrYB0AdnmzG_48lXMwm6y0Ke3Ls7y3fLZec8tVaUYs3JXvJHRweRhw-xnGrzzqrF/exec";
  const DATA = window.TOAN10_DATA || {};

  let activeTopic = "all";
  let searchQuery = "";
  let progress = loadProgress();
  let examSession = null;
  let timerInterval = null;
  let pomoSeconds = 25 * 60;
  let pomoTimer = null;

  const ALL_ITEMS = [
    ...(DATA.mcqs || []),
    ...(DATA.tfs || []),
    ...(DATA.sas || []),
    ...(DATA.essays || [])
  ];
  const BY_ID = new Map(ALL_ITEMS.map((q) => [q.id, q]));

  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
    catch { return {}; }
  }
  function saveProgress() { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); }

  function renderMath(el) {
    if (typeof renderMathInElement === "function") {
      renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true }
        ],
        throwOnError: false
      });
    }
  }

  function normAns(val) {
    return String(val || "").trim().replace(/\s+/g, "").replace(/,/g, ".").toLowerCase();
  }
  function isShortCorrect(q, userVal) {
    const n = normAns(userVal);
    return Boolean(n) && (q.acceptableAnswers || []).some((a) => normAns(a) === n);
  }
  function esc(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function prepareMcq(q, deterministic = true) {
    const indexed = q.options.map((text, idx) => ({ text, isCorrect: idx === q.answerIndex }));
    const arranged = indexed.slice();
    if (deterministic) {
      const seed = q.id.split("").reduce((a, ch) => a + ch.charCodeAt(0), 0);
      for (let i = arranged.length - 1; i > 0; i--) {
        const j = (seed + i * 7) % (i + 1);
        [arranged[i], arranged[j]] = [arranged[j], arranged[i]];
      }
    } else {
      for (let i = arranged.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arranged[i], arranged[j]] = [arranged[j], arranged[i]];
      }
    }
    return {
      ...q,
      shuffledOptions: arranged.map((o) => o.text),
      correctShuffledIdx: arranged.findIndex((o) => o.isCorrect)
    };
  }

  function switchTab(tabName) {
    document.querySelectorAll(".nav-btn").forEach((b) => {
      const act = b.dataset.tab === tabName;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", String(act));
    });
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    const target = document.getElementById(`tab-${tabName}`);
    target.classList.add("active");
    renderMath(target);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("brand-home").addEventListener("click", (e) => {
    e.preventDefault();
    switchTab("home");
  });

  function updateHeaderStats() {
    const entries = Object.values(progress);
    const correct = entries.filter((e) => e.isCorrect).length;
    document.getElementById("hdr-correct").textContent = correct;
    document.getElementById("hdr-xp").textContent = correct * 10;
  }

  function renderHome() {
    const tMap = new Map();
    ALL_ITEMS.forEach((q) => { if (!tMap.has(q.topic)) tMap.set(q.topic, q.topicLabel); });
    const topicsBox = document.getElementById("home-topics-grid");
    topicsBox.innerHTML = Array.from(tMap.entries()).map(([slug, label], i) => {
      const cnt = ALL_ITEMS.filter((q) => q.topic === slug).length;
      return `
      <button class="book-card" data-home-topic="${slug}">
        <span class="book-badge" style="background:#fef3c7;color:#92400e">Chuyên đề ${i + 1}</span>
        <h4>${label}</h4>
        <p class="muted-sm">${cnt} bài tập luyện tập</p>
      </button>`;
    }).join("");

    topicsBox.querySelectorAll("[data-home-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTopic = btn.dataset.homeTopic;
        switchTab("practice");
        renderPractice();
      });
    });

    const renderExamCards = (containerId) => {
      const box = document.getElementById(containerId);
      box.innerHTML = (DATA.exams || []).map((ex) => `
        <article class="exam-card">
          <div>
            <span class="badge-chip">Đề thi thử 90'</span>
            <h4>${ex.title}</h4>
            <p class="muted-sm">${ex.subtitle}</p>
          </div>
          <button class="btn-amber btn-full" data-run-ex="${ex.id}">Bắt đầu làm đề (90')</button>
        </article>
      `).join("");
      box.querySelectorAll("[data-run-ex]").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchTab("exam");
          startExam(btn.dataset.runEx);
        });
      });
    };
    renderExamCards("home-exams-grid");
    renderExamCards("exam-selector-grid");
  }

  function renderGuide() {
    const box = document.getElementById("guide-content");
    box.innerHTML = (DATA.guideTopics || []).map((t) => `
      <article class="guide-card">
        <h3>${t.title}</h3>
        <ul>${t.items.map((i) => `<li>${i}</li>`).join("")}</ul>
      </article>
    `).join("");
    renderMath(box);
  }

  let allLoaded = false;
  let lastSyncedPracticeDone = 0;

  function ensureStudentForPractice() {
    let stu = getStudentInfo();
    if (stu.name && stu.className) return stu;
    const n = prompt("Nhập Họ và tên học sinh để lưu tiến độ tự động:", "");
    const c = n ? prompt("Nhập Lớp (VD: 10A1):", "") : "";
    if (n && c) {
      stu = { name: n.trim(), className: c.trim() };
      localStorage.setItem(STUDENT_KEY, JSON.stringify(stu));
      if (document.getElementById("stu-name")) document.getElementById("stu-name").value = stu.name;
      if (document.getElementById("stu-class")) document.getElementById("stu-class").value = stu.className;
      return stu;
    }
    return null;
  }

  function buildPracticePayload(stu) {
    const entries = Object.values(progress);
    const done = entries.length;
    const correct = entries.filter((e) => e.isCorrect).length;
    return {
      kind: "Luyện bài tập",
      name: stu.name,
      className: stu.className,
      examTitle: activeTopic === "all" ? "Tất cả chuyên đề" : activeTopic,
      resultText: `${correct}/${done} câu đúng (${done ? Math.round((correct / done) * 100) : 0}%)`,
      detailText: `Tổng đã làm: ${done}/${ALL_ITEMS.length} bài`,
      elapsedSeconds: 0,
      tabSwitches: 0
    };
  }

  function maybeAutoSyncPractice(forceBeacon = false) {
    if (!SHEET_WEBHOOK_URL) return;
    const stu = getStudentInfo();
    if (!stu.name || !stu.className) return;
    const done = Object.keys(progress).length;
    if (done <= lastSyncedPracticeDone) return;
    if (!forceBeacon && done - lastSyncedPracticeDone < 5) return;
    const payload = buildPracticePayload(stu);
    lastSyncedPracticeDone = done;
    if (forceBeacon && navigator.sendBeacon) {
      navigator.sendBeacon(SHEET_WEBHOOK_URL, new Blob([JSON.stringify(payload)], { type: "text/plain;charset=utf-8" }));
    } else {
      postToSheet(payload);
    }
  }

  function renderPractice() {
    const topicMap = new Map();
    ALL_ITEMS.forEach((q) => { if (!topicMap.has(q.topic)) topicMap.set(q.topic, q.topicLabel); });
    const topics = [["all", "Tất cả dạng"], ["__tf__", "Đúng / Sai"], ["__short__", "Trả lời ngắn"], ["__essay__", "Tự luận"], ...Array.from(topicMap.entries())];
    const topicBar = document.getElementById("topic-filters");
    topicBar.innerHTML = topics.map(([slug, label]) => `
      <button class="filter-chip ${activeTopic === slug ? "active" : ""}" data-tf="${slug}">${label}</button>
    `).join("");
    topicBar.querySelectorAll(".filter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTopic = btn.dataset.tf;
        renderPractice();
      });
    });

    const ql = searchQuery.trim().toLowerCase();
    const filtered = ALL_ITEMS.filter((q) => {
      const okT =
        activeTopic === "all" ||
        (activeTopic === "__tf__" ? q.type === "tf" :
         activeTopic === "__short__" ? q.type === "short" :
         activeTopic === "__essay__" ? q.type === "essay" : q.topic === activeTopic);
      const okS = !ql || q.stem.toLowerCase().includes(ql) || q.topicLabel.toLowerCase().includes(ql);
      return okT && okS;
    });

    const list = document.getElementById("practice-list");
    list.innerHTML = filtered.map((rawQ, idx) => {
      const q = rawQ.type === "mcq" ? prepareMcq(rawQ, true) : rawQ;
      const saved = progress[q.id];
      const answered = Boolean(saved);

      let body = "";
      if (q.type === "mcq") {
        body = `<div class="options-grid">
          ${q.shuffledOptions.map((opt, oIdx) => {
            let cls = "opt-btn";
            if (answered) {
              if (oIdx === q.correctShuffledIdx) cls += " correct";
              else if (oIdx === saved.chosenIdx) cls += " wrong";
            }
            return `<button class="${cls}" data-qid="${q.id}" data-oidx="${oIdx}" ${answered ? "disabled" : ""}>
              <span class="opt-letter">${LETTERS[oIdx]}</span><span>${opt}</span>
            </button>`;
          }).join("")}
        </div>`;
      } else if (q.type === "tf") {
        const tfAns = (saved && saved.tfAns) || {};
        body = `<div class="tf-list">
          ${q.statements.map((st, sIdx) => {
            const val = tfAns[sIdx];
            const rowCls = answered ? ((val === st.isTrue) ? "tf-row correct" : "tf-row wrong") : "tf-row";
            return `<div class="${rowCls}">
              <div class="tf-text"><strong>${"abcd"[sIdx]})</strong> ${st.text}</div>
              <div class="tf-btns">
                <button class="tf-btn ${val === true ? "selected" : ""}" data-tf-q="${q.id}" data-tf-i="${sIdx}" data-tf-v="true" ${answered ? "disabled" : ""}>Đúng</button>
                <button class="tf-btn ${val === false ? "selected" : ""}" data-tf-q="${q.id}" data-tf-i="${sIdx}" data-tf-v="false" ${answered ? "disabled" : ""}>Sai</button>
              </div>
            </div>`;
          }).join("")}
          ${answered ? "" : `<button class="btn-amber btn-sm" data-tf-submit="${q.id}" style="align-self:flex-start;">Kiểm tra 4 ý</button>`}
        </div>`;
      } else if (q.type === "short") {
        const cls = answered ? (saved.isCorrect ? "sa-input correct" : "sa-input wrong") : "sa-input";
        body = `<div class="sa-box">
          <input type="text" class="${cls}" data-sa-inp="${q.id}" value="${answered ? esc(saved.textVal || "") : ""}" placeholder="Nhập đáp số..." ${answered ? "disabled" : ""} />
          ${answered ? `<span class="sa-key-tag">Đáp số: ${esc(q.acceptableAnswers[0])}</span>` : `<button class="btn-amber btn-sm" data-sa-btn="${q.id}">Kiểm tra</button>`}
        </div>`;
      } else {
        body = `<button class="btn-soft btn-sm" data-essay-toggle="${q.id}">Xem hướng dẫn giải tự luận</button>
                <div class="q-explanation hidden" id="essay-sol-${q.id}"><strong>Lời giải chi tiết:</strong> ${q.solution}</div>`;
      }

      return `
      <article class="q-card">
        <div class="q-meta">
          <span class="q-tag">${q.topicLabel} · ${q.difficulty}</span>
          <span class="q-source">Bài ${idx + 1}</span>
        </div>
        <div class="q-stem">${q.stem}</div>
        ${body}
        ${q.type !== "essay" ? `<div class="q-explanation ${answered ? "" : "hidden"}"><strong>Lời giải:</strong> ${q.explanation}</div>` : ""}
      </article>`;
    }).join("");

    // Bind events
    list.querySelectorAll("[data-oidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ensureStudentForPractice();
        const q = prepareMcq(BY_ID.get(btn.dataset.qid), true);
        const oIdx = Number(btn.dataset.oidx);
        progress[q.id] = { chosenIdx: oIdx, isCorrect: oIdx === q.correctShuffledIdx };
        saveProgress();
        updateHeaderStats();
        maybeAutoSyncPractice(false);
        renderPractice();
      });
    });

    const tfTemp = {};
    list.querySelectorAll("[data-tf-q]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.tfQ;
        const idx = Number(btn.dataset.tfI);
        const val = btn.dataset.tfV === "true";
        if (!tfTemp[qid]) tfTemp[qid] = {};
        tfTemp[qid][idx] = val;
        btn.parentElement.querySelectorAll(".tf-btn").forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
      });
    });
    list.querySelectorAll("[data-tf-submit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ensureStudentForPractice();
        const qid = btn.dataset.tfSubmit;
        const q = BY_ID.get(qid);
        const ans = tfTemp[qid] || {};
        const allRight = q.statements.every((st, i) => ans[i] === st.isTrue);
        progress[qid] = { tfAns: ans, isCorrect: allRight };
        saveProgress();
        updateHeaderStats();
        maybeAutoSyncPractice(false);
        renderPractice();
      });
    });

    list.querySelectorAll("[data-sa-btn]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.saBtn;
        const inp = list.querySelector(`[data-sa-inp="${qid}"]`);
        if (!inp || !inp.value.trim()) return;
        ensureStudentForPractice();
        const q = BY_ID.get(qid);
        progress[qid] = { textVal: inp.value.trim(), isCorrect: isShortCorrect(q, inp.value) };
        saveProgress();
        updateHeaderStats();
        maybeAutoSyncPractice(false);
        renderPractice();
      });
    });

    list.querySelectorAll("[data-essay-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sol = document.getElementById(`essay-sol-${btn.dataset.essayToggle}`);
        sol.classList.toggle("hidden");
        renderMath(sol);
      });
    });

    renderMath(list);
  }

  document.getElementById("btn-reset-progress").addEventListener("click", () => {
    progress = {};
    saveProgress();
    updateHeaderStats();
    renderPractice();
  });

  function postToSheet(payload) {
    if (!SHEET_WEBHOOK_URL) return Promise.resolve(false);
    return fetch(SHEET_WEBHOOK_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    }).then(() => true).catch(() => false);
  }

  document.getElementById("btn-submit-practice").addEventListener("click", () => {
    const entries = Object.values(progress);
    const done = entries.length;
    const correct = entries.filter((e) => e.isCorrect).length;
    const msgEl = document.getElementById("practice-sync-msg");
    if (done === 0) {
      msgEl.textContent = "⚠️ Bạn chưa làm câu nào trong Kho Bài Tập.";
      msgEl.classList.remove("hidden");
      return;
    }
    let stu = getStudentInfo();
    if (!stu.name || !stu.className) {
      const n = prompt("Nhập Họ và tên học sinh để nộp tiến độ:", stu.name || "");
      const c = n ? prompt("Nhập Lớp (VD: 10A1):", stu.className || "") : "";
      if (!n || !c) return;
      stu = { name: n.trim(), className: c.trim() };
      localStorage.setItem(STUDENT_KEY, JSON.stringify(stu));
      if (document.getElementById("stu-name")) document.getElementById("stu-name").value = stu.name;
      if (document.getElementById("stu-class")) document.getElementById("stu-class").value = stu.className;
    }
    const payload = {
      kind: "Luyện bài tập",
      name: stu.name,
      className: stu.className,
      examTitle: activeTopic === "all" ? "Tất cả chuyên đề" : activeTopic,
      resultText: `${correct}/${done} câu đúng (${Math.round((correct / done) * 100)}%)`,
      detailText: `Tổng đã làm: ${done}/${ALL_ITEMS.length} bài`,
      elapsedSeconds: 0,
      tabSwitches: 0
    };
    const slip = `[BÀI TẬP TOÁN 10] ${stu.name} (${stu.className}) | Đúng ${correct}/${done} câu (${Math.round((correct / done) * 100)}%)`;
    if (navigator.clipboard) navigator.clipboard.writeText(slip);
    msgEl.classList.remove("hidden");
    if (SHEET_WEBHOOK_URL) {
      msgEl.textContent = "⏳ Đang gửi tiến độ bài tập về Google Sheet...";
      postToSheet(payload).then((ok) => {
        msgEl.textContent = ok
          ? `✓ Đã gửi tiến độ (${correct}/${done} câu đúng) về Google Sheet của Thầy/Cô!`
          : "⚠️ Gửi thất bại — đã copy phiếu bài tập vào clipboard.";
      });
    } else {
      msgEl.textContent = `✓ Đã copy phiếu luyện tập (${correct}/${done} câu đúng). Gắn SHEET_WEBHOOK_URL để tự gửi về Sheet.`;
    }
  });

  function getStudentInfo() {
    const nameEl = document.getElementById("stu-name");
    const clsEl = document.getElementById("stu-class");
    const name = (nameEl && nameEl.value.trim()) || "";
    const className = (clsEl && clsEl.value.trim()) || "";
    return { name, className };
  }

  function loadStudentInfo() {
    try {
      const s = JSON.parse(localStorage.getItem(STUDENT_KEY));
      if (s) {
        if (document.getElementById("stu-name")) document.getElementById("stu-name").value = s.name || "";
        if (document.getElementById("stu-class")) document.getElementById("stu-class").value = s.className || "";
      }
    } catch {}
  }

  // EXAM ENGINE (12 MCQ + 2 TF + 4 SA + 3 Essay)
  function startExam(examId) {
    const stu = getStudentInfo();
    const errEl = document.getElementById("stu-error");
    if (!stu.name || !stu.className) {
      if (errEl) errEl.classList.remove("hidden");
      const target = !stu.name ? document.getElementById("stu-name") : document.getElementById("stu-class");
      if (target) { target.focus(); target.scrollIntoView({ behavior: "smooth", block: "center" }); }
      return;
    }
    if (errEl) errEl.classList.add("hidden");
    localStorage.setItem(STUDENT_KEY, JSON.stringify(stu));

    if (timerInterval) clearInterval(timerInterval);
    const ex = (DATA.exams || []).find((e) => e.id === examId) || DATA.exams[0];
    examSession = {
      exam: ex,
      student: stu,
      mcqs: ex.mcqIds.map((id) => prepareMcq(BY_ID.get(id), false)),
      tfs: ex.tfIds.map((id) => BY_ID.get(id)),
      sas: ex.saIds.map((id) => BY_ID.get(id)),
      essays: ex.essayIds.map((id) => BY_ID.get(id)),
      mcqAns: {},
      tfAns: {},
      saAns: {},
      startedAt: Date.now(),
      tabSwitches: 0,
      secondsLeft: ex.minutes * 60,
      submitted: false
    };

    document.getElementById("exam-intro").classList.add("hidden");
    document.getElementById("exam-result").classList.add("hidden");
    document.getElementById("exam-workspace").classList.remove("hidden");

    renderExamWorkspace();
    updateExamTimer();
    timerInterval = setInterval(() => {
      examSession.secondsLeft -= 1;
      updateExamTimer();
      if (examSession.secondsLeft <= 0) submitExam();
    }, 1000);
  }

  function updateExamTimer() {
    const s = Math.max(0, examSession.secondsLeft);
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    const el = document.getElementById("exam-timer");
    el.textContent = `${mm}:${ss}`;
    el.classList.toggle("danger", s <= 300);
  }

  function renderExamWorkspace() {
    const box = document.getElementById("exam-questions-container");
    let html = `<div class="part-banner">PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN (12 câu × 0,25đ = 3,0 điểm)</div>`;
    html += examSession.mcqs.map((q, idx) => `
      <article class="q-card" id="ex-m-${idx}">
        <div class="q-meta"><span class="q-tag">Câu ${idx + 1}/12</span><span class="q-source">${q.topicLabel}</span></div>
        <div class="q-stem">${q.stem}</div>
        <div class="options-grid">
          ${q.shuffledOptions.map((opt, oIdx) => `
            <button class="opt-btn" data-ex-m="${idx}" data-ex-o="${oIdx}">
              <span class="opt-letter">${LETTERS[oIdx]}</span><span>${opt}</span>
            </button>`).join("")}
        </div>
      </article>`).join("");

    html += `<div class="part-banner">PHẦN II. TRẮC NGHIỆM ĐÚNG – SAI (2 câu × 4 ý = 2,0 điểm)</div>`;
    html += examSession.tfs.map((q, idx) => `
      <article class="q-card">
        <div class="q-meta"><span class="q-tag">Câu ${idx + 1} (Đúng/Sai)</span><span class="q-source">${q.topicLabel}</span></div>
        <div class="q-stem">${q.stem}</div>
        <div class="tf-list">
          ${q.statements.map((st, sIdx) => `
            <div class="tf-row">
              <div class="tf-text"><strong>${"abcd"[sIdx]})</strong> ${st.text}</div>
              <div class="tf-btns">
                <button class="tf-btn" data-ex-tf="${idx}" data-ex-s="${sIdx}" data-ex-v="true">Đúng</button>
                <button class="tf-btn" data-ex-tf="${idx}" data-ex-s="${sIdx}" data-ex-v="false">Sai</button>
              </div>
            </div>`).join("")}
        </div>
      </article>`).join("");

    html += `<div class="part-banner">PHẦN III. TRẢ LỜI NGẮN (4 câu × 0,5đ = 2,0 điểm)</div>`;
    html += examSession.sas.map((q, idx) => `
      <article class="q-card">
        <div class="q-meta"><span class="q-tag">Câu ${idx + 1} (Trả lời ngắn)</span><span class="q-source">${q.topicLabel}</span></div>
        <div class="q-stem">${q.stem}</div>
        <div class="sa-box">
          <input type="text" class="sa-input" data-ex-sa="${idx}" placeholder="Nhập đáp số cuối cùng..." />
        </div>
      </article>`).join("");

    html += `<div class="part-banner">PHẦN IV. TỰ LUẬN (3 câu = 3,0 điểm — Tự làm ra giấy &amp; đối chiếu lời giải khi nộp bài)</div>`;
    html += examSession.essays.map((q, idx) => `
      <article class="q-card">
        <div class="q-meta"><span class="q-tag">Bài ${idx + 1} (Tự luận 1,0đ)</span><span class="q-source">${q.topicLabel}</span></div>
        <div class="q-stem">${q.stem}</div>
      </article>`).join("");

    box.innerHTML = html;

    box.querySelectorAll("[data-ex-m]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mIdx = Number(btn.dataset.exM);
        const oIdx = Number(btn.dataset.exO);
        examSession.mcqAns[mIdx] = oIdx;
        document.getElementById(`ex-m-${mIdx}`).querySelectorAll(".opt-btn").forEach((b) => {
          b.classList.toggle("selected", Number(b.dataset.exO) === oIdx);
        });
        updateExamProgress();
      });
    });

    box.querySelectorAll("[data-ex-tf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = Number(btn.dataset.exTf);
        const sIdx = Number(btn.dataset.exS);
        const val = btn.dataset.exV === "true";
        if (!examSession.tfAns[qIdx]) examSession.tfAns[qIdx] = {};
        examSession.tfAns[qIdx][sIdx] = val;
        btn.parentElement.querySelectorAll(".tf-btn").forEach((b) => b.classList.remove("selected"));
        btn.classList.add("selected");
        updateExamProgress();
      });
    });

    box.querySelectorAll("[data-ex-sa]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const idx = Number(inp.dataset.exSa);
        if (inp.value.trim()) examSession.saAns[idx] = inp.value;
        else delete examSession.saAns[idx];
        updateExamProgress();
      });
    });

    updateExamProgress();
    renderMath(box);
  }

  function updateExamProgress() {
    const done = Object.keys(examSession.mcqAns).length + Object.keys(examSession.tfAns).length + Object.keys(examSession.saAns).length;
    document.getElementById("exam-progress-text").textContent = `Đã làm: ${done}/18 câu trắc nghiệm`;
  }

  function scoreTf(rightCount) {
    if (rightCount === 1) return 0.1;
    if (rightCount === 2) return 0.25;
    if (rightCount === 3) return 0.5;
    if (rightCount === 4) return 1.0;
    return 0;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (examSession && !examSession.submitted) examSession.tabSwitches += 1;
      maybeAutoSyncPractice(true);
    }
  });
  window.addEventListener("pagehide", () => maybeAutoSyncPractice(true));

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}p ${String(s).padStart(2, "0")}s`;
  }

  function submitExam() {
    if (!examSession || examSession.submitted) return;
    examSession.submitted = true;
    if (timerInterval) clearInterval(timerInterval);

    let p1Score = 0, p2Score = 0, p3Score = 0;
    examSession.mcqs.forEach((q, i) => { if (examSession.mcqAns[i] === q.correctShuffledIdx) p1Score += 0.25; });
    examSession.tfs.forEach((q, i) => {
      const ans = examSession.tfAns[i] || {};
      const cnt = q.statements.filter((st, j) => ans[j] === st.isTrue).length;
      p2Score += scoreTf(cnt);
    });
    examSession.sas.forEach((q, i) => { if (isShortCorrect(q, examSession.saAns[i])) p3Score += 0.5; });
    const total7 = Number((p1Score + p2Score + p3Score).toFixed(2));
    const elapsedSeconds = Math.max(1, Math.round((Date.now() - examSession.startedAt) / 1000));
    const stu = examSession.student || { name: "Ẩn danh", className: "-" };

    const payload = {
      kind: "Thi thử",
      name: stu.name,
      className: stu.className,
      examTitle: examSession.exam.title,
      resultText: `${total7.toFixed(2)} / 7,00`,
      detailText: `P1:${p1Score.toFixed(2)} | P2:${p2Score.toFixed(2)} | P3:${p3Score.toFixed(2)}`,
      total7,
      p1: Number(p1Score.toFixed(2)),
      p2: Number(p2Score.toFixed(2)),
      p3: Number(p3Score.toFixed(2)),
      elapsedSeconds,
      tabSwitches: examSession.tabSwitches
    };

    document.getElementById("exam-workspace").classList.add("hidden");
    const res = document.getElementById("exam-result");
    res.classList.remove("hidden");

    const sheetStatusText = SHEET_WEBHOOK_URL
      ? "⏳ Đang gửi kết quả về Google Sheet..."
      : "ℹ️ Chưa gắn URL Google Sheet (có thể copy phiếu kết quả bên cạnh)";

    let html = `
      <div class="result-banner">
        <div>
          <span class="hero-tag">${examSession.exam.title.toUpperCase()}</span>
          <div class="score-big">${total7.toFixed(2)} / 7,00 điểm (Phần TN)</div>
          <p class="muted-sm">Phần I: <strong>${p1Score.toFixed(2)}/3,0</strong> · Phần II: <strong>${p2Score.toFixed(2)}/2,0</strong> · Phần III: <strong>${p3Score.toFixed(2)}/2,0</strong> (+ 3,0đ Phần IV Tự luận)</p>
          <div class="monitor-pills">
            <span class="monitor-pill">👤 ${esc(stu.name)} · Lớp ${esc(stu.className)}</span>
            <span class="monitor-pill">⏱️ Thời gian làm: ${formatDuration(elapsedSeconds)}</span>
            <span class="monitor-pill">👀 Rời tab: ${examSession.tabSwitches} lần</span>
          </div>
          <p id="sheet-sync-status" class="muted-sm" style="margin-top:8px;">${sheetStatusText}</p>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button id="btn-copy-slip" class="btn-amber">📋 Copy phiếu kết quả</button>
          <button id="btn-retake" class="btn-white-outline">Làm lại</button>
          <button id="btn-other" class="btn-white-outline">Chọn đề khác</button>
        </div>
      </div>
      <div class="question-stack">
        <div class="part-banner">ĐÁP ÁN PHẦN I · TRẮC NGHIỆM</div>
        ${examSession.mcqs.map((q, idx) => {
          const chosen = examSession.mcqAns[idx];
          const ok = chosen === q.correctShuffledIdx;
          return `<article class="q-card">
            <div class="q-meta"><span class="q-tag">Câu ${idx + 1} · ${q.topicLabel}</span><span class="${ok ? "text-ok" : "text-err"}">${ok ? "✓ +0,25đ" : "✗ 0đ"}</span></div>
            <div class="q-stem">${q.stem}</div>
            <div class="options-grid">
              ${q.shuffledOptions.map((opt, oIdx) => {
                let cls = "opt-btn";
                if (oIdx === q.correctShuffledIdx) cls += " correct";
                else if (oIdx === chosen) cls += " wrong";
                return `<button class="${cls}" disabled><span class="opt-letter">${LETTERS[oIdx]}</span><span>${opt}</span></button>`;
              }).join("")}
            </div>
            <div class="q-explanation"><strong>Lời giải:</strong> ${q.explanation}</div>
          </article>`;
        }).join("")}

        <div class="part-banner">ĐÁP ÁN PHẦN II · ĐÚNG / SAI</div>
        ${examSession.tfs.map((q, idx) => {
          const ans = examSession.tfAns[idx] || {};
          const cnt = q.statements.filter((st, j) => ans[j] === st.isTrue).length;
          return `<article class="q-card">
            <div class="q-meta"><span class="q-tag">Câu ${idx + 1} (Đúng/Sai)</span><span class="text-ok">Đúng ${cnt}/4 ý (+${scoreTf(cnt)}đ)</span></div>
            <div class="q-stem">${q.stem}</div>
            <div class="tf-list">
              ${q.statements.map((st, j) => {
                const ok = ans[j] === st.isTrue;
                return `<div class="tf-row ${ok ? "correct" : "wrong"}">
                  <div class="tf-text"><strong>${"abcd"[j]})</strong> ${st.text}</div>
                  <span>Đáp án: <strong>${st.isTrue ? "ĐÚNG" : "SAI"}</strong></span>
                </div>`;
              }).join("")}
            </div>
            <div class="q-explanation"><strong>Lời giải:</strong> ${q.explanation}</div>
          </article>`;
        }).join("")}

        <div class="part-banner">ĐÁP ÁN PHẦN III · TRẢ LỜI NGẮN</div>
        ${examSession.sas.map((q, idx) => {
          const val = examSession.saAns[idx];
          const ok = isShortCorrect(q, val);
          return `<article class="q-card">
            <div class="q-meta"><span class="q-tag">Câu ${idx + 1} (Trả lời ngắn)</span><span class="${ok ? "text-ok" : "text-err"}">${ok ? "✓ +0,5đ" : "✗ 0đ"}</span></div>
            <div class="q-stem">${q.stem}</div>
            <div class="sa-box">
              <input type="text" class="sa-input ${ok ? "correct" : "wrong"}" value="${esc(val || "(Bỏ trống)")}" disabled />
              <span class="sa-key-tag">Đáp số đúng: ${esc(q.acceptableAnswers[0])}</span>
            </div>
            <div class="q-explanation"><strong>Lời giải:</strong> ${q.explanation}</div>
          </article>`;
        }).join("")}

        <div class="part-banner">HƯỚNG DẪN GIẢI PHẦN IV · TỰ LUẬN (3,0 điểm)</div>
        ${examSession.essays.map((q, idx) => `
          <article class="q-card">
            <div class="q-meta"><span class="q-tag">Bài ${idx + 1} (1,0đ) · ${q.book}</span></div>
            <div class="q-stem">${q.stem}</div>
            <div class="q-explanation"><strong>Lời giải mẫu:</strong> ${q.solution}</div>
          </article>`).join("")}
      </div>`;

    res.innerHTML = html;
    document.getElementById("btn-copy-slip").addEventListener("click", () => {
      const text = `[TOÁN 10] ${stu.name} (${stu.className}) | ${examSession.exam.title} | Điểm TN: ${total7.toFixed(2)}/7.00 (P1:${p1Score.toFixed(2)}, P2:${p2Score.toFixed(2)}, P3:${p3Score.toFixed(2)}) | Làm trong: ${formatDuration(elapsedSeconds)} | Rời tab: ${examSession.tabSwitches} lần`;
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      document.getElementById("btn-copy-slip").textContent = "✓ Đã copy phiếu";
    });
    document.getElementById("btn-retake").addEventListener("click", () => startExam(examSession.exam.id));
    document.getElementById("btn-other").addEventListener("click", () => {
      res.classList.add("hidden");
      document.getElementById("exam-intro").classList.remove("hidden");
    });
    if (SHEET_WEBHOOK_URL) {
      postToSheet(payload).then((ok) => {
        const st = document.getElementById("sheet-sync-status");
        if (st) st.textContent = ok ? "✓ Đã gửi kết quả tự động về Google Sheet của Thầy/Cô!" : "⚠️ Gửi Google Sheet thất bại — hãy bấm Copy phiếu kết quả.";
      });
    }
    renderMath(res);
  }

  document.getElementById("btn-submit-exam").addEventListener("click", submitExam);
  document.getElementById("btn-hero-exam").addEventListener("click", () => switchTab("exam"));
  document.getElementById("btn-hero-sbt").addEventListener("click", () => switchTab("practice"));
  document.getElementById("global-search").addEventListener("input", (e) => {
    searchQuery = e.target.value;
    if (searchQuery.trim()) switchTab("practice");
    renderPractice();
  });

  function updatePomo() {
    const mm = String(Math.floor(pomoSeconds / 60)).padStart(2, "0");
    const ss = String(pomoSeconds % 60).padStart(2, "0");
    document.getElementById("pomo-display").textContent = `${mm}:${ss}`;
  }
  document.getElementById("btn-pomo-toggle").addEventListener("click", () => {
    const btn = document.getElementById("btn-pomo-toggle");
    if (pomoTimer) {
      clearInterval(pomoTimer); pomoTimer = null; btn.textContent = "Tiếp tục";
      document.getElementById("pomo-status").textContent = "Đang tạm dừng";
    } else {
      btn.textContent = "Tạm dừng";
      document.getElementById("pomo-status").textContent = "Đang tập trung giải Toán...";
      pomoTimer = setInterval(() => {
        pomoSeconds -= 1; updatePomo();
        if (pomoSeconds <= 0) { clearInterval(pomoTimer); pomoTimer = null; btn.textContent = "Bắt đầu 25'"; }
      }, 1000);
    }
  });
  document.getElementById("btn-pomo-reset").addEventListener("click", () => {
    if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
    pomoSeconds = 25 * 60; updatePomo();
    document.getElementById("btn-pomo-toggle").textContent = "Bắt đầu 25'";
    document.getElementById("pomo-status").textContent = "25 phút tập trung giải Toán";
  });

  window.addEventListener("load", () => {
    loadStudentInfo();
    updateHeaderStats();
    renderHome();
    renderGuide();
    renderPractice();
  });
})();
