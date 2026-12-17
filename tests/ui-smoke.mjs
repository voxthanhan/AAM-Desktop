import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const playwrightPath = process.env.AAM_PLAYWRIGHT_MODULE;
const { chromium } = playwrightPath ? await import(pathToFileURL(playwrightPath).href) : await import("playwright-core");
const edge = process.env.AAM_TEST_BROWSER ??
  join(process.env["ProgramFiles(x86)"] ?? "C:/Program Files (x86)", "Microsoft/Edge/Application/msedge.exe");
const server = createServer(async (request, response) => {
  const path = request.url === "/" ? "index.html" : request.url?.slice(1);
  if (!path || !/^(index\.html|assets\/[\w-]+\.(css|js))$/.test(path)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const extension = path.split(".").at(-1);
    const mime = { html: "text/html", css: "text/css", js: "application/javascript" }[extension];
    response.writeHead(200, { "Content-Type": `${mime}; charset=utf-8` }).end(await readFile(new URL(`../dist/${path}`, import.meta.url)));
  } catch {
    response.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");

let browser;
try {
  browser = await chromium.launch({ executablePath: edge, headless: true, chromiumSandbox: true });
  const page = await browser.newPage({ viewport: { width: 1320, height: 820 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const ids = ["gmail", "chatgpt", "claude", "antigravity", "gemini", "ai_studio"];
    const names = ["Gmail", "ChatGPT", "Claude", "Antigravity", "Gemini", "AI Studio"];
    const services = ids.map((id, index) => ({ id, name: names[index], native: index > 0 && index < 4 }));
    const accounts = [
      ["work", "Công việc", "work@example.invalid", "Nhóm công việc", "#2663eb", "edge"],
      ["research", "Nghiên cứu", "lab@example.invalid", "Nghiên cứu", "#9554cb", "chrome"],
      ["personal", "Cá nhân", "home@example.invalid", "", "#238260", "edge"],
    ].map(([id, display_name, email, group_name, color, engine], index) => ({
      id, alias: id, display_name, email, group_name, color, pinned: index === 0, archived_at: null,
      profile: { id: `profile-${id}`, engine, account_id: id, lifecycle: "active" },
      identities: ids.map((service_id, serviceIndex) => ({
        id: `${id}-${service_id}`, account_id: id, service_id, expected_email: null,
        workspace_label: "", enabled: true, preferred_mode: "web",
        web_confirmed_at: index === 0 && serviceIndex < 3 ? "2026-12-17T08:00:00Z" : null,
        native_confirmed_at: null, binding: index === 0 && serviceIndex === 1
          ? { id: "binding", environment_id: "local", installation_id: "app" } : null,
      })),
    }));
    const data = {
      settings: { default_engine: "edge", theme: "light", language: "vi", shortcut: "Ctrl+Alt+Space",
        close_to_tray: true, privacy: false, cards: false, show_optional_services: false, log_days: 30,
        retention_days: 30, backup_count: 5, concurrency: 2, onboarded: true },
      app_version: "1.1.1", services, accounts, activity: [], subscriptions: [],
      legacy_available: false, shortcut_ready: true,
      environments: [{ id: "local", label: "Windows Local", current: true }],
      workspaces: [{ id: "workspace", name: "Công việc", description: "", pinned: true,
        items: [{ identity_id: "work-gmail", mode: "web", environment_id: null }] }],
    };
    window.isTauri = true;
    window.launchRequests = [];
    window.updateInstalls = [];
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      async invoke(command, args) {
        if (command.startsWith("plugin:event")) return 1;
        if (command === "get_dashboard") return structuredClone(data);
        if (command === "discover_apps") return { browsers: ["edge", "chrome"], candidates: [], native_error: null };
        if (command === "check_update") return { version: "1.2.0", notes: "Fixture release" };
        if (command === "install_update") {
          window.updateInstalls.push(args.version);
          if (window.updateInstalls.length === 1) throw "UPDATE_DOWNLOAD_FAILED";
          return;
        }
        if (command === "update_settings") { data.settings = args.settings; return; }
        if (command === "launch") {
          window.launchRequests.push(args.request);
          return { request_id: args.request.request_id, status: "dispatched", error_code: null };
        }
        throw new Error(`Unexpected IPC ${command}`);
      },
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByRole("heading", { name: "Tài khoản & ứng dụng" }).waitFor();
  assert.equal(await page.locator("tbody tr").count(), 3);
  const screenshots = process.env.AAM_TEST_SCREENSHOTS;
  if (screenshots) await page.screenshot({ path: join(screenshots, "aam-overview.png") });
  await page.getByRole("button", { name: "Web · ChatGPT · Công việc · work@example.invalid", exact: true }).click();
  await page.waitForFunction(() => window.launchRequests.length === 1);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("textbox", { name: "Tìm mục mở nhanh" });
  await palette.fill("nghien claude window");
  await palette.press("Enter");
  await page.waitForFunction(() => window.launchRequests.length === 2);
  const requests = await page.evaluate(() => window.launchRequests);
  assert.equal(requests[0].identity_id, "work-chatgpt");
  assert.equal(requests[1].identity_id, "research-claude");
  assert.equal(requests[1].mode, "window");
  await page.getByRole("button", { name: "Thẻ", exact: true }).click();
  await page.locator(".card-layout.shown-by-choice").waitFor();
  await page.getByRole("button", { name: "Ma trận", exact: true }).click();
  await page.locator(".matrix").waitFor();
  await page.setViewportSize({ width: 500, height: 700 });
  assert.equal(await page.locator(".card-layout").isVisible(), true);
  assert.equal(await page.locator(".matrix").isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (screenshots) await page.screenshot({ path: join(screenshots, "aam-compact.png") });
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  await page.getByRole("heading", { name: "Cài đặt", exact: true }).waitFor();
  await page.getByRole("combobox", { name: /Giao diện/ }).selectOption("dark");
  await page.getByRole("combobox", { name: /Ngôn ngữ/ }).selectOption("en");
  await page.getByRole("button", { name: "Lưu cài đặt", exact: true }).click();
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  assert.deepEqual(await page.evaluate(() => window.updateInstalls), []);
  const installUpdate = page.getByRole("button", { name: "Download and install 1.2.0" });
  await installUpdate.click();
  await page.getByText("Could not download or verify the update package.").waitFor();
  await installUpdate.click();
  assert.deepEqual(await page.evaluate(() => window.updateInstalls), ["1.2.0", "1.2.0"]);
  assert.deepEqual(errors, []);
  console.log("Edge UI smoke passed: layout, Quick Launch, settings, and confirmation and retry for updates.");
} finally {
  await browser?.close();
  server.close();
}
