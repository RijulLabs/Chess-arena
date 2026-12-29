const { app, BrowserWindow, globalShortcut, ipcMain } = require("electron");
const path = require("node:path");

let mainWindow = null;
let assistantWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 960,
    minHeight: 680,
    title: "Chess Arena",
    backgroundColor: "#101820",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs")
    }
  });
  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
  mainWindow.on("closed", () => { mainWindow = null; });
}

function openAssistant() {
  if (assistantWindow && !assistantWindow.isDestroyed()) {
    assistantWindow.show();
    assistantWindow.focus();
    return;
  }
  assistantWindow = new BrowserWindow({
    width: 470,
    height: 620,
    minWidth: 420,
    minHeight: 520,
    title: "Chess Arena — Position Lab",
    alwaysOnTop: true,
    backgroundColor: "#101820",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.cjs")
    }
  });
  assistantWindow.loadFile(path.join(__dirname, "assistant.html"));
  assistantWindow.on("closed", () => { assistantWindow = null; });
}

app.whenReady().then(() => {
  createMainWindow();
  globalShortcut.register("Shift+Tab", openAssistant);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
