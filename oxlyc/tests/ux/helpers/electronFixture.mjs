import path from "node:path";

export function isolatedElectronLaunchOptions(repoRoot, tempRoot, baseEnv = process.env) {
  const userDataDir = path.join(tempRoot, "user-data");
  const settingsDir = path.join(tempRoot, "settings");
  const projectsDir = path.join(tempRoot, "projects");
  return {
    args: [".", `--user-data-dir=${userDataDir}`],
    cwd: repoRoot,
    env: {
      ...baseEnv,
      OXLYC_E2E: "1",
      OXLYC_E2E_ALLOW_MULTI_INSTANCE: "1",
      OXLYC_ELECTRON_USER_DATA_DIR: userDataDir,
      OXLYC_SETTINGS_DIR: settingsDir,
      OXLYC_PROJECTS_DIR: projectsDir,
    },
    paths: { userDataDir, settingsDir, projectsDir },
  };
}
