(() => {
  const $ = id => document.getElementById(id);
  const glyph = {K:"♔",Q:"♕",R:"♖",B:"♗",N:"♘",P:"♙",k:"♚",q:"♛",r:"♜",b:"♝",n:"♞",p:"♟"};
  let worker=null, ready=false, busy=false, fen="", lastAnalysed="", bestFrom="", bestTo="", generation=0, aiSide="w";
  const status = value => $("status").textContent=value;
  function render(f) {
    const fields=f.trim().split(/\s+/); if(fields.length!==6)return;
    const rows=fields[0].split("/"); if(rows.length!==8)return;
    const board=$("board"); board.replaceChildren();
    const pieces=[];
    for(let r=0;r<8;r++){
      let rank=[];
      for(const ch of rows[r]) if(/[1-8]/.test(ch)) rank.push(...Array(Number(ch)).fill("")); else rank.push(ch);
      if(rank.length!==8)return; pieces.push(...rank);
    }
    for(let i=0;i<64;i++){
      const r=Math.floor(i/8),c=i%8, square=document.createElement("div");
      square.className="sq "+((r+c)%2?"dark":"light");
      const piece=pieces[i]; if(piece){const span=document.createElement("span");span.className=piece===piece.toUpperCase()?"white":"black";span.textContent=glyph[piece]||"";square.appendChild(span);}
      const file="abcdefgh"[c],rank=8-r;
      if(c===0||r===7){const coord=document.createElement("span");coord.className="coord";coord.textContent=c===0?rank:file;square.appendChild(coord);}
      if(file+rank===bestFrom)square.classList.add("from");
      if(file+rank===bestTo)square.classList.add("to");
      board.appendChild(square);
    }
  }
  function analyse(f) {
    if(!ready||busy||!f||(f.trim().split(/\s+/)[1]||"w")!==aiSide||f===lastAnalysed)return;
    busy=true;lastAnalysed=f;const id=++generation;
    $("bestmove").textContent="Calculating…";$("evaluation").textContent="Evaluation: calculating";$("pv").textContent="";status("Stockfish analysing live position…");
    worker.postMessage("stop");worker.postMessage("setoption name Threads value 1");worker.postMessage("setoption name Hash value 64");
    worker.postMessage("position fen "+f);worker.postMessage("go movetime 800");
    const timer=setTimeout(()=>{if(busy&&id===generation)worker.postMessage("stop");},1500);
    const finish=(move,score,pv)=>{if(id!==generation)return;clearTimeout(timer);busy=false;
      if(move&&move!=="(none)"&&move.length>=4){bestFrom=move.slice(0,2);bestTo=move.slice(2,4);$("bestmove").textContent=bestFrom+" → "+bestTo+(move[4]?" = "+move[4].toUpperCase():"");}
      else {bestFrom=bestTo="";$("bestmove").textContent="No legal move";}
      $("evaluation").textContent="Evaluation: "+(score||"not reported");$("pv").textContent=pv?"Line: "+pv:"";render(fen);status("Updated from current Chess Arena position");
    };
    worker.__finish=finish;worker.__timer=timer;
  }
  try{
    worker=new Worker("../stockfish/stockfish-nnue-16-single.js");
    worker.onmessage=({data})=>{
      const line=String(data);
      if(line==="uciok")worker.postMessage("isready");
      else if(line==="readyok"){ready=true;status("Stockfish ready · waiting for position");if(fen&&(fen.trim().split(/\s+/)[1]||"w")===aiSide)analyse(fen);}
      else if(line.startsWith("bestmove ")){const move=line.split(/\s+/)[1];const score=worker.__score||"";const pv=worker.__pv||"";worker.__finish?.(move,score,pv);worker.__score="";worker.__pv="";}
      else if(line.startsWith("info ")&&line.includes(" score ")){const m=line.match(/ score (cp|mate) (-?\d+)/);const p=line.match(/ pv (.+)$/);if(m)worker.__score=m[1]==="mate"?"Mate in "+m[2]:(Number(m[2])/100).toFixed(2)+" pawns";if(p)worker.__pv=p[1];}
    };
    worker.onerror=()=>status("Stockfish could not load. Check the bundled engine files.");
    worker.postMessage("uci");
  }catch(e){status("Engine error: "+e.message);}
  function chooseSide(side){aiSide=side;lastAnalysed="";busy=false;generation++;bestFrom=bestTo="";$("side-white").classList.toggle("selected",side==="w");$("side-black").classList.toggle("selected",side==="b");render(fen);if(fen){if((fen.trim().split(/\s+/)[1]||"w")===aiSide)analyse(fen);else{$("bestmove").textContent="Waiting for "+(aiSide==="b"?"White":"Black")+" to move…";$("evaluation").textContent="AI side: "+(aiSide==="w"?"White":"Black");$("pv").textContent="";status("Waiting for the opponent’s move");}}}\n  $("side-white").addEventListener("click",()=>chooseSide("w"));$("side-black").addEventListener("click",()=>chooseSide("b"));\n  if(window.chessArenaDesktop?.onPosition){
    window.chessArenaDesktop.onPosition(next=>{if(typeof next!=="string")return;fen=next;render(fen);if(ready){busy=false;generation++;if((fen.trim().split(/\s+/)[1]||"w")===aiSide)analyse(fen);else{ $("bestmove").textContent="Waiting for "+(aiSide==="b"?"White":"Black")+" to move…"; $("evaluation").textContent="AI side: "+(aiSide==="w"?"White":"Black"); $("pv").textContent=""; status("Waiting for the opponent’s move"); }}else status("Loading Stockfish…");});
  }else status("Open this assistant from the Chess Arena desktop app.");
})();
