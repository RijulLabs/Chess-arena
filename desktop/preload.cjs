const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("chessArenaDesktop", Object.freeze({
  isDesktop: true,
  assistantShortcut: "Shift + Tab",
  publishPosition: (fen) => {
    if (typeof fen === "string" && fen.length <= 200) ipcRenderer.send("chess-position", fen);
  },
  onPosition: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, fen) => callback(fen);
    ipcRenderer.on("chess-position", listener);
    return () => ipcRenderer.removeListener("chess-position", listener);
  }
}));
