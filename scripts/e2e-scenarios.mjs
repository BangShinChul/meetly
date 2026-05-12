#!/usr/bin/env node
/**
 * Standalone end-to-end scenario runner using Playwright.
 *
 * Design goals:
 *   - Never hang: every step has a hard timeout (default 5s).
 *   - Structured output: one JSON line per scenario result so it's easy to
 *     parse from the agent.
 *   - Self-contained: can be run in a subprocess with `timeout 60 node ...`.
 *
 * Assumptions:
 *   - Vite dev server is serving the React app at http://localhost:5173.
 *   - Tauri backend (invoke()) is NOT available in this browser context —
 *     so Tauri-dependent flows (save/list meetings, start_recording, etc.)
 *     WILL fail and we note that as expected.
 *
 * Usage:
 *   node scripts/e2e-scenarios.mjs [--headed]
 */

import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const HEADED = process.argv.includes("--headed");
const SHOTS_DIR = path.resolve("test-artifacts");
const STEP_TIMEOUT = 5000;
const APP_URL = "http://localhost:5173";

if (!existsSync(SHOTS_DIR)) await mkdir(SHOTS_DIR, { recursive: true });

function log(scenarioId, status, detail, extra = {}) {
  const line = {
    ts: new Date().toISOString(),
    scenario: scenarioId,
    status, // "ok" | "fail" | "skip" | "note"
    detail,
    ...extra,
  };
  console.log(JSON.stringify(line));
}

async function withTimeout(fn, ms, label) {
  let to;
  const timer = new Promise((_, rej) => {
    to = setTimeout(() => rej(new Error(`timeout ${label} after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([fn(), timer]);
  } finally {
    clearTimeout(to);
  }
}

async function shot(page, name) {
  const p = path.join(SHOTS_DIR, `${name}.png`);
  await page.screenshot({ path: p, fullPage: false }).catch(() => {});
  return p;
}

async function main() {
  const browser = await chromium.launch({
    headless: !HEADED,
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: "ko-KR",
  });
  const page = await context.newPage();

  // Collect console messages so we can report backend errors per scenario
  const consoleMsgs = [];
  page.on("console", (msg) => {
    consoleMsgs.push({ t: msg.type(), text: msg.text().slice(0, 300) });
  });
  page.on("pageerror", (err) => {
    consoleMsgs.push({ t: "pageerror", text: err.message.slice(0, 300) });
  });

  try {
    await withTimeout(
      () => page.goto(APP_URL, { waitUntil: "domcontentloaded" }),
      STEP_TIMEOUT,
      "goto"
    );
  } catch (e) {
    log("S0-open", "fail", `failed to open ${APP_URL}: ${e.message}`);
    await browser.close();
    process.exit(1);
  }
  log("S0-open", "ok", `opened ${APP_URL}`, {
    title: await page.title().catch(() => "?"),
  });

  // =========================================================================
  // Scenario 1: 첫 방문 — 레이아웃 확인
  // =========================================================================
  try {
    await shot(page, "s1-initial");
    const hasSidebar = await page.locator(".sidebar").isVisible().catch(() => false);
    const hasMain = await page.locator(".main-content").isVisible().catch(() => false);
    const hasSummary = await page.locator(".summary-panel").isVisible().catch(() => false);
    const newBtn = await page.locator('[data-testid="new-meeting-btn"]').isVisible().catch(() => false);
    const startBtn = await page.locator('[data-testid="start-recording-btn"]').isVisible().catch(() => false);
    const sidebarTitle = await page.locator(".sidebar-title").textContent().catch(() => "");

    log("S1-layout", hasSidebar && hasMain && hasSummary ? "ok" : "fail",
      "3-pane layout + action buttons",
      { hasSidebar, hasMain, hasSummary, newBtn, startBtn, sidebarTitle });
  } catch (e) {
    log("S1-layout", "fail", e.message);
  }

  // =========================================================================
  // Scenario 2: Settings 모달 열기 — 기본값 확인
  // =========================================================================
  try {
    await page.locator(".settings-btn").click({ timeout: STEP_TIMEOUT });
    await page.waitForSelector(".modal-content", { timeout: STEP_TIMEOUT });
    await shot(page, "s2-settings-open");

    const defaults = await page.evaluate(() => {
      const get = (sel) => document.querySelector(sel);
      return {
        provider: get('[data-testid="settings-llm-provider"]')?.value ?? null,
        whisperModel: get('[data-testid="settings-whisper-model"]')?.value ?? null,
        language: get('[data-testid="settings-language"]')?.value ?? null,
        twoPass: get('[data-testid="settings-two-pass"]')?.checked ?? null,
        systemPromptLen: (get('[data-testid="settings-system-prompt"]')?.value ?? "").length,
      };
    });
    const ok =
      defaults.provider === "ollama" &&
      (defaults.whisperModel === "small") &&
      (defaults.language === "ko" || defaults.language === "en");
    log("S2-settings-defaults", ok ? "ok" : "fail",
      "default provider=ollama, whisper_model=small, language auto-detect",
      defaults);
  } catch (e) {
    log("S2-settings-defaults", "fail", e.message);
  }

  // =========================================================================
  // Scenario 3: Provider = Bedrock → 드롭다운 + 정보 카드
  // =========================================================================
  try {
    const providerSel = page.locator('[data-testid="settings-llm-provider"]');
    await providerSel.selectOption("bedrock", { timeout: STEP_TIMEOUT });
    await page.waitForSelector('[data-testid="bedrock-model-info"]', { timeout: STEP_TIMEOUT });
    await shot(page, "s3-bedrock-select");

    const bedrockInfo = await page.evaluate(() => {
      const select = document.querySelector('[data-testid="settings-llm-model"]');
      const info = document.querySelector('[data-testid="bedrock-model-info"]');
      const options = Array.from(select?.options ?? []).map((o) => o.value).slice(0, 5);
      return {
        isSelect: select?.tagName === "SELECT",
        selectedValue: select?.value ?? null,
        infoId: info?.querySelector(".bedrock-model-id")?.textContent ?? null,
        infoDesc: info?.querySelector(".bedrock-model-desc")?.textContent?.slice(0, 80) ?? null,
        firstOptions: options,
      };
    });
    log("S3-bedrock-dropdown",
      bedrockInfo.isSelect && bedrockInfo.infoId ? "ok" : "fail",
      "Bedrock model picker is a <select> with info card",
      bedrockInfo);

    // Switch to a different Bedrock model
    const select = page.locator('[data-testid="settings-llm-model"]');
    await select.selectOption({ index: 2 }, { timeout: STEP_TIMEOUT });
    const afterSwitch = await page.evaluate(() => {
      return document.querySelector(".bedrock-model-id")?.textContent;
    });
    log("S3-bedrock-switch",
      afterSwitch && afterSwitch !== bedrockInfo.infoId ? "ok" : "fail",
      "switching updates info card",
      { before: bedrockInfo.infoId, after: afterSwitch });

    // Try Custom
    await select.selectOption("__custom__", { timeout: STEP_TIMEOUT });
    await page.waitForSelector('[data-testid="bedrock-use-list"]', { timeout: STEP_TIMEOUT });
    const customModeEl = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="settings-llm-model"]');
      return el?.tagName ?? null;
    });
    log("S3-bedrock-custom",
      customModeEl === "INPUT" ? "ok" : "fail",
      "selecting Custom… swaps select to text input",
      { elementTag: customModeEl });

    // Back to list
    await page.locator('[data-testid="bedrock-use-list"]').click({ timeout: STEP_TIMEOUT });
    const backEl = await page.evaluate(() =>
      document.querySelector('[data-testid="settings-llm-model"]')?.tagName
    );
    log("S3-bedrock-back",
      backEl === "SELECT" ? "ok" : "fail",
      "← Pick from list restores dropdown",
      { elementTag: backEl });
  } catch (e) {
    log("S3-bedrock", "fail", e.message);
  }

  // =========================================================================
  // Scenario 4: Provider = Ollama → OllamaStatusPanel
  // =========================================================================
  try {
    const providerSel = page.locator('[data-testid="settings-llm-provider"]');
    await providerSel.selectOption("ollama", { timeout: STEP_TIMEOUT });
    await page.waitForSelector('[data-testid="ollama-status"]', { timeout: STEP_TIMEOUT });
    // Wait briefly for the first health check — status panel polls every 5s.
    await page.waitForTimeout(1200);
    await shot(page, "s4-ollama-panel");

    const ollama = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="ollama-status"]');
      return {
        present: !!panel,
        classes: panel?.className ?? null,
        hasInstallHelper: !!document.querySelector('[data-testid="ollama-brew-cmd"]'),
        brewCmd: document.querySelector('[data-testid="ollama-brew-cmd"]')?.textContent ?? null,
        hasDownloadLink: !!document.querySelector('[data-testid="ollama-download-link"]'),
      };
    });
    log("S4-ollama", ollama.present ? "ok" : "fail",
      "OllamaStatusPanel renders with install helper when Ollama not running",
      ollama);
  } catch (e) {
    log("S4-ollama", "fail", e.message);
  }

  // =========================================================================
  // Scenario 5: Summary System Prompt textarea + reset
  // =========================================================================
  try {
    const promptEl = page.locator('[data-testid="settings-system-prompt"]');
    await promptEl.fill("Customize the summary to be extra concise.", { timeout: STEP_TIMEOUT });
    const after = await promptEl.inputValue();

    await page.locator('[data-testid="settings-reset-prompt"]').click({ timeout: STEP_TIMEOUT });
    const afterReset = await promptEl.inputValue();

    log("S5-prompt",
      after.includes("concise") && afterReset === "" ? "ok" : "fail",
      "system prompt editable and reset-to-default clears it",
      { afterEdit: after.slice(0, 40), afterReset });
  } catch (e) {
    log("S5-prompt", "fail", e.message);
  }

  // Close the modal
  try {
    await page.locator(".modal-close").click({ timeout: STEP_TIMEOUT });
    await page.waitForSelector(".modal-content", { state: "hidden", timeout: STEP_TIMEOUT });
    log("S5-close", "ok", "settings modal closed");
  } catch (e) {
    log("S5-close", "fail", e.message);
  }

  // =========================================================================
  // Scenario 6: + New Meeting button (Tauri-dependent — expected to error
  // in browser context since invoke() fails, but we confirm the click itself
  // reached the Rust bridge.)
  // =========================================================================
  try {
    const beforeErrs = consoleMsgs.filter((m) => m.t === "error").length;
    await page.locator('[data-testid="new-meeting-btn"]').click({ timeout: STEP_TIMEOUT });
    await page.waitForTimeout(500);
    const afterErrs = consoleMsgs.filter((m) => m.t === "error").length;
    // Browser context has no Tauri, so invoke() should throw. We expect
    // errors to increase.
    log("S6-new-meeting",
      afterErrs > beforeErrs ? "ok" : "note",
      afterErrs > beforeErrs
        ? "invoke(save_meeting) errored as expected in browser context (Tauri needed)"
        : "no error — either Tauri is injected or button did nothing",
      { errDelta: afterErrs - beforeErrs });
  } catch (e) {
    log("S6-new-meeting", "fail", e.message);
  }

  // =========================================================================
  // Scenario 7: Start Recording → RecordingBanner (Tauri-dependent)
  // =========================================================================
  try {
    await page.locator('[data-testid="start-recording-btn"]').click({ timeout: STEP_TIMEOUT });
    // Banner may appear briefly even if invoke fails — check
    await page.waitForTimeout(800);
    const bannerVisible = await page.locator('[data-testid="recording-banner"]').isVisible().catch(() => false);
    await shot(page, "s7-after-start-click");
    log("S7-start-recording",
      "note",
      bannerVisible
        ? "RecordingBanner appeared after Start click (partial success — full flow requires Tauri)"
        : "RecordingBanner did NOT appear — click likely errored before setState(recording=true) due to invoke() failure",
      { bannerVisible });
  } catch (e) {
    log("S7-start-recording", "fail", e.message);
  }

  // =========================================================================
  // Scenario 8: Responsive layout (narrow window)
  // =========================================================================
  try {
    await context.clearCookies(); // no-op but harmless
    await page.setViewportSize({ width: 700, height: 800 });
    await page.waitForTimeout(500);
    await shot(page, "s8-narrow");
    const stillUsable = await page.evaluate(() => {
      const sb = document.querySelector(".sidebar");
      const main = document.querySelector(".main-content");
      return {
        sidebarVisible: sb ? (sb.getBoundingClientRect().width > 0) : false,
        mainVisible: main ? (main.getBoundingClientRect().width > 0) : false,
        bodyWidth: document.body.getBoundingClientRect().width,
      };
    });
    log("S8-narrow", stillUsable.sidebarVisible && stillUsable.mainVisible ? "ok" : "fail",
      "layout stays usable at 700x800",
      stillUsable);
  } catch (e) {
    log("S8-narrow", "fail", e.message);
  }

  // Also verify scroll capability added earlier
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.waitForTimeout(200);
    await page.locator(".settings-btn").click({ timeout: STEP_TIMEOUT });
    await page.waitForSelector(".modal-body", { timeout: STEP_TIMEOUT });
    const scrollInfo = await page.evaluate(() => {
      const body = document.querySelector(".modal-body");
      if (!body) return { ok: false };
      return {
        ok: true,
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        overflowY: getComputedStyle(body).overflowY,
        canScroll: body.scrollHeight > body.clientHeight,
      };
    });
    log("S9-modal-scroll",
      scrollInfo.ok && scrollInfo.overflowY === "auto" ? "ok" : "fail",
      "Settings modal body has overflow-y:auto and scrollable area",
      scrollInfo);
  } catch (e) {
    log("S9-modal-scroll", "fail", e.message);
  }

  // Dump recent console errors for post-analysis
  const recentErrs = consoleMsgs.filter((m) => m.t === "error" || m.t === "pageerror").slice(0, 20);
  await writeFile(
    path.join(SHOTS_DIR, "console-errors.json"),
    JSON.stringify(recentErrs, null, 2)
  );

  log("DONE", "ok", "all scenarios executed", {
    totalConsoleErrors: consoleMsgs.filter((m) => m.t === "error").length,
    artifactsDir: SHOTS_DIR,
  });

  await browser.close();
}

main().catch(async (err) => {
  log("FATAL", "fail", err.message, { stack: err.stack?.split("\n").slice(0, 5) });
  process.exit(2);
});
