const { contextBridge } = require("electron");

contextBridge.exposeInMainWorld("chessArenaDesktop", Object.freeze({
  isDesktop: true,
  assistantShortcut: "Shift + Tab"
}));
