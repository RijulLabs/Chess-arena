(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const game = new Chess();

  // Coach training levels (approx. 300 to 1200 Elo)
  const COACHES = {
    maya: {
      id: "maya",
      name: "Coach Maya",
      elo: 300,
      title: "Beginner Guide",
      icon: "🌱",
      skill: 0,
      limitStrength: false,
      depth: 3,
      multiPV: 4,
      pickWeights: [0.45, 0.30, 0.15, 0.10],
      intro: "Hi! I'm Maya. Let's focus on keeping your pieces defended and getting your king castled safely."
    },
    leo: {
      id: "leo",
      name: "Coach Leo",
      elo: 500,
      title: "Tactics Spotter",
      icon: "⚡",
      skill: 2,
      limitStrength: false,
      depth: 4,
      multiPV: 4,
      pickWeights: [0.60, 0.25, 0.10, 0.05],
      intro: "Hey! I'm Leo. Watch out for one-move forks, undefended pieces, and quick checkmate threats."
    },
    elena: {
      id: "elena",
      name: "Coach Elena",
      elo: 700,
      title: "Club Tactician",
      icon: "🎯",
      skill: 4,
      limitStrength: false,
      depth: 5,
      multiPV: 3,
      pickWeights: [0.70, 0.20, 0.10],
      intro: "Ready to sharpen your tactics? I'll flag pins, skewers, and missed opportunities as you play."
    },
    viktor: {
      id: "viktor",
      name: "Coach Viktor",
      elo: 900,
      title: "Positional Strategist",
      icon: "🛡️",
      skill: 6,
      limitStrength: false,
      depth: 7,
      multiPV: 2,
      pickWeights: [0.85, 0.15],
      intro: "I'm Viktor. Let's work on pawn structure, open files, and activating every piece."
    },
    aria: {
      id: "aria",
      name: "Coach Aria",
      elo: 1200,
      title: "Advanced Trainer",
      icon: "👑",
      skill: 8,
      limitStrength: false,
      depth: 9,
      multiPV: 1,
      pickWeights: [1.0],
      intro: "I'm Aria. Every tempo counts—let's calculate accurately and punish imprecise moves."
    }
  };

  let mode = "coach"; // "coach" | "computer" | "local" | "online"
  let activeCoachKey = "elena";
  let solidPlayMode = true; // Training-only: prefer the engine's top-ranked coach move.
  let engineColor = "b"; // Stockfish side in Computer, Live Assistant, and Live Analysis modes.
  let liveAnalysisElo = 700;
  let liveAdaptiveEnabled = localStorage.getItem("chessArenaLiveAdaptive") !== "false";
  let liveAdaptiveResults = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem("chessArenaLiveResults") || "[]");
      return Array.isArray(saved) ? saved.filter(v => v === 0 || v === 0.5 || v === 1).slice(-6) : [];
    } catch (_) { return []; }
  })();
  let engineGeneration = 0;
  let flipped = false;
  let selected = null;
  let legalTargets = [];
  let whiteTime = 600;
  let blackTime = 600;
  let clockIncrement = 0;
  let clockTimer = null;
  let clockRunning = false;
  let gameOver = false;
  let computerBusy = false;
  let pendingPromotion = null;

  // Main Engine & Live Coach Analysis State
  let stockfishWorker = null;
  let stockfishReady = false;
  let engineTask = null; // { type: "bot_move" | "eval_position", fen, multiPV, lines: {}, resolve }
  let liveHintMove = null; // UCI string e.g. "e2e4"
  let lastPlayerSnapshot = null; // { fen, coachText, tag } for "Retry last move"
  let preMoveEval = null; // { bestMove, bestCp, secondCp }

  // Game Review State
  let reviewWorker = null;
  let reviewQueue = [];
  let reviewRows = [];
  let reviewCurrent = null;
  let reviewModeActive = false;
  let reviewIndex = -1; // -1 = starting position, 0..N-1 = ply index

  const defaultSettings = {
    theme: "classic",
    legal: true,
    lastMove: true,
    coordinates: true,
    confirmResign: true,
    confirmNewGame: true,
    sound: true,
    highlightCheck: true,
    reducedMotion: false
  };
  let preferences = loadPreferences();

  function loadPreferences() {
    try {
      return { ...defaultSettings, ...JSON.parse(localStorage.getItem("chessArenaSettingsV2") || "{}") };
    } catch (_) {
      return { ...defaultSettings };
    }
  }

  function savePreferences() {
    localStorage.setItem("chessArenaSettingsV2", JSON.stringify(preferences));
    applyPreferences();
    if ($("settings-saved")) {
      $("settings-saved").textContent = "Saved";
      window.setTimeout(() => {
        if ($("settings-saved")) $("settings-saved").textContent = "Settings saved automatically";
      }, 1400);
    }
  }

  function applyPreferences() {
    document.body.dataset.boardTheme = preferences.theme;
    document.body.classList.toggle("reduce-motion", !!preferences.reducedMotion);
    document.querySelectorAll(".theme-option").forEach((btn) =>
      btn.setAttribute("aria-pressed", String(btn.dataset.theme === preferences.theme))
    );
    const controls = {
      legal: "setting-legal",
      lastMove: "setting-lastmove",
      coordinates: "setting-coordinates",
      confirmResign: "setting-confirm-resign",
      confirmNewGame: "setting-confirm-newgame",
      sound: "setting-sound",
      highlightCheck: "setting-highlight-check",
      reducedMotion: "setting-reduced-motion"
    };
    Object.entries(controls).forEach(([key, id]) => {
      if ($(id)) $(id).checked = !!preferences[key];
    });
    renderBoard();
  }

  function initSettings() {
    document.querySelectorAll(".theme-option").forEach((btn) =>
      btn.addEventListener("click", () => {
        preferences.theme = btn.dataset.theme;
        savePreferences();
      })
    );
    const controls = {
      legal: "setting-legal",
      lastMove: "setting-lastmove",
      coordinates: "setting-coordinates",
      confirmResign: "setting-confirm-resign",
      confirmNewGame: "setting-confirm-newgame",
      sound: "setting-sound",
      highlightCheck: "setting-highlight-check",
      reducedMotion: "setting-reduced-motion"
    };
    Object.entries(controls).forEach(([key, id]) =>
      $(id)?.addEventListener("change", (event) => {
        preferences[key] = event.target.checked;
        savePreferences();
      })
    );
    $("reset-settings")?.addEventListener("click", () => {
      preferences = { ...defaultSettings };
      savePreferences();
    });
    applyPreferences();
  }

  // =========================================================
  // CHESS MATH: WIN PROBABILITY, EXPECTED POINTS & ACCURACY
  // =========================================================

  function cpToWinProb(cp) {
    const clamped = Math.max(-1500, Math.min(1500, cp));
    return 1 / (1 + Math.exp(-0.00368208 * clamped));
  }

  function materialBalance(fen) {
    const boardPart = fen.split(" ")[0];
    const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
    let white = 0;
    let black = 0;
    for (const ch of boardPart) {
      const lower = ch.toLowerCase();
      if (values[lower]) {
        if (ch === lower) black += values[lower];
        else white += values[lower];
      }
    }
    return { w: white, b: black };
  }

  function classifyMove({
    plyIndex,
    san,
    uci,
    color,
    beforeFen,
    afterFen,
    bestMoveUci,
    bestCpSide,
    secondCpSide,
    afterCpSide,
    prevOppDeltaEp
  }) {
    const epBest = cpToWinProb(bestCpSide);
    const epSecond = secondCpSide !== null ? cpToWinProb(secondCpSide) : epBest;
    const epAfter = cpToWinProb(afterCpSide);
    const deltaEp = Math.max(0, epBest - epAfter);
    const gapToSecond = Math.max(0, epBest - epSecond);

    // Book detection (first 10 plies with negligible loss)
    if (plyIndex < 10 && deltaEp <= 0.025) {
      return {
        label: "Book",
        badge: "📖",
        cls: "cls-book",
        colorHex: "#a88865",
        deltaEp,
        text: `${san} follows standard opening theory.`
      };
    }

    const matBefore = materialBalance(beforeFen);
    const matAfter = materialBalance(afterFen);
    const sideMatDiff =
      color === "w"
        ? (matAfter.w - matAfter.b) - (matBefore.w - matBefore.b)
        : (matAfter.b - matAfter.w) - (matBefore.b - matBefore.w);

    // Brilliant (!!): Sacrifices material (>=2 pawns net) while staying top choice & competitive
    if (deltaEp <= 0.02 && sideMatDiff <= -2 && epAfter >= 0.45) {
      return {
        label: "Brilliant",
        badge: "!!",
        cls: "cls-brilliant",
        colorHex: "#26c2a3",
        deltaEp,
        text: `Brilliant sacrifice! ${san} gives up material to create an overwhelming attack.`
      };
    }

    // Great (!): Only move that preserves/wins the advantage
    if ((uci === bestMoveUci || deltaEp <= 0.005) && gapToSecond >= 0.16) {
      return {
        label: "Great",
        badge: "!",
        cls: "cls-great",
        colorHex: "#5c8bb0",
        deltaEp,
        text: `Great move! ${san} was the only move to keep control of the position.`
      };
    }

    // Best (★)
    if (uci === bestMoveUci || deltaEp <= 0.005) {
      return {
        label: "Best",
        badge: "★",
        cls: "cls-best",
        colorHex: "#96bc4b",
        deltaEp,
        text: `${san} is the engine's top choice in this position.`
      };
    }

    // Excellent (👍)
    if (deltaEp <= 0.025) {
      return {
        label: "Excellent",
        badge: "👍",
        cls: "cls-excellent",
        colorHex: "#96bc4b",
        deltaEp,
        text: `${san} is very strong—virtually equal to the best continuation (${formatUciShort(bestMoveUci)}).`
      };
    }

    // Good (✓)
    if (deltaEp <= 0.055) {
      return {
        label: "Good",
        badge: "✓",
        cls: "cls-good",
        colorHex: "#95af8a",
        deltaEp,
        text: `${san} is a solid move, though ${formatUciShort(bestMoveUci)} was slightly more accurate.`
      };
    }

    // Miss (✕): Opponent just blundered and player missed the punishment
    if (prevOppDeltaEp >= 0.20 && deltaEp >= 0.10) {
      return {
        label: "Miss",
        badge: "✕",
        cls: "cls-miss",
        colorHex: "#ff7769",
        deltaEp,
        text: `Missed win! Your opponent gave you an opening, and ${formatUciShort(bestMoveUci)} would have capitalized.`
      };
    }

    // Inaccuracy (?!)
    if (deltaEp <= 0.105) {
      return {
        label: "Inaccuracy",
        badge: "?!",
        cls: "cls-inaccuracy",
        colorHex: "#f7c631",
        deltaEp,
        text: `${san} is a slight inaccuracy. Playing ${formatUciShort(bestMoveUci)} kept stronger pressure.`
      };
    }

    // Mistake (?)
    if (deltaEp <= 0.20) {
      return {
        label: "Mistake",
        badge: "?",
        cls: "cls-mistake",
        colorHex: "#e58f2a",
        deltaEp,
        text: `${san} is a mistake that lets your opponent back into the game. ${formatUciShort(bestMoveUci)} was much better.`
      };
    }

    // Blunder (??)
    return {
      label: "Blunder",
      badge: "??",
      cls: "cls-blunder",
      colorHex: "#ca3431",
      deltaEp,
      text: `Blunder! ${san} severely hurts your position. Best was ${formatUciShort(bestMoveUci)}.`
    };
  }

  function moveAccuracy(deltaEp) {
    const raw = 103.1668 * Math.exp(-4.354 * deltaEp) - 3.1669;
    return Math.max(0, Math.min(100, raw));
  }

  function formatUciShort(uci) {
    if (!uci || uci.length < 4) return "the top engine move";
    return `${uci.slice(0, 2)}→${uci.slice(2, 4)}`;
  }

  // =========================================================
  // STOCKFISH WORKER (COACH + MULTI-LEVEL BOT ENGINE)
  // =========================================================

  function initStockfish() {
    if (stockfishWorker) return;
    try {
      stockfishWorker = new Worker("./stockfish/stockfish-nnue-16-single.js");
      stockfishWorker.onmessage = (event) => {
        const line = String(event.data || "");

        if (line === "uciok") {
          stockfishWorker.postMessage("setoption name Threads value 1");
          stockfishWorker.postMessage("setoption name Hash value 128");
          stockfishWorker.postMessage("isready");
          return;
        }
        if (line === "readyok") {
          stockfishReady = true;
          if (mode === "coach") {
            evaluatePlayerTurnForCoach();
          }
          return;
        }
        if (!engineTask) return;

        if (line.startsWith("info ") && line.includes(" pv ")) {
          const pvMatch = line.match(/\bmultipv (\d+)/);
          const pvIdx = pvMatch ? Number(pvMatch[1]) : 1;
          const cpMatch = line.match(/\bscore cp (-?\d+)/);
          const mateMatch = line.match(/\bscore mate (-?\d+)/);
          const movesMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/);

          let cp = 0;
          if (cpMatch) cp = Number(cpMatch[1]);
          else if (mateMatch) cp = Number(mateMatch[1]) > 0 ? 1400 : -1400;

          if (movesMatch) {
            engineTask.lines[pvIdx] = {
              uci: movesMatch[1],
              cp
            };
          }
        }

        if (line.startsWith("bestmove ")) {
          const fallbackMove = line.split(/\s+/)[1];
          const completed = engineTask;
          engineTask = null;
          completed.onDone(completed.lines, fallbackMove);
        }
      };

      stockfishWorker.onerror = (err) => {
        console.error("Stockfish error:", err);
        stockfishReady = false;
        computerBusy = false;
        setStatus("Engine failed to load. Check ./stockfish/ files.");
      };

      stockfishWorker.postMessage("uci");
    } catch (err) {
      console.error("Worker init failed:", err);
    }
  }

  function runEngineQuery({ fen, depth, multiPV, skill = 20, limitElo = null, moveTimeMs = null, onDone }) {
    if (!stockfishWorker || !stockfishReady) return;
    // Callers queue searches until the previous engineTask finishes. Do not send
    // an unconditional "stop": Stockfish can answer with bestmove (none) when
    // there is no active search, which would silently cancel the assistant reply.
    engineTask = { fen, lines: {}, onDone };

    stockfishWorker.postMessage(`setoption name MultiPV value ${multiPV}`);
    if (limitElo !== null && limitElo !== undefined) {
      stockfishWorker.postMessage("setoption name UCI_LimitStrength value true");
      stockfishWorker.postMessage(`setoption name UCI_Elo value ${Math.max(1320, Math.min(3190, limitElo))}`);
    } else {
      stockfishWorker.postMessage("setoption name UCI_LimitStrength value false");
      stockfishWorker.postMessage(`setoption name Skill Level value ${skill}`);
    }
    stockfishWorker.postMessage(`position fen ${fen}`);
    stockfishWorker.postMessage(moveTimeMs ? `go movetime ${Math.max(100, Math.min(5000, moveTimeMs))}` : `go depth ${depth}`);
  }

  function evaluatePlayerTurnForCoach() {
    if (mode !== "coach" || gameOver || reviewModeActive || game.turn() !== "w") return;
    const fen = game.fen();
    runEngineQuery({
      fen,
      depth: 11,
      multiPV: 2,
      skill: 20,
      onDone: (lines, fallback) => {
        if (game.fen() !== fen) return;
        const top = lines[1]?.uci || fallback;
        liveHintMove = top && top !== "(none)" ? top : null;
        preMoveEval = {
          fen,
          bestMove: liveHintMove,
          bestCp: lines[1]?.cp ?? 0,
          secondCp: lines[2]?.cp ?? (lines[1]?.cp ?? 0)
        };
      }
    });
  }

  function requestBotOrCoachMove() {
    if (gameOver || !["coach", "computer", "assistant", "live-analysis"].includes(mode)) {
      computerBusy = false;
      return;
    }
    const engineTurn = (mode === "computer" || mode === "assistant" || mode === "live-analysis")
      ? game.turn() === engineColor
      : game.turn() === "b";
    if (!engineTurn) {
      computerBusy = false;
      return;
    }
    // A previous analysis/search must finish before this worker receives another position.
    if (engineTask) {
      window.setTimeout(requestBotOrCoachMove, 80);
      return;
    }

    const generation = engineGeneration;
    const coach = COACHES[activeCoachKey];
    const fen = game.fen();
    if (!stockfishReady) {
      setStatus("Loading Stockfish engine…");
      window.setTimeout(requestBotOrCoachMove, 150);
      return;
    }

    const isFullStrength = mode === "computer";
    const isLiveAnalysis = mode === "live-analysis";
    const engineRemainingSeconds = engineColor === "w" ? whiteTime : blackTime;
    // Live Assistant and Live Analysis prioritise a responsive move; regular Bot mode budgets from its clock.
    const engineMoveTimeMs = mode === "assistant" ? 650 : isLiveAnalysis
      ? Math.max(350, Math.min(1400, 350 + liveAnalysisElo * 0.45))
      : Math.max(250, Math.min(5000, Math.floor(engineRemainingSeconds * 1000 * 0.004 + clockIncrement * 700)));
    // Stockfish 16 UCI_Elo starts at 1320; use Skill Level below that range.
    const liveSkill = Math.max(0, Math.min(20, Math.round((liveAnalysisElo - 300) / 1000 * 20)));
    runEngineQuery({
      fen,
      depth: isFullStrength ? 30 : isLiveAnalysis ? (liveAnalysisElo <= 700 ? 7 : liveAnalysisElo <= 1200 ? 9 : 12) : coach.depth,
      multiPV: isFullStrength ? 1 : isLiveAnalysis ? (liveAnalysisElo <= 1200 ? 4 : 3) : coach.multiPV,
      skill: isLiveAnalysis ? liveSkill : 20,
      limitElo: isLiveAnalysis && liveAnalysisElo >= 1320 ? liveAnalysisElo : isFullStrength ? null : (coach.limitStrength ? coach.elo : null),
      moveTimeMs: isFullStrength || isLiveAnalysis ? engineMoveTimeMs : null,
      onDone: (lines, fallback) => {
        if (generation !== engineGeneration || game.fen() !== fen || gameOver) {
          computerBusy = false;
          return;
        }

        // Full-strength mode chooses Stockfish's principal variation after a longer search.
        // Its normal search evaluates opponent replies and further continuations.
        // Coach mode retains its intentionally varied lower-strength behaviour.
        let chosen = lines[1]?.uci || fallback;
        if (isLiveAnalysis) {
          const candidates = Object.keys(lines)
            .sort((a, b) => Number(a) - Number(b))
            .map((k) => lines[k])
            .filter((entry) => entry?.uci);
          if (candidates.length > 1) {
            // Keep the opponent focused on strong continuations at every level.
            // Lower ratings still use Stockfish's strength limit, while higher ratings
            // increasingly favour the principal variation instead of random alternatives.
            const topWeight = liveAnalysisElo <= 500 ? 0.50
              : liveAnalysisElo <= 800 ? 0.60
              : liveAnalysisElo <= 1100 ? 0.70
              : liveAnalysisElo <= 1400 ? 0.80
              : liveAnalysisElo <= 1700 ? 0.90 : 0.97;
            const remaining = 1 - topWeight;
            const weights = candidates.map((_, i) => i === 0 ? topWeight : remaining / (candidates.length - 1));
            let roll = Math.random();
            for (let i = 0; i < candidates.length; i++) {
              roll -= weights[i];
              if (roll <= 0) { chosen = candidates[i].uci; break; }
            }
          }
        } else if (!isFullStrength && !solidPlayMode) {
          const candidates = Object.keys(lines)
            .sort((a, b) => Number(a) - Number(b))
            .map((k) => lines[k].uci)
            .filter(Boolean);
          if (candidates.length) {
            const r = Math.random();
            let cumulative = 0;
            chosen = candidates[0];
            for (let i = 0; i < candidates.length; i++) {
              cumulative += coach.pickWeights[i] || 0;
              if (r <= cumulative) { chosen = candidates[i]; break; }
            }
          }
        } else if (!isFullStrength) {
          // Solid Play is for games against this site's training bot only.
          // Keep the strongest line from the current coach search; never touch Live Assistant.
          chosen = lines[1]?.uci || fallback;
        }

        if (!chosen || chosen === "(none)") {
          computerBusy = false;
          return;
        }
        const from = chosen.slice(0, 2);
        const to = chosen.slice(2, 4);
        const promotion = chosen[4] || "q";
        computerBusy = false;
        if (mode === "assistant" || isLiveAnalysis) {
          const detail = game.moves({ verbose: true }).find(m => m.from === from && m.to === to && (m.promotion || "") === (chosen[4] || ""));
          const notation = detail?.san || (from + "-" + to);
          const applied = makeMove(from, to, promotion);
          if (!applied) {
            computerBusy = false;
            setStatus("Stockfish returned an illegal move. Please start a new game and check the engine files.");
          } else if (isLiveAnalysis) {
            setStatus(`Live Analysis · Stockfish ${liveAnalysisElo} Elo played ${notation}. Your move.`);
          } else {
            setStatus("Stockfish played " + notation + ". Enter your friend's next move on this board.");
          }
          return;
        }
        makeMove(from, to, promotion);
      }
    });
  }

  function updateCoachBanner(speech, badgeText = null, badgeCls = "") {
    const coach = COACHES[activeCoachKey];
    if ($("coach-banner")) {
      $("coach-banner").classList.toggle("hidden", mode !== "coach" && !reviewModeActive);
    }
    if ($("coach-banner-avatar")) $("coach-banner-avatar").textContent = coach.icon;
    if ($("coach-banner-name")) {
      $("coach-banner-name").textContent = reviewModeActive
        ? `${coach.name} · Game Review`
        : `${coach.name} · ${coach.elo} Elo`;
    }
    if ($("coach-speech") && speech) $("coach-speech").textContent = speech;

    const tag = $("coach-move-tag");
    if (tag) {
      if (badgeText) {
        tag.textContent = badgeText;
        tag.className = `coach-tag ${badgeCls}`;
        tag.classList.remove("hidden");
      } else {
        tag.classList.add("hidden");
      }
    }
  }

  function generateLiveCoachFeedback(move, beforeFen, afterFen) {
    if (mode !== "coach") return;
    const uci = `${move.from}${move.to}${move.promotion || ""}`;
    const savedPre = preMoveEval && preMoveEval.fen === beforeFen ? preMoveEval : null;

    // Evaluate position after player's move (from Black's perspective, negate for White)
    runEngineQuery({
      fen: afterFen,
      depth: 10,
      multiPV: 1,
      skill: 20,
      onDone: (lines) => {
        const blackCp = lines[1]?.cp ?? 0;
        const afterCpWhite = -blackCp;
        const bestCpWhite = savedPre ? savedPre.bestCp : afterCpWhite;
        const secondCpWhite = savedPre ? savedPre.secondCp : bestCpWhite;
        const bestUci = savedPre?.bestMove || uci;

        const verdict = classifyMove({
          plyIndex: game.history().length - 1,
          san: move.san,
          uci,
          color: "w",
          beforeFen,
          afterFen,
          bestMoveUci: bestUci,
          bestCpSide: bestCpWhite,
          secondCpSide: secondCpWhite,
          afterCpSide: afterCpWhite,
          prevOppDeltaEp: 0
        });

        updateCoachBanner(verdict.text, `${verdict.label} ${verdict.badge}`, verdict.cls);

        const isError = ["Inaccuracy", "Mistake", "Blunder"].includes(verdict.label);
        $("coach-retry-btn")?.classList.toggle("hidden", !isError);

        if (isError && bestUci && bestUci !== uci) {
          drawBoardArrows([{ from: bestUci.slice(0, 2), to: bestUci.slice(2, 4), color: "#26c2a3" }]);
        }

        // Now trigger coach reply move
        if (!gameOver && game.turn() === "b") {
          computerBusy = true;
          setStatus(`${COACHES[activeCoachKey].name} is thinking…`);
          window.setTimeout(requestBotOrCoachMove, 350);
        }
      }
    });
  }

  // =========================================================
  // SVG BOARD OVERLAY (ARROWS & MOVE CLASSIFICATION BADGES)
  // =========================================================

  function squareCenterPercent(sq) {
    const file = "abcdefgh".indexOf(sq[0]);
    const rank = Number(sq[1]) - 1; // 0..7 from bottom
    const col = flipped ? 7 - file : file;
    const row = flipped ? rank : 7 - rank;
    return {
      x: (col + 0.5) * 100,
      y: (row + 0.5) * 100
    };
  }

  function clearBoardOverlay() {
    const svg = $("board-overlay");
    if (svg) svg.innerHTML = "";
  }

  function drawBoardArrows(arrows = [], badge = null) {
    const svg = $("board-overlay");
    if (!svg) return;
    let html = "";

    arrows.forEach((arr) => {
      if (!arr.from || !arr.to || arr.from === arr.to) return;
      const start = squareCenterPercent(arr.from);
      const end = squareCenterPercent(arr.to);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) return;

      const ux = dx / len;
      const uy = dy / len;
      const shaftEndX = end.x - ux * 26;
      const shaftEndY = end.y - uy * 26;
      const perpX = -uy;
      const perpY = ux;

      const p1x = end.x - ux * 32 + perpX * 16;
      const p1y = end.y - uy * 32 + perpY * 16;
      const p2x = end.x - ux * 32 - perpX * 16;
      const p2y = end.y - uy * 32 - perpY * 16;

      html += `
        <line x1="${start.x}" y1="${start.y}" x2="${shaftEndX}" y2="${shaftEndY}"
              stroke="${arr.color}" stroke-width="14" stroke-linecap="round" opacity="0.82" />
        <polygon points="${end.x},${end.y} ${p1x},${p1y} ${p2x},${p2y}"
                 fill="${arr.color}" opacity="0.92" />
      `;
    });

    if (badge && badge.square) {
      const center = squareCenterPercent(badge.square);
      const bx = Math.min(776, center.x + 32);
      const by = Math.max(24, center.y - 32);
      html += `
        <circle cx="${bx}" cy="${by}" r="18" fill="${badge.colorHex}" stroke="#101820" stroke-width="3" />
        <text x="${bx}" y="${by + 5}" text-anchor="middle" fill="#ffffff"
              font-family="DM Sans, sans-serif" font-weight="800" font-size="15">${badge.symbol}</text>
      `;
    }

    svg.innerHTML = html;
  }

  // =========================================================
  // STATS, CLOCKS & BOARD RENDERING
  // =========================================================

  const readStats = () => {
    try {
      return JSON.parse(localStorage.getItem("chessArenaStats") || '{"games":0,"wins":0,"draws":0,"streak":0,"losses":0}');
    } catch (_) {
      return { games: 0, wins: 0, draws: 0, streak: 0, losses: 0 };
    }
  };
  let stats = readStats();

  function saveStats() {
    localStorage.setItem("chessArenaStats", JSON.stringify(stats));
    updateStats();
  }

  function updateStats() {
    const values = {
      "stat-games": stats.games,
      "stat-wins": stats.wins,
      "stat-draws": stats.draws,
      "stat-streak": stats.streak,
      "profile-games": stats.games,
      "profile-wins": stats.wins,
      "profile-draws": stats.draws,
      "profile-losses": stats.losses
    };
    Object.entries(values).forEach(([id, value]) => {
      if ($(id)) $(id).textContent = value;
    });
  }

  function setStatus(message) {
    if ($("game-status")) $("game-status").textContent = message;
  }

  function formatTime(seconds) {
    const safe = Math.max(0, seconds);
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
  }

  function updateClocks() {
    if ($("white-clock")) $("white-clock").textContent = formatTime(whiteTime);
    if ($("black-clock")) $("black-clock").textContent = formatTime(blackTime);
    $("white-clock")?.classList.toggle("active-clock", clockRunning && game.turn() === "w");
    $("black-clock")?.classList.toggle("active-clock", clockRunning && game.turn() === "b");
  }

  function stopClock() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
    clockRunning = false;
    updateClocks();
  }

  function startClock() {
    if (clockTimer || gameOver) return;
    clockRunning = true;
    clockTimer = setInterval(() => {
      if (gameOver) return stopClock();
      if (game.turn() === "w") whiteTime--;
      else blackTime--;
      updateClocks();
      if (whiteTime <= 0 || blackTime <= 0) {
        stopClock();
        finishGame(whiteTime <= 0 ? "Black wins on time." : "White wins on time.", whiteTime <= 0 ? "b" : "w");
      }
    }, 1000);
    updateClocks();
  }

  function squareName(row, col) {
    return "abcdefgh"[col] + (8 - row);
  }

  function renderBoard(customChess = game, customLastMove = null) {
    const board = $("chessboard");
    if (!board) return;
    board.innerHTML = "";
    const position = customChess.board();
    const lastMove =
      customLastMove ||
      (preferences.lastMove ? customChess.history({ verbose: true }).slice(-1)[0] : null);

    for (let displayRow = 0; displayRow < 8; displayRow++) {
      for (let displayCol = 0; displayCol < 8; displayCol++) {
        const row = flipped ? 7 - displayRow : displayRow;
        const col = flipped ? 7 - displayCol : displayCol;
        const square = document.createElement("button");
        const name = squareName(row, col);
        const piece = position[row][col];
        square.type = "button";
        square.className = `square ${(row + col) % 2 ? "dark" : "light"}`;
        square.dataset.square = name;
        square.setAttribute("role", "gridcell");
        square.setAttribute("aria-label", `${name}${piece ? " " + (piece.color === "w" ? "white " : "black ") + piece.type : ""}`);

        if (piece) {
          const span = document.createElement("span");
          span.className = `piece ${piece.color === "w" ? "white-piece" : "black-piece"}`;
          const pieceCode = piece.color + piece.type.toUpperCase();
          span.innerHTML = `<img src="https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/cburnett/${pieceCode}.svg" alt="${piece.type}">`;
          square.appendChild(span);
        }

        if (!reviewModeActive && selected === name) square.classList.add("selected");
        if (!reviewModeActive && preferences.legal && legalTargets.includes(name)) square.classList.add("legal-target");
        if (lastMove && (lastMove.from === name || lastMove.to === name)) square.classList.add("last-move");

        if (preferences.coordinates && (displayCol === 0 || displayRow === 7)) {
          const coord = document.createElement("span");
          coord.className = "coord";
          coord.textContent =
            displayRow === 7
              ? flipped ? "hgfedcba"[displayCol] : "abcdefgh"[displayCol]
              : displayCol === 0 ? String(flipped ? displayRow + 1 : 8 - displayRow) : "";
          square.appendChild(coord);
        }

        if (preferences.highlightCheck && customChess.in_check() && piece?.type === "k" && piece.color === customChess.turn()) {
          square.classList.add("in-check");
        }

        square.addEventListener("click", () => onSquareClick(name));
        board.appendChild(square);
      }
    }
    if (customChess === game && window.chessArenaDesktop?.publishPosition) {
      window.chessArenaDesktop.publishPosition(customChess.fen());
    }
  }

  function renderMoves() {
    const list = $("move-list");
    if (!list) return;
    const moves = game.history();
    $("move-count").textContent = `${moves.length} ${moves.length === 1 ? "move" : "moves"}`;
    if (!moves.length) {
      list.innerHTML = '<div class="empty-moves">Your moves will appear here.</div>';
      return;
    }
    list.innerHTML = "";
    for (let i = 0; i < moves.length; i += 2) {
      const row = document.createElement("div");
      row.className = "move-row";
      const number = document.createElement("span");
      number.textContent = `${Math.floor(i / 2) + 1}.`;
      const white = document.createElement("span");
      white.textContent = moves[i];
      const black = document.createElement("span");
      black.textContent = moves[i + 1] || "";
      row.append(number, white, black);
      list.appendChild(row);
    }
    list.scrollTop = list.scrollHeight;
  }

  function openPromotionChooser(from, to) {
    pendingPromotion = { from, to };
    const modal = $("promotion-modal");
    const options = $("promotion-options");
    if (!modal || !options) {
      pendingPromotion = null;
      return;
    }

    options.replaceChildren();
    const color = game.turn();
    const choices = [
      ["q", "Queen", "♕", "♛"],
      ["r", "Rook", "♖", "♜"],
      ["b", "Bishop", "♗", "♝"],
      ["n", "Knight", "♘", "♞"]
    ];

    choices.forEach(([piece, name, whiteGlyph, blackGlyph]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "promotion-choice";
      const icon = document.createElement("span");
      icon.className = "promotion-piece-icon";
      icon.textContent = color === "w" ? whiteGlyph : blackGlyph;
      const label = document.createElement("span");
      label.className = "promotion-piece-name";
      label.textContent = name;
      button.append(icon, label);
      button.addEventListener("click", () => {
        const pending = pendingPromotion;
        pendingPromotion = null;
        modal.classList.add("hidden");
        if (pending) makeMove(pending.from, pending.to, piece);
      });
      options.appendChild(button);
    });

    modal.classList.remove("hidden");
  }

  function onSquareClick(square) {
    if (reviewModeActive) return;
    if (gameOver || computerBusy || pendingPromotion || ((mode === "computer" || mode === "assistant" || mode === "live-analysis") && game.turn() === engineColor) || (mode === "coach" && game.turn() === "b")) return;

    const piece = game.get(square);

    if (selected && legalTargets.includes(square)) {
      const movingPiece = game.get(selected);
      if (movingPiece?.type === "p" && (square[1] === "8" || square[1] === "1")) {
        openPromotionChooser(selected, square);
        return;
      }
      makeMove(selected, square);
      return;
    }

    if (piece && piece.color === game.turn()) {
      selected = square;
      legalTargets = game.moves({ square, verbose: true }).map((m) => m.to);
    } else {
      selected = null;
      legalTargets = [];
    }

    renderBoard();
  }

  function playMoveSound(move) {
    if (!preferences.sound) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = move?.captured ? 240 : move?.san?.includes("+") || move?.san?.includes("#") ? 660 : 420;
      gain.gain.setValueAtTime(0.055, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.09);
      oscillator.onended = () => ctx.close();
    } catch (_) {}
  }

  function makeMove(from, to, promotion = "q") {
    const beforeFen = game.fen();
    const movingColor = game.turn();

    // Save snapshot so user can retry this exact turn in Coach Mode
    if (mode === "coach" && movingColor === "w") {
      lastPlayerSnapshot = {
        fen: beforeFen,
        speech: $("coach-speech")?.textContent || COACHES[activeCoachKey].intro
      };
    }

    let move;
    try {
      move = game.move({ from, to, promotion });
    } catch (_) {
      move = null;
    }
    if (!move) return false;

    // Chess.com-style increment: add the selected bonus after each completed move.
    if (movingColor === "w") whiteTime += clockIncrement;
    else blackTime += clockIncrement;

    const afterFen = game.fen();
    clearBoardOverlay();
    liveHintMove = null;
    pendingPromotion = null;
    $("promotion-modal")?.classList.add("hidden");
    playMoveSound(move);
    selected = null;
    legalTargets = [];
    if (mode !== "assistant" && !clockRunning) startClock();
    renderBoard();
    renderMoves();
    updatePlayerLabels();

    if (game.game_over()) {
      const winner = game.in_checkmate() ? (game.turn() === "w" ? "b" : "w") : null;
      finishGame(
        game.in_checkmate()
          ? `${winner === "w" ? "White" : "Black"} wins by checkmate!`
          : game.in_stalemate()
          ? "Draw by stalemate."
          : "Game drawn.",
        winner
      );
      return;
    }

    setStatus(game.in_check() ? "Check! Protect your king." : `${game.turn() === "w" ? "White" : "Black"} to move.`);

    if (mode === "coach" && movingColor === "w") {
      generateLiveCoachFeedback(move, beforeFen, afterFen);
      return;
    }

    if (((mode === "computer" || mode === "assistant" || mode === "live-analysis") && game.turn() === engineColor) || (mode === "coach" && game.turn() === "b")) {
      computerBusy = true;
      setStatus(mode === "assistant" ? "Stockfish is calculating a reply…" : mode === "live-analysis" ? `Stockfish ${liveAnalysisElo} Elo is calculating…` : mode === "computer" ? "Stockfish is calculating…" : `${COACHES[activeCoachKey].name} is thinking…`);
      window.setTimeout(requestBotOrCoachMove, mode === "computer" || mode === "assistant" || mode === "live-analysis" ? 10 : 350);
    } else if (mode === "coach" && game.turn() === "w") {
      evaluatePlayerTurnForCoach();
    }
    return true;
  }

  function updatePlayerLabels() {
    const coach = COACHES[activeCoachKey];
    const humanColor = (mode === "computer" || mode === "assistant" || mode === "live-analysis") ? (engineColor === "w" ? "b" : "w") : "w";
    if ($("player-name")) $("player-name").textContent = mode === "local" ? "White" : mode === "assistant" ? "You · enter friend moves" : "You";
    if ($("player-sub")) $("player-sub").textContent = (mode === "computer" || mode === "assistant" || mode === "live-analysis") ? (humanColor === "w" ? "White pieces" : "Black pieces") : "White pieces";

    if (mode === "live-analysis") {
      if ($("opponent-avatar")) $("opponent-avatar").textContent = "♞";
      if ($("opponent-name")) $("opponent-name").textContent = `Stockfish · ${liveAnalysisElo} Elo`;
      if ($("opponent-sub")) $("opponent-sub").textContent = "Live Analysis · varied engine play";
    } else if (mode === "assistant") {
      if ($("opponent-avatar")) $("opponent-avatar").textContent = "♞";
      if ($("opponent-name")) $("opponent-name").textContent = "Stockfish 16 · Live Assistant";
      if ($("opponent-sub")) $("opponent-sub").textContent = (engineColor === "w" ? "White" : "Black") + " · suggests your replies";
    } else if (mode === "computer") {
      if ($("opponent-avatar")) $("opponent-avatar").textContent = "♞";
      if ($("opponent-name")) $("opponent-name").textContent = "Stockfish 16 · Full strength";
      if ($("opponent-sub")) $("opponent-sub").textContent = engineColor === "w" ? "White pieces · moves first" : "Black pieces · replies after you";
    } else if (mode === "coach") {
      if ($("opponent-avatar")) $("opponent-avatar").textContent = coach.icon;
      if ($("opponent-name")) $("opponent-name").textContent = `${coach.name} (${coach.elo})`;
      if ($("opponent-sub")) $("opponent-sub").textContent = coach.title;
    } else {
      if ($("opponent-avatar")) $("opponent-avatar").textContent = "♟";
      if ($("opponent-name")) $("opponent-name").textContent = mode === "online" ? "Online Opponent" : "Black";
      if ($("opponent-sub")) $("opponent-sub").textContent = "Black pieces";
    }
  }

  function finishGame(message, winnerColor) {
    if (gameOver) return;
    gameOver = true;
    computerBusy = false;
    stopClock();
    stats.games++;
    if (!winnerColor) {
      stats.draws++;
      stats.streak = 0;
    } else if (winnerColor === "w") {
      stats.wins++;
      stats.streak++;
    } else {
      stats.losses++;
      stats.streak = 0;
    }
    saveStats();
    let resultStatus = message;
    if (mode === "live-analysis" && liveAdaptiveEnabled) {
      const userScore = !winnerColor ? 0.5 : winnerColor === (engineColor === "w" ? "b" : "w") ? 1 : 0;
      liveAdaptiveResults.push(userScore);
      if (liveAdaptiveResults.length > 6) liveAdaptiveResults.shift();
      localStorage.setItem("chessArenaLiveResults", JSON.stringify(liveAdaptiveResults));
      if (liveAdaptiveResults.length === 6) {
        const score = liveAdaptiveResults.reduce((sum, value) => sum + value, 0);
        if (score < 4) liveAnalysisElo = Math.max(300, liveAnalysisElo - 100);
        else if (score > 4) liveAnalysisElo = Math.min(1900, liveAnalysisElo + 100);
        liveAdaptiveResults = liveAdaptiveResults.slice(3);
        localStorage.setItem("chessArenaLiveResults", JSON.stringify(liveAdaptiveResults));
        const selector = $("live-analysis-elo");
        if (selector) selector.value = String(liveAnalysisElo);
        if ($("live-analysis-elo-label")) $("live-analysis-elo-label").textContent = `${liveAnalysisElo} Elo`;
        updatePlayerLabels();
        resultStatus = `Adaptive Friendly: last six score ${score}/6. Next opponent set to approximately ${liveAnalysisElo} Elo.`;
      }
    }
    setStatus(resultStatus);
    if (mode === "coach") {
      updateCoachBanner(`${message} Click "Game Review" to inspect every move and see your accuracy score.`);
    }
    if ($("result-title")) $("result-title").textContent = winnerColor ? `${winnerColor === "w" ? "White" : "Black"} wins!` : "It's a draw!";
    if ($("result-description")) $("result-description").textContent = message;
    $("result-modal")?.classList.remove("hidden");
  }

  // =========================================================
  // CHESS.COM-STYLE GAME REVIEW ENGINE & INTERACTIVE SCRUBBER
  // =========================================================

  function reviewGame() {
    const sans = game.history();
    if (!sans.length) {
      $("review-panel")?.classList.remove("hidden");
      $("review-summary").textContent = "Play at least one move before requesting a Game Review.";
      return;
    }

    $("review-panel")?.classList.remove("hidden");
    $("review-accuracy-bar")?.classList.add("hidden");
    $("eval-graph-wrap")?.classList.add("hidden");
    $("review-badges-summary")?.classList.add("hidden");
    $("review-nav-controls")?.classList.add("hidden");
    $("review-results").replaceChildren();
    $("review-summary").textContent = "Analyzing every position with MultiPV Stockfish…";
    $("review-progress").textContent = `0 / ${sans.length}`;

    try {
      if (reviewWorker) reviewWorker.terminate();
      reviewWorker = new Worker("./stockfish/stockfish-nnue-16-single.js");
    } catch (_) {
      $("review-summary").textContent = "Could not start Stockfish worker.";
      return;
    }

    const replay = new Chess();
    reviewQueue = [];
    reviewRows = [];
    const verbose = game.history({ verbose: true });

    sans.forEach((san, index) => {
      const beforeFen = replay.fen();
      const move = verbose[index];
      replay.move(san);
      reviewQueue.push({
        beforeFen,
        afterFen: replay.fen(),
        san,
        move,
        index
      });
    });

    reviewCurrent = null;
    reviewWorker.onmessage = (event) => {
      const line = String(event.data || "");
      if (line === "uciok") {
        reviewWorker.postMessage("setoption name MultiPV value 2");
        reviewWorker.postMessage("isready");
        return;
      }
      if (line === "readyok") {
        analyseNextReviewPosition();
        return;
      }

      if (line.startsWith("info ") && line.includes(" pv ") && reviewCurrent) {
        const pvMatch = line.match(/\bmultipv (\d+)/);
        const pvIdx = pvMatch ? Number(pvMatch[1]) : 1;
        const cpMatch = line.match(/\bscore cp (-?\d+)/);
        const mateMatch = line.match(/\bscore mate (-?\d+)/);
        const moveMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/);

        let cp = 0;
        if (cpMatch) cp = Number(cpMatch[1]);
        else if (mateMatch) cp = Number(mateMatch[1]) > 0 ? 1400 : -1400;

        if (moveMatch) {
          reviewCurrent.lines[pvIdx] = { cp, uci: moveMatch[1] };
        }
      }

      if (line.startsWith("bestmove ") && reviewCurrent) {
        const fallback = line.split(/\s+/)[1] || "";
        const item = reviewCurrent.item;
        const bestLine = reviewCurrent.lines[1] || { cp: 0, uci: fallback };
        const secondLine = reviewCurrent.lines[2] || bestLine;

        if (reviewCurrent.phase === "before") {
          reviewCurrent.bestMoveUci = bestLine.uci || fallback;
          reviewCurrent.bestCpSide = bestLine.cp;
          reviewCurrent.secondCpSide = secondLine.cp;
          reviewCurrent.phase = "after";
          reviewCurrent.lines = {};
          reviewWorker.postMessage(`position fen ${item.afterFen}`);
          reviewWorker.postMessage("go depth 12");
          return;
        }

        // After move, Stockfish reports score for the opponent; negate for the mover
        const afterCpSide = -(bestLine.cp ?? 0);
        const whiteEvalCp = item.move.color === "w" ? afterCpSide : -afterCpSide;
        const prevRow = reviewRows[reviewRows.length - 1];
        const prevOppDeltaEp = prevRow ? prevRow.deltaEp : 0;

        const uci = `${item.move.from}${item.move.to}${item.move.promotion || ""}`;
        const verdict = classifyMove({
          plyIndex: item.index,
          san: item.san,
          uci,
          color: item.move.color,
          beforeFen: item.beforeFen,
          afterFen: item.afterFen,
          bestMoveUci: reviewCurrent.bestMoveUci,
          bestCpSide: reviewCurrent.bestCpSide,
          secondCpSide: reviewCurrent.secondCpSide,
          afterCpSide,
          prevOppDeltaEp
        });

        const acc = moveAccuracy(verdict.deltaEp);
        const rowObj = {
          index: item.index,
          san: item.san,
          uci,
          move: item.move,
          beforeFen: item.beforeFen,
          afterFen: item.afterFen,
          bestMoveUci: reviewCurrent.bestMoveUci,
          whiteEvalCp,
          accuracy: acc,
          ...verdict
        };
        reviewRows.push(rowObj);

        const rowEl = document.createElement("div");
        rowEl.className = "review-move";
        rowEl.dataset.ply = String(item.index);
        rowEl.innerHTML = `
          <span>${Math.floor(item.index / 2) + 1}${item.move.color === "w" ? "." : "..."}</span>
          <strong>${item.san}</strong>
          <span class="review-grade ${verdict.cls}">${verdict.badge} ${verdict.label}</span>
          <small class="review-best-move">${verdict.text}</small>
        `;
        rowEl.addEventListener("click", () => jumpToReviewPly(item.index));
        $("review-results").appendChild(rowEl);

        $("review-progress").textContent = `${reviewRows.length} / ${sans.length}`;
        reviewCurrent = null;
        analyseNextReviewPosition();
      }
    };

    reviewWorker.onerror = () => {
      $("review-summary").textContent = "Stockfish could not complete the review.";
      reviewWorker?.terminate();
      reviewWorker = null;
    };

    reviewWorker.postMessage("uci");
  }

  function analyseNextReviewPosition() {
    if (!reviewQueue.length) {
      reviewWorker?.terminate();
      reviewWorker = null;
      finalizeReviewReport();
      return;
    }
    reviewCurrent = {
      item: reviewQueue.shift(),
      phase: "before",
      lines: {},
      bestMoveUci: "",
      bestCpSide: 0,
      secondCpSide: 0
    };
    reviewWorker.postMessage(`position fen ${reviewCurrent.item.beforeFen}`);
    reviewWorker.postMessage("go depth 12");
  }

  function finalizeReviewReport() {
    const whiteMoves = reviewRows.filter((r) => r.move.color === "w");
    const blackMoves = reviewRows.filter((r) => r.move.color === "b");

    const avg = (arr) =>
      arr.length ? (arr.reduce((s, r) => s + r.accuracy, 0) / arr.length).toFixed(1) : "—";

    if ($("white-accuracy")) $("white-accuracy").textContent = `${avg(whiteMoves)}%`;
    if ($("black-accuracy")) $("black-accuracy").textContent = `${avg(blackMoves)}%`;
    $("review-accuracy-bar")?.classList.remove("hidden");

    const counts = {};
    reviewRows.forEach((r) => {
      counts[r.label] = (counts[r.label] || 0) + 1;
    });

    const badgesBox = $("review-badges-summary");
    if (badgesBox) {
      badgesBox.innerHTML = Object.entries(counts)
        .map(([label, count]) => {
          const sample = reviewRows.find((r) => r.label === label);
          return `<span class="summary-pill ${sample?.cls || ""}">${sample?.badge || ""} ${count} ${label}</span>`;
        })
        .join("");
      badgesBox.classList.remove("hidden");
    }

    drawEvalChart();
    $("eval-graph-wrap")?.classList.remove("hidden");
    $("review-nav-controls")?.classList.remove("hidden");
    $("review-progress").textContent = "Complete";
    $("review-summary").textContent = "Click any move or chart point to inspect arrows, eval swings, or retry a position.";

    reviewModeActive = true;
    jumpToReviewPly(reviewRows.length - 1);
  }

  function drawEvalChart() {
    const canvas = $("eval-chart");
    if (!canvas || !reviewRows.length) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const mid = h / 2;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#1b2430";
    ctx.fillRect(0, 0, w, h);

    // White advantage area
    ctx.beginPath();
    ctx.moveTo(0, mid);
    reviewRows.forEach((r, idx) => {
      const x = ((idx + 1) / reviewRows.length) * w;
      const winP = cpToWinProb(r.whiteEvalCp); // 0..1
      const y = h - winP * h;
      ctx.lineTo(x, y);
    });
    ctx.lineTo(w, mid);
    ctx.closePath();
    ctx.fillStyle = "#eef0d5";
    ctx.fill();

    // Center line
    ctx.strokeStyle = "#e2b85b66";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    // Active ply marker
    if (reviewIndex >= 0) {
      const markerX = ((reviewIndex + 1) / reviewRows.length) * w;
      ctx.strokeStyle = "#e2b85b";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(markerX, 0);
      ctx.lineTo(markerX, h);
      ctx.stroke();
    }
  }

  function jumpToReviewPly(idx) {
    if (!reviewRows.length) return;
    reviewModeActive = true;
    reviewIndex = Math.max(-1, Math.min(reviewRows.length - 1, idx));

    document.querySelectorAll(".review-move").forEach((el) => {
      el.classList.toggle("active-review-move", Number(el.dataset.ply) === reviewIndex);
    });

    if (reviewIndex === -1) {
      const startBoard = new Chess();
      renderBoard(startBoard, null);
      clearBoardOverlay();
      updateCoachBanner("Starting position. Step forward to inspect each move.");
      drawEvalChart();
      return;
    }

    const row = reviewRows[reviewIndex];
    const snapChess = new Chess(row.afterFen);
    renderBoard(snapChess, row.move);

    const arrows = [];
    const showBestArrow =
      ["Inaccuracy", "Mistake", "Miss", "Blunder"].includes(row.label) &&
      row.bestMoveUci &&
      row.bestMoveUci !== row.uci;

    if (showBestArrow) {
      arrows.push({
        from: row.bestMoveUci.slice(0, 2),
        to: row.bestMoveUci.slice(2, 4),
        color: "#26c2a3"
      });
    }

    drawBoardArrows(arrows, {
      square: row.move.to,
      symbol: row.badge,
      colorHex: row.colorHex
    });

    updateCoachBanner(
      `${Math.floor(row.index / 2) + 1}${row.move.color === "w" ? "." : "..."} ${row.san} — ${row.text}`,
      `${row.label} ${row.badge}`,
      row.cls
    );

    drawEvalChart();
  }

  function exitReviewMode() {
    reviewModeActive = false;
    reviewIndex = -1;
    clearBoardOverlay();
    renderBoard();
    updateCoachBanner(COACHES[activeCoachKey].intro);
  }

  // =========================================================
  // GAME LIFECYCLE & EVENT WIRING
  // =========================================================

  function newGame() {
    engineGeneration++;
    reviewModeActive = false;
    reviewIndex = -1;
    clearBoardOverlay();
    game.reset();
    selected = null;
    legalTargets = [];
    gameOver = false;
    computerBusy = false;
    liveHintMove = null;
    lastPlayerSnapshot = null;
    stopClock();

    const timeParts = String($("time-control")?.value || "600+0").split("+").map(Number);
    const baseSeconds = Number.isFinite(timeParts[0]) ? timeParts[0] : 600;
    clockIncrement = Number.isFinite(timeParts[1]) ? timeParts[1] : 0;
    whiteTime = baseSeconds;
    blackTime = baseSeconds;

    $("result-modal")?.classList.add("hidden");
    $("coach-retry-btn")?.classList.add("hidden");
    setStatus("Your turn. Make a move.");
    updateClocks();
    flipped = (mode === "computer" || mode === "assistant" || mode === "live-analysis") && engineColor === "w";
    updatePlayerLabels();
    updateCoachBanner(COACHES[activeCoachKey].intro);
    renderBoard();
    renderMoves();

    if (mode === "coach" && stockfishReady) {
      evaluatePlayerTurnForCoach();
    } else if ((mode === "computer" || mode === "assistant" || mode === "live-analysis") && engineColor === "w") {
      computerBusy = true;
      setStatus("Stockfish is making the opening move…");
      window.setTimeout(requestBotOrCoachMove, 80);
    }
  }

  function changeMode(nextMode) {
    mode = nextMode;
    document.querySelectorAll(".mode-card").forEach((card) =>
      card.classList.toggle("selected", card.dataset.mode === mode)
    );
    $("coach-selector-box")?.classList.toggle("hidden", mode !== "coach");
    $("engine-color-box")?.classList.toggle("hidden", mode !== "computer" && mode !== "assistant" && mode !== "live-analysis");
    $("live-analysis-rating-box")?.classList.toggle("hidden", mode !== "live-analysis");
    $("assistant-mode-help")?.classList.toggle("hidden", mode !== "assistant");
    $("online-controls")?.classList.toggle("hidden", mode !== "online");

    if (mode === "online") {
      setStatus("Online rooms need Supabase configuration. Coach, Bot, and Local modes are ready.");
      $("room-status").textContent = "Online multiplayer is not configured yet.";
    } else if (mode === "coach") {
      setStatus(`Playing with ${COACHES[activeCoachKey].name} (${COACHES[activeCoachKey].elo} Elo) · ${solidPlayMode ? "Solid Play" : "Varied practice"}.`);
    } else if (mode === "computer") {
      setStatus(`Stockfish 16 · Full strength · playing ${engineColor === "w" ? "White" : "Black"} · manages its clock.`);
    } else if (mode === "assistant") {
      setStatus("Live Assistant ready · enter your friend's moves; Stockfish will suggest replies.");
    } else if (mode === "live-analysis") {
      setStatus(`Live Analysis ready · Stockfish will play at an approximate ${liveAnalysisElo} Elo strength.`);
    } else {
      setStatus("Two players share this device.");
    }
    newGame();
  }

  function selectCoach(coachKey) {
    if (!COACHES[coachKey]) return;
    activeCoachKey = coachKey;
    const coach = COACHES[coachKey];

    document.querySelectorAll(".coach-option").forEach((btn) =>
      btn.classList.toggle("selected", btn.dataset.coach === coachKey)
    );
    if ($("selected-coach-elo")) $("selected-coach-elo").textContent = `${coach.elo} Elo`;

    updatePlayerLabels();
    updateCoachBanner(coach.intro);
    if (game.history().length === 0) {
      setStatus(`${coach.name} (${coach.elo} Elo) is ready. White moves first.`);
    }
  }

  function switchView(view) {
    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active-view"));
    $(`${view}-view`)?.classList.add("active-view");
    document.querySelectorAll(".nav-item").forEach((el) =>
      el.classList.toggle("active", el.dataset.view === view)
    );
  }

  // Wire UI Controls
  initSettings();
  document.querySelectorAll(".nav-item").forEach((btn) =>
    btn.addEventListener("click", () => switchView(btn.dataset.view))
  );
  document.querySelectorAll(".mode-card").forEach((btn) =>
    btn.addEventListener("click", () => changeMode(btn.dataset.mode))
  );
  document.querySelectorAll(".coach-option").forEach((btn) =>
    btn.addEventListener("click", () => selectCoach(btn.dataset.coach))
  );
  $("live-analysis-elo")?.addEventListener("change", (event) => {
    const requested = Number(event.target.value);
    if (!Number.isInteger(requested) || requested < 300 || requested > 1900 || requested % 100 !== 0) return;
    liveAnalysisElo = requested;
    if ($("live-analysis-elo-label")) $("live-analysis-elo-label").textContent = `${liveAnalysisElo} Elo`;
    updatePlayerLabels();
    if (mode === "live-analysis") {
      setStatus(`Live Analysis strength set to approximately ${liveAnalysisElo} Elo. Start a new game to apply it cleanly.`);
    }
  });
  if ($("live-adaptive-toggle")) $("live-adaptive-toggle").checked = liveAdaptiveEnabled;
  $("live-adaptive-toggle")?.addEventListener("change", (event) => {
    liveAdaptiveEnabled = !!event.target.checked;
    localStorage.setItem("chessArenaLiveAdaptive", String(liveAdaptiveEnabled));
    setStatus(liveAdaptiveEnabled
      ? "Adaptive Friendly enabled · rating adjusts every six Live Analysis games toward a 4/6 score."
      : "Adaptive Friendly disabled · selected Stockfish rating stays fixed.");
  });
  $("solid-play-toggle")?.addEventListener("change", (event) => {
    solidPlayMode = !!event.target.checked;
    if (mode === "coach") {
      setStatus(solidPlayMode
        ? "Solid Play enabled · the training bot will prefer its top-ranked move."
        : "Varied practice enabled · the training bot may choose from several candidate moves.");
    }
  });
  document.querySelectorAll("[data-engine-color]").forEach((btn) =>
    btn.addEventListener("click", () => {
      engineColor = btn.dataset.engineColor === "w" ? "w" : "b";
      document.querySelectorAll("[data-engine-color]").forEach((choice) => {
        const active = choice.dataset.engineColor === engineColor;
        choice.classList.toggle("selected", active);
        choice.setAttribute("aria-pressed", String(active));
      });
      if (mode === "computer" || mode === "assistant" || mode === "live-analysis") newGame();
    })
  );

  // Live Coach Hint & Retry Buttons
  $("coach-hint-btn")?.addEventListener("click", () => {
    if (gameOver || reviewModeActive || game.turn() !== "w") return;
    if (!liveHintMove) {
      updateCoachBanner("Calculating the best square for your pieces…");
      evaluatePlayerTurnForCoach();
      return;
    }
    const from = liveHintMove.slice(0, 2);
    const to = liveHintMove.slice(2, 4);
    drawBoardArrows([{ from, to, color: "#96bc4b" }]);
    updateCoachBanner(`Hint: Look closely at moving from ${from} to ${to}.`, "Hint 💡", "cls-best");
  });

  $("coach-retry-btn")?.addEventListener("click", () => {
    if (!lastPlayerSnapshot || computerBusy) return;
    game.load(lastPlayerSnapshot.fen);
    gameOver = false;
    selected = null;
    legalTargets = [];
    clearBoardOverlay();
    $("coach-retry-btn")?.classList.add("hidden");
    renderBoard();
    renderMoves();
    updateCoachBanner("Try again! Look for a safer or more active move.");
    evaluatePlayerTurnForCoach();
  });

  // Review Controls
  $("review-game")?.addEventListener("click", reviewGame);
  $("rev-prev")?.addEventListener("click", () => jumpToReviewPly(reviewIndex - 1));
  $("rev-next")?.addEventListener("click", () => jumpToReviewPly(reviewIndex + 1));
  $("rev-exit")?.addEventListener("click", exitReviewMode);

  $("rev-key-moment")?.addEventListener("click", () => {
    if (!reviewRows.length) return;
    const keyLabels = ["Brilliant", "Great", "Mistake", "Miss", "Blunder"];
    for (let offset = 1; offset <= reviewRows.length; offset++) {
      const candidate = (reviewIndex + offset) % reviewRows.length;
      if (keyLabels.includes(reviewRows[candidate].label)) {
        jumpToReviewPly(candidate);
        return;
      }
    }
    setStatus("No major blunders or brilliant moves found!");
  });

  $("rev-retry-pos")?.addEventListener("click", () => {
    if (reviewIndex < 0 || !reviewRows[reviewIndex]) return;
    const row = reviewRows[reviewIndex];
    exitReviewMode();
    mode = "coach";
    document.querySelectorAll(".mode-card").forEach((c) =>
      c.classList.toggle("selected", c.dataset.mode === "coach")
    );
    game.load(row.beforeFen);
    gameOver = false;
    computerBusy = false;
    renderBoard();
    renderMoves();
    updateCoachBanner(`Practice mode: Play the better continuation instead of ${row.san}!`);
    evaluatePlayerTurnForCoach();
  });

  $("eval-chart")?.addEventListener("click", (e) => {
    if (!reviewRows.length) return;
    const rect = e.target.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    const idx = Math.floor(ratio * reviewRows.length);
    jumpToReviewPly(idx);
  });

  $("flip-board")?.addEventListener("click", () => {
    flipped = !flipped;
    if (reviewModeActive && reviewIndex >= 0) jumpToReviewPly(reviewIndex);
    else renderBoard();
  });

  function requestNewGame() {
    if (preferences.confirmNewGame && game.history().length && !gameOver && !window.confirm("Start a new game? The current game will be lost.")) return;
    newGame();
  }

  $("new-game")?.addEventListener("click", requestNewGame);
  $("start-game")?.addEventListener("click", requestNewGame);
  $("result-new-game")?.addEventListener("click", newGame);
  $("result-review-game")?.addEventListener("click", () => {
    $("result-modal")?.classList.add("hidden");
    reviewGame();
    window.setTimeout(() => {
      $("review-panel")?.scrollIntoView({ behavior: preferences.reducedMotion ? "auto" : "smooth", block: "nearest" });
    }, 50);
  });

  $("time-control")?.addEventListener("change", requestNewGame);

  $("undo-move")?.addEventListener("click", () => {
    if (reviewModeActive) return;
    if (computerBusy) {
      setStatus("Wait for Stockfish to finish before undoing.");
      return;
    }
    if (game.history().length === 0) return;

    // Invalidate any queued engine callback and restore the previous playable position.
    engineGeneration++;
    computerBusy = false;
    const pliesToUndo = (mode === "assistant" || mode === "live-analysis") && game.history().length >= 2 ? 2 : 1;
    game.undo();
    if (pliesToUndo === 2) game.undo();
    else if ((mode === "computer" || mode === "coach") && game.turn() === "b") game.undo();

    gameOver = false;
    $("result-modal")?.classList.add("hidden");
    selected = null;
    legalTargets = [];
    pendingPromotion = null;
    liveHintMove = null;
    clearBoardOverlay();
    renderBoard();
    renderMoves();
    setStatus(mode === "assistant"
      ? "Move undone. Enter your friend's move again."
      : mode === "live-analysis" ? "Move undone. Stockfish will replay its turn."
      : "Last move undone.");

    if (mode === "coach") evaluatePlayerTurnForCoach();
    if ((mode === "assistant" || mode === "live-analysis") && game.turn() === engineColor) {
      computerBusy = true;
      setStatus("Position restored. Stockfish is thinking…");
      window.setTimeout(requestBotOrCoachMove, 80);
    }
  });

  $("resign")?.addEventListener("click", () => {
    if (gameOver) return;
    if (preferences.confirmResign && !window.confirm("Are you sure you want to resign this game?")) return;
    finishGame("You resigned. Black wins.", "b");
  });

  $("offer-draw")?.addEventListener("click", () => setStatus("Draw offer noted."));
  $("copy-pgn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(game.pgn());
      setStatus("PGN copied to clipboard.");
    } catch (_) {
      setStatus("Clipboard access is unavailable.");
    }
  });
  $("create-room")?.addEventListener("click", () => setStatus("Online multiplayer is not configured yet."));
  $("join-room")?.addEventListener("click", () => setStatus("Online multiplayer is not configured yet."));

  // Authentication & Recovery (Preserved from original)
  let creatingAccount = false;

  $("forgot-password")?.addEventListener("click", () => {
    $("auth-form").classList.add("hidden");
    $("auth-switch").classList.add("hidden");
    $("forgot-password").classList.add("hidden");
    $("recovery-panel").classList.remove("hidden");
    $("auth-title").textContent = "Reset your password";
    $("auth-description").textContent = "Enter your email to receive a recovery code.";
    $("auth-message").textContent = "";
  });

  $("send-recovery-code")?.addEventListener("click", async () => {
    const email = $("recovery-email").value.trim();
    const message = $("auth-message");
    if (!email || !window.chessSupabase) {
      message.textContent = "Please enter your email.";
      return;
    }
    const { error } = await window.chessSupabase.auth.resetPasswordForEmail(email);
    if (error) {
      message.textContent = error.message;
      return;
    }
    $("recovery-code-step").classList.remove("hidden");
    $("recovery-password-step").classList.add("hidden");
    message.textContent = "Recovery code sent! Check your email.";
  });

  $("verify-recovery-code")?.addEventListener("click", async () => {
    const email = $("recovery-email").value.trim();
    const token = $("recovery-code").value.trim();
    const message = $("auth-message");
    if (!email || !/^\d{7}$/.test(token)) {
      message.textContent = "Enter your email and valid 7-digit code.";
      return;
    }
    const { error } = await window.chessSupabase.auth.verifyOtp({ email, token, type: "recovery" });
    if (error) {
      message.textContent = error.message;
      return;
    }
    $("recovery-code-step").classList.add("hidden");
    $("recovery-password-step").classList.remove("hidden");
    message.textContent = "Code verified! Set your new password.";
  });

  $("save-new-password")?.addEventListener("click", async () => {
    const password = $("recovery-new-password").value;
    const confirmPassword = $("recovery-confirm-password").value;
    const message = $("auth-message");
    if (password.length < 6) {
      message.textContent = "Password must be at least 6 characters.";
      return;
    }
    if (password !== confirmPassword) {
      message.textContent = "Passwords do not match.";
      return;
    }
    const { error } = await window.chessSupabase.auth.updateUser({ password });
    if (error) {
      message.textContent = error.message;
      return;
    }
    await window.chessSupabase.auth.signOut();
    $("recovery-panel").classList.add("hidden");
    $("auth-form").classList.remove("hidden");
    $("auth-switch").classList.remove("hidden");
    $("forgot-password").classList.remove("hidden");
    $("auth-title").textContent = "Sign in";
    message.textContent = "Password changed successfully!";
  });

  document.querySelectorAll("[data-toggle-password]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      button.textContent = showing ? "Show" : "Hide";
    });
  });

  function updateAccountUI(user) {
    const username = user?.user_metadata?.username || user?.email?.split("@")[0] || "Guest player";
    $("account-label").textContent = user ? username : "Guest player";
    $("profile-name").textContent = username;
    $("profile-email").textContent = user?.email || "Sign in to connect your account.";
    $("auth-open")?.classList.toggle("hidden", !!user);
    $("signout")?.classList.toggle("hidden", !user);
  }

  $("auth-open")?.addEventListener("click", () => {
    creatingAccount = false;
    $("auth-title").textContent = "Sign in";
    $("auth-submit").textContent = "Sign in";
    $("auth-switch").textContent = "Create an account";
    $("username-label")?.classList.add("hidden");
    $("auth-username")?.classList.add("hidden");
    $("auth-message").textContent = "";
    $("auth-modal")?.classList.remove("hidden");
  });

  $("auth-close")?.addEventListener("click", () => $("auth-modal")?.classList.add("hidden"));

  $("auth-switch")?.addEventListener("click", () => {
    creatingAccount = !creatingAccount;
    $("auth-title").textContent = creatingAccount ? "Create an account" : "Sign in";
    $("auth-submit").textContent = creatingAccount ? "Create account" : "Sign in";
    $("auth-switch").textContent = creatingAccount ? "Already have an account? Sign in" : "Create an account";
    $("username-label")?.classList.toggle("hidden", !creatingAccount);
    $("auth-username")?.classList.toggle("hidden", !creatingAccount);
    $("auth-username").required = creatingAccount;
    $("auth-message").textContent = "";
  });

  $("auth-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const client = window.chessSupabase;
    const email = $("auth-email").value.trim();
    const password = $("auth-password").value;
    const username = $("auth-username").value.trim();
    if (!client) {
      $("auth-message").textContent = "Supabase could not load.";
      return;
    }
    $("auth-submit").disabled = true;
    $("auth-message").textContent = "Please wait...";
    try {
      const result = creatingAccount
        ? await client.auth.signUp({ email, password, options: { data: { username } } })
        : await client.auth.signInWithPassword({ email, password });

      if (result.error) {
        $("auth-message").textContent = result.error.message;
      } else {
        updateAccountUI(result.data.user);
        $("auth-modal")?.classList.add("hidden");
        setStatus("Your account is connected.");
      }
    } catch (_) {
      $("auth-message").textContent = "Something went wrong.";
    } finally {
      $("auth-submit").disabled = false;
    }
  });

  $("signout")?.addEventListener("click", async () => {
    if (!window.chessSupabase) return;
    await window.chessSupabase.auth.signOut();
    updateAccountUI(null);
    setStatus("You have signed out.");
  });

  if (window.chessSupabase?.auth) {
    window.chessSupabase.auth.getSession().then(({ data, error }) => {
      if (!error) updateAccountUI(data.session?.user || null);
    });
    window.chessSupabase.auth.onAuthStateChange((_event, session) => {
      updateAccountUI(session?.user || null);
    });
  }

  $("reset-stats")?.addEventListener("click", () => {
    stats = { games: 0, wins: 0, draws: 0, streak: 0, losses: 0 };
    saveStats();
  });

  // Lessons
  const lessons = {
    pieces: {
      title: "Know your pieces",
      level: "BEGINNER · LESSON 1 OF 3",
      intro: "Every chess piece moves in its own way.",
      steps: [
        ["King", "Moves 1 square in any direction."],
        ["Queen", "Moves any number of squares straight or diagonally."],
        ["Rook", "Moves any number of squares straight."],
        ["Bishop", "Moves diagonally on its starting color."],
        ["Knight", "Moves in an L-shape and jumps over pieces."],
        ["Pawn", "Moves forward 1 square (or 2 from start) and captures diagonally."]
      ],
      tip: "Rook = straight, bishop = diagonal, queen = both, knight = L-shape."
    },
    fork: {
      title: "Find a fork",
      level: "TACTICS · LESSON 2 OF 3",
      intro: "A fork is one move that attacks two or more enemy pieces at once.",
      steps: [
        ["1. Spot targets", "Look for enemy pieces standing a knight's jump or pawn diagonal apart."],
        ["2. Add check", "Forking the enemy king forces a response and wins the second piece."]
      ],
      tip: "Knights are the strongest forking pieces because they attack 8 squares at once."
    },
    center: {
      title: "Control the centre",
      level: "STRATEGY · LESSON 3 OF 3",
      intro: "Controlling e4, d4, e5, and d5 gives your pieces maximum mobility.",
      steps: [
        ["1. Occupy with pawns", "Open with 1.e4 or 1.d4 to stake a claim in the middle."],
        ["2. Support with knights and bishops", "Develop toward the center before launching flank attacks."]
      ],
      tip: "A knight on e4 controls 8 squares; a knight on h1 controls only 2."
    }
  };

  document.querySelectorAll("[data-lesson]").forEach((button) => {
    button.addEventListener("click", () => {
      const lesson = lessons[button.dataset.lesson];
      const panel = $("lesson-detail");
      if (!lesson || !panel) return;
      panel.innerHTML = `
        <p class="eyebrow">${lesson.level}</p>
        <h2>${lesson.title}</h2>
        <p>${lesson.intro}</p>
        <ul>${lesson.steps.map(([t, d]) => `<li><strong>${t}:</strong> ${d}</li>`).join("")}</ul>
        <p class="lesson-tip"><strong>Remember:</strong> ${lesson.tip}</p>
      `;
    });
  });

  // Boot
  if (typeof Chess === "undefined") {
    setStatus("Chess library failed to load. Check your internet connection.");
  } else {
    updateStats();
    updateClocks();
    updatePlayerLabels();
    updateCoachBanner(COACHES[activeCoachKey].intro);
    renderBoard();
    renderMoves();
    initStockfish();
  }
})();