const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const {
  app,
  BrowserWindow,
  Menu,
  session,
  shell,
} = require("electron");

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let httpServer = null;
let closeDbFn = null;

function loadDesktopEnv() {
  const userDataDir = app.getPath("userData");
  fs.mkdirSync(userDataDir, { recursive: true });

  process.env.GRAVITY_DATA_DIR = path.join(userDataDir, "data");
  process.env.GRAVITY_UPLOAD_DIR = path.join(userDataDir, "uploads");
  process.env.NODE_ENV = "production";

  const userEnvPath = path.join(userDataDir, ".env");
  const appEnvPath = path.join(app.getAppPath(), ".env");

  if (!fs.existsSync(userEnvPath) && fs.existsSync(appEnvPath)) {
    try {
      fs.copyFileSync(appEnvPath, userEnvPath);
    } catch {
      // Fallback to reading appEnvPath directly
    }
  }

  const targetEnv = fs.existsSync(userEnvPath) ? userEnvPath : appEnvPath;
  if (fs.existsSync(targetEnv)) {
    const dotenv = require("dotenv");
    dotenv.config({ path: targetEnv, override: true });
  }
}

async function startLocalBackend() {
  loadDesktopEnv();

  const rootDir = app.getAppPath();
  const serverIndexUrl = pathToFileURL(
    path.join(rootDir, "server", "index.js")
  ).href;
  const dbUrl = pathToFileURL(path.join(rootDir, "server", "db.js")).href;
  const geminiUrl = pathToFileURL(
    path.join(rootDir, "server", "geminiService.js")
  ).href;

  const [{ createApp }, { closeDb }, { geminiService }] = await Promise.all([
    import(serverIndexUrl),
    import(dbUrl),
    import(geminiUrl),
  ]);

  closeDbFn = closeDb;
  const expressApp = createApp();

  // Verify model in background so window opens immediately
  geminiService.verifyModelOnStartup().catch(() => {});

  const listenOn = (port) =>
    new Promise((resolve, reject) => {
      const srv = expressApp.listen(port, "127.0.0.1", () => resolve(srv));
      srv.once("error", reject);
    });

  try {
    httpServer = await listenOn(3001);
  } catch {
    httpServer = await listenOn(0);
  }

  const addr = httpServer.address();
  const activePort = typeof addr === "object" && addr ? addr.port : 3001;
  return `http://127.0.0.1:${activePort}`;
}

function createWindow(appUrl) {
  Menu.setApplicationMenu(null);

  const iconPath = path.join(
    app.getAppPath(),
    "client",
    "public",
    "icons",
    "icon-512.png"
  );

  mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 380,
    minHeight: 600,
    title: "GRAVITY",
    backgroundColor: "#17191f",
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.on("page-title-updated", (e) => {
    e.preventDefault();
    mainWindow?.setTitle("GRAVITY");
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadURL(appUrl);
}

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const origin = details?.requestingUrl || "";
      const isLocal =
        origin.startsWith("http://127.0.0.1:") ||
        origin.startsWith("http://localhost:");
      if (isLocal && (permission === "media" || permission === "clipboard-sanitized-write")) {
        callback(true);
        return;
      }
      callback(false);
    }
  );

  session.defaultSession.on("will-download", (_event, item) => {
    const filename = path.basename(item.getFilename() || "GRAVITY-Download.pdf");
    const targetPath = path.join(app.getPath("downloads"), filename);
    item.setSavePath(targetPath);
  });

  const url = await startLocalBackend();
  createWindow(url);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  try {
    httpServer?.close();
  } catch {
    // Ignore close error
  }
  try {
    closeDbFn?.();
  } catch {
    // Ignore DB close error
  }
});
