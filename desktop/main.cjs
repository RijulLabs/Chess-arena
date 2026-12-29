const { app, BrowserWindow, globalShortcut, ipcMain } = require("electron");
const path = require("node:path");

let mainWindow = null;
let assistantWindow = null;
let latestFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 940, minWidth: 960, minHeight: 680,
    title: "Chess Arena", backgroundColor: "#101820",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.cjs") }
  });
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

function openAssistant() {
  if (assistantWindow && !assistantWindow.isDestroyed()) {
    assistantWindow.show(); assistantWindow.focus();
    assistantWindow.webContents.send("chess-position", latestFen);
    return;
  }
  assistantWindow = new BrowserWindow({
    width: 540, height: 760, minWidth: 480, minHeight: 650,
    title: "Chess Arena — Live Board Coach", alwaysOnTop: true, backgroundColor: "#101820",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, "preload.cjs") }
  });
  assistantWindow.loadFile(path.join(__dirname, "assistant.html")).then(() => {
    if (assistantWindow && !assistantWindow.isDestroyed()) assistantWindow.webContents.send("chess-position", latestFen);
  });
  assistantWindow.on("closed", () => { assistantWindow = null; });
}

ipcMain.on("chess-position", (event, fen) => {
  if (event.sender !== mainWindow?.webContents || typeof fen !== "string" || fen.length > 200) return;
  latestFen = fen;
  if (assistantWindow && !assistantWindow.isDestroyed()) assistantWindow.webContents.send("chess-position", fen);
});

app.whenReady().then(() => {
  createMainWindow();
  globalShortcut.register("Shift+Tab", openAssistant);
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});
app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
