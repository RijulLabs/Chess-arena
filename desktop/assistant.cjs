(() => {
  const $ = (id) => document.getElementById(id);
  const status = $("status");
  const button = $("analyse");
  let worker = null;
  let ready = false;
  let searching = false;
  let latestScore = "";
  let latestPv = "";
  let timeout = null;

  function setStatus(value) { status.textContent = value; }

  try {
    worker = new Worker("../stockfish/stockfish-nnue-16-single.js");
    worker.onmessage = ({ data }) => {
      const line = String(data);
      if (line === "uciok") worker.postMessage("isready");
      if (line === "readyok") {
        ready = true;
        button.disabled = false;
        setStatus("Stockfish ready · local analysis");
      }
      if (line.startsWith("info ") && line.includes(" score ")) {
        const score = line.match(/ score (cp|mate) (-?\d+)/);
        const pv = line.match(/ pv (.+)$/);
        if (score) latestScore = score[1] === "mate" ? "Mate in " + score[2] : (Number(score[2]) / 100).toFixed(2) + " pawns";
        if (pv) latestPv = pv[1];
      }
      if (line.startsWith("bestmove ")) {
        searching = false;
        clearTimeout(timeout);
        button.disabled = false;
        const move = line.split(/\s+/)[1];
        $("bestmove").textContent = move && move !== "(none)" ? move : "No legal move";
        $("evaluation").textContent = "Evaluation: " + (latestScore || "not reported");
        $("pv").textContent = latestPv ? "Principal variation (UCI): " + latestPv : "";
        setStatus("Analysis complete");
      }
    };
    worker.onerror = () => {
      ready = false;
      button.disabled = true;
      setStatus("Stockfish failed to load. Check the bundled engine files.");
    };
    worker.postMessage("uci");
  } catch (error) {
    setStatus("Could not start Stockfish: " + error.message);
    button.disabled = true;
  }

  function analyse() {
    if (!ready || searching) return;
    const fen = $("fen").value.trim();
    if (fen.split(/\s+/).length !== 6) {
      setStatus("Enter a complete six-field FEN position.");
      return;
    }
    searching = true;
    latestScore = "";
    latestPv = "";
    $("bestmove").textContent = "Calculating…";
    $("evaluation").textContent = "Evaluation: calculating";
    $("pv").textContent = "";
    button.disabled = true;
    setStatus("Stockfish is analysing…");
    worker.postMessage("stop");
    worker.postMessage("setoption name Threads value 1");
    worker.postMessage("setoption name Hash value 64");
    worker.postMessage("position fen " + fen);
    worker.postMessage("go movetime 900");
    timeout = setTimeout(() => {
      if (searching) {
        worker.postMessage("stop");
        setStatus("Stopping search…");
      }
    }, 1800);
  }

  button.addEventListener("click", analyse);
  $("fen").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      analyse();
    }
  });
  button.disabled = true;
})();
