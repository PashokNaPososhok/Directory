const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { PNG } = require("pngjs");
const pixelmatch = require("pixelmatch");
const yaml = require("yaml");

const config = yaml.parse(fs.readFileSync("uitr.config.yaml", "utf8"));
const baseUrl = process.env.UITR_BASE_URL || config.baseUrl;
const args = process.argv.slice(2);
const filter = args.find(arg => arg.startsWith("--test="))?.slice(7).replace(/^\/?/, "/");
const fix = args.includes("--fix");

function scenarios(folder) {
    return fs.readdirSync(folder, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name, "en"))
        .flatMap(entry => {
            const file = path.join(folder, entry.name);
            if (entry.isDirectory()) return scenarios(file);
            return entry.name.endsWith(".yaml") ? [file] : [];
        });
}

function artifact(folder, name, file) {
    const target = path.join(folder, name, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
}

async function compare(page, test, name) {
    await page.evaluate(() => document.fonts.ready);
    const frame = await page.screenshot({ animations: "disabled", caret: "hide", scale: "css" });
    const target = path.join(config.etalonsDir, test, name + ".png");
    const result = artifact(config.resultsDir, test, name + ".png");
    fs.writeFileSync(result, frame);
    if (fix) {
        fs.writeFileSync(artifact(config.etalonsDir, test, name + ".png"), frame);
        return;
    }
    const baseline = PNG.sync.read(fs.readFileSync(target));
    const actual = PNG.sync.read(frame);
    if (actual.width !== baseline.width || actual.height !== baseline.height)
        throw new Error("Размер кадра отличается от эталона " + target);

    const diff = new PNG({ width: actual.width, height: actual.height });
    const { pixelThreshold, maxDiffPixelRatio } = config.tolerance;
    const different = pixelmatch(baseline.data, actual.data, diff.data, actual.width, actual.height,
        { threshold: pixelThreshold });
    const ratio = different / (actual.width * actual.height);
    const differenceFile = path.join(config.resultsDir, test, name + ".diff.png");
    if (ratio > maxDiffPixelRatio) {
        fs.writeFileSync(differenceFile, PNG.sync.write(diff));
        throw new Error("Кадр отличается от эталона на " + (ratio * 100).toFixed(2) + "%");
    }
    fs.rmSync(differenceFile, { force: true });
}

async function step(page, test, value) {
    const [[action, options]] = Object.entries(value);
    const target = options?.css ? page.locator(options.css) : page;
    switch (action) {
        case "open":
            await page.goto(new URL(options, baseUrl).href, { waitUntil: "domcontentloaded" });
            break;
        case "click":
            await target.click();
            break;
        case "fill":
            await target.fill(String(options.value));
            break;
        case "select":
            await target.selectOption(String(options.value));
            break;
        case "expectText":
            await target.getByText(options.text ?? String(options)).first().waitFor({ state: "visible" });
            break;
        case "expectVisible":
            await target.first().waitFor({ state: "visible" });
            break;
        case "expectUrl":
            if (page.url() !== new URL(options, baseUrl).href)
                throw new Error("Получен адрес " + page.url());
            break;
        case "expectCount": {
            if (options.min > 0) await target.first().waitFor({ state: "visible" });
            const count = await target.count();
            if (count < options.min || count > options.max)
                throw new Error("Найдено элементов " + count);
            break;
        }
        case "screenshot":
            await compare(page, test, options);
            break;
        default:
            throw new Error("Неизвестный шаг " + action);
    }
}

async function run() {
    const tests = scenarios(config.scenariosDir)
        .map(file => ({ file, name: path.relative(config.scenariosDir, file).replace(/\\/g, "/").slice(0, -5) }))
        .filter(test => !filter || "/" + test.name === filter || ("/" + test.name).startsWith(filter + "/"));
    if (!tests.length) throw new Error("Сценарии не найдены");
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
    let passed = 0;
    try {
        for (const test of tests) {
            const { spec, steps } = yaml.parse(fs.readFileSync(test.file, "utf8"));
            const page = await browser.newPage({ viewport: config.viewport, colorScheme: "light", reducedMotion: "reduce" });
            page.setDefaultTimeout(config.timeoutMs);
            let current = 0;
            try {
                for (const value of steps) {
                    current++;
                    await step(page, test.name, value);
                }
                passed++;
                console.log("[ok] " + spec.fname);
            } catch (error) {
                await page.screenshot({ path: artifact(config.resultsDir, test.name, "failure.png") }).catch(() => {});
                console.error("[fail] " + test.name + ", шаг " + current + " " + JSON.stringify(steps[current - 1]));
                console.error(error.message);
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
    console.log("Пройдено " + passed + " из " + tests.length);
    process.exitCode = passed === tests.length ? 0 : 1;
}

run().catch(error => {
    console.error(error.message);
    process.exitCode = 2;
});
