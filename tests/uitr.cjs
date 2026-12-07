const { existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");

const official = "uitr/uitr.js";
const available = existsSync(official);
const runner = available ? [official, "run"] : ["tests/verify-ui.cjs"];
if (!available) console.log("Проверка с Playwright. Учебный файл ожидается в uitr/uitr.js.");
const result = spawnSync(process.execPath, [...runner, ...process.argv.slice(2)], { stdio: "inherit" });
if (result.error) {
    console.error(result.error.message);
    process.exitCode = 2;
} else {
    process.exitCode = result.status ?? 2;
}
