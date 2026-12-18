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
      ["archive", "Dự án cũ", "archive@example.invalid", "Dự án", "#986042", "edge"],
    ].map(([id, display_name, email, group_name, color, engine], index) => ({
      id, alias: id, display_name, email, group_name, color, pinned: index === 0,
      archived_at: id === "archive" ? "2026-12-16T08:00:00Z" : null,
      profile: { id: `profile-${id}`, engine, account_id: id, lifecycle: "active" },
      identities: ids.map((service_id, serviceIndex) => ({
        id: `${id}-${service_id}`, account_id: id, service_id, expected_email: null,
        workspace_label: "", enabled: id !== "personal" || !["chatgpt", "claude"].includes(service_id), preferred_mode: "web",
        web_confirmed_at: index === 0 && serviceIndex < 4 ? "2026-12-17T08:00:00Z" : null,
        native_confirmed_at: null, binding: index === 0 && serviceIndex === 1
          ? { id: "binding", environment_id: "local", installation_id: "app" } : null,
      })),
    }));
    const firstRun = location.hash === "#setup";
    const data = {
      settings: { default_engine: "edge", theme: "light", language: "vi", shortcut: "Ctrl+Alt+Space",
        close_to_tray: true, privacy: false, cards: false, show_optional_services: false, log_days: 30,
        retention_days: 30, backup_count: 5, concurrency: 2, onboarded: !firstRun },
      app_version: "1.1.3", services, accounts: firstRun ? [] : accounts, activity: [], subscriptions: [],
      legacy_available: false, shortcut_ready: true,
      environments: [{ id: "local", label: "Windows Local", current: true }],
      workspaces: [{ id: "workspace", name: "Công việc", description: "", pinned: true,
        items: [{ identity_id: "work-gmail", mode: "web", environment_id: null }] }],
    };
    window.isTauri = true;
    window.launchRequests = [];
    window.enableRequests = [];
    window.confirmations = [];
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
        if (command === "create_account") {
          const id = "new-account";
          data.accounts.push({ ...args.input, id, archived_at: null,
            profile: { id: "new-profile", engine: args.engine, account_id: id, lifecycle: "active" },
            identities: ids.map(service_id => ({ id: `${id}-${service_id}`, account_id: id, service_id,
              expected_email: null, workspace_label: "", enabled: args.services?.includes(service_id) ?? true,
              preferred_mode: "web", web_confirmed_at: null, native_confirmed_at: null, binding: null })) });
          return id;
        }
        if (command === "preflight_launch") return { confirmation_needed: args.request.mode === "native", error_code: null };
        if (command === "enable_identity") {
          window.enableRequests.push(args.id);
          if (args.id === "personal-chatgpt" && window.enableRequests.length === 1) throw "DB_BUSY";
          const identity = data.accounts.flatMap(account => account.identities).find(identity => identity.id === args.id);
          identity.enabled = true;
          return;
        }
        if (command === "launch") {
          window.launchRequests.push({ ...args.request, acknowledge: args.acknowledge });
          const identity = data.accounts.flatMap(account => account.identities).find(identity => identity.id === args.request.identity_id);
          if (!identity?.enabled) return { request_id: args.request.request_id, status: "failed", error_code: "INACTIVE" };
          if (args.request.identity_id === "research-claude" && args.request.mode === "web" && window.launchRequests.length === 3) {
            return { request_id: args.request.request_id, status: "failed", error_code: "BROWSER_NOT_FOUND" };
          }
          const retryTarget = firstRun ? "new-account-claude" : "personal-chatgpt";
          if (args.request.identity_id === retryTarget && window.launchRequests.filter(request => request.identity_id === retryTarget).length === 1) {
            return { request_id: args.request.request_id, status: "failed", error_code: "BROWSER_NOT_FOUND" };
          }
          return { request_id: args.request.request_id, status: "dispatched", error_code: null };
        }
        if (command === "confirm_identity") {
          const identity = data.accounts.flatMap(account => account.identities).find(identity => identity.id === args.identity_id);
          identity[args.mode === "native" ? "native_confirmed_at" : "web_confirmed_at"] = args.confirmed ? new Date().toISOString() : null;
          window.confirmations.push(args);
          return;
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
  const visibleRows = page.locator(".matrix tbody tr");
  await visibleRows.filter({ hasText: "Công việc" }).getByText("4/4", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Tài khoản đã ghim/ }).click();
  assert.equal(await visibleRows.count(), 1);
  await page.getByRole("status").filter({ hasText: "Hiển thị 1/3 tài khoản" }).waitFor();
  await page.getByRole("group", { name: "Lọc theo trạng thái tài khoản" }).getByRole("button", { name: /^Cần xác nhận Web/ }).click();
  assert.equal(await visibleRows.count(), 2);
  assert.equal(await visibleRows.filter({ hasText: "Công việc" }).count(), 0);
  await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
  const accountSearch = page.getByRole("textbox", { name: "Tìm tài khoản" });
  await accountSearch.fill("@work");
  assert.equal(await visibleRows.count(), 1);
  await page.getByRole("button", { name: "Xóa tìm kiếm" }).click();
  await page.getByRole("combobox", { name: "Nhóm tài khoản" }).selectOption("Nghiên cứu");
  assert.equal(await visibleRows.count(), 1);
  await visibleRows.getByText("lab@example.invalid").waitFor();
  await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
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
  const research = page.getByRole("row", { name: /Nghiên cứu/ });
  await research.getByRole("cell").filter({ has: page.getByRole("button", { name: /^Web · Claude/ }) })
    .getByRole("button", { name: "Đăng nhập / xác nhận" }).click();
  const webSignIn = page.getByRole("dialog", { name: "Đăng nhập dịch vụ · Nghiên cứu" });
  await webSignIn.getByText("lab@example.invalid").waitFor();
  await webSignIn.getByRole("button", { name: "Mở Claude" }).click();
  await webSignIn.getByRole("alert").getByText(/Không tìm thấy trình duyệt/).waitFor();
  await webSignIn.getByRole("button", { name: "Mở Claude" }).click();
  await webSignIn.getByRole("status").filter({ hasText: "Đã gửi yêu cầu mở" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.confirmations), []);
  await webSignIn.getByRole("button", { name: "Tôi thấy đúng email" }).click();
  await webSignIn.getByRole("button", { name: /Claude · Web Đã xác nhận/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.confirmations[0]), {
    identity_id: "research-claude", mode: "web", context_id: "profile-research", confirmed: true,
  });
  await webSignIn.getByRole("button", { name: "Đóng", exact: true }).click();
  await research.getByRole("button", { name: "Web đã xác nhận" }).waitFor();

  await page.getByRole("button", { name: "Native · ChatGPT · Công việc · work@example.invalid" }).click();
  const nativeSignIn = page.getByRole("dialog", { name: "Đăng nhập dịch vụ · Công việc" });
  assert.equal(await nativeSignIn.getByRole("button", { name: /ChatGPT · Ứng dụng Windows Chưa xác nhận/ }).getAttribute("aria-expanded"), "true");
  assert.equal(await page.evaluate(() => window.launchRequests.length), 4);
  await nativeSignIn.getByRole("button", { name: "Mở ChatGPT" }).click();
  await nativeSignIn.getByRole("status").filter({ hasText: "Đã gửi yêu cầu mở" }).waitFor();
  await nativeSignIn.getByRole("button", { name: "Tôi thấy đúng email" }).click();
  await nativeSignIn.getByRole("button", { name: /ChatGPT · Ứng dụng Windows Đã xác nhận/ }).waitFor();
  const nativeLaunch = await page.evaluate(() => window.launchRequests.at(-1));
  assert.equal(nativeLaunch.mode, "native");
  assert.equal(nativeLaunch.environment_id, "local");
  assert.equal(nativeLaunch.acknowledge, true);
  assert.deepEqual(await page.evaluate(() => window.confirmations.at(-1)), {
    identity_id: "work-chatgpt", mode: "native", context_id: "binding", confirmed: true,
  });
  await nativeSignIn.getByRole("button", { name: "Xóa xác nhận" }).click();
  await nativeSignIn.getByRole("button", { name: /ChatGPT · Ứng dụng Windows Chưa xác nhận/ }).waitFor();
  await nativeSignIn.getByRole("button", { name: /ChatGPT · Web Đã xác nhận/ }).waitFor();
  await nativeSignIn.getByRole("button", { name: "Đóng", exact: true }).click();

  const enableChatGPT = page.getByRole("button", { name: /^Bật và mở · ChatGPT · Cá nhân/ });
  await enableChatGPT.click();
  await page.getByRole("alert").getByText(/Dữ liệu đang bận/).waitFor();
  assert.equal(await page.evaluate(() => window.launchRequests.some(request => request.identity_id === "personal-chatgpt")), false);
  await enableChatGPT.click();
  await page.getByRole("alert").getByText(/Đã bật dịch vụ.*Không tìm thấy trình duyệt/).waitFor();
  await page.getByRole("button", { name: /^Thử mở lại · ChatGPT · Cá nhân/ }).click();
  await page.getByRole("button", { name: /^Web · ChatGPT · Cá nhân/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.enableRequests), ["personal-chatgpt", "personal-chatgpt"]);
  assert.deepEqual(await page.evaluate(() => window.launchRequests.filter(request => request.identity_id === "personal-chatgpt")
    .map(request => [request.mode, request.environment_id])), [["web", null], ["web", null]]);
  await page.getByRole("button", { name: /^Bật và mở · Claude · Cá nhân/ }).waitFor();
  if (screenshots && await page.locator(".toast button").isVisible()) await page.locator(".toast button").click();

  await page.getByRole("button", { name: "Thẻ", exact: true }).click();
  await page.locator(".card-layout.shown-by-choice").waitFor();
  if (screenshots) await page.screenshot({ path: join(screenshots, "aam-cards.png") });
  await page.getByRole("button", { name: "Ma trận", exact: true }).click();
  await page.locator(".matrix").waitFor();
  await page.getByRole("button", { name: "Tài khoản", exact: true }).click();
  const profiles = page.locator(".profile-layout article");
  await profiles.getByText("work@example.invalid").waitFor();
  assert.equal(await profiles.count(), 3);
  await profiles.filter({ hasText: "Công việc" }).getByText("4/6", { exact: true }).waitFor();
  if (screenshots) await page.screenshot({ path: join(screenshots, "aam-accounts.png") });
  await page.getByRole("button", { name: /^Đã lưu trữ/ }).click();
  await profiles.getByRole("heading", { name: "Dự án cũ" }).waitFor();
  assert.equal(await profiles.count(), 1);
  assert.equal(await profiles.getByRole("button", { name: "Đăng nhập dịch vụ" }).count(), 0);
  await page.getByRole("button", { name: /^Đang dùng/ }).click();
  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await profiles.first().evaluate(card => card.scrollWidth <= card.clientWidth), true);
  await page.getByRole("button", { name: "Tổng quan", exact: true }).click();
  await page.setViewportSize({ width: 500, height: 700 });
  assert.equal(await page.locator(".card-layout").isVisible(), true);
  assert.equal(await page.locator(".matrix").isVisible(), false);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (screenshots) await page.screenshot({ path: join(screenshots, "aam-compact.png") });

  await page.getByRole("button", { name: "Thêm tài khoản", exact: true }).click();
  const accountForm = page.getByRole("dialog", { name: "Thêm tài khoản" });
  await accountForm.getByRole("textbox", { name: "Tên hiển thị" }).fill("Tài khoản mới");
  await accountForm.getByRole("textbox", { name: "Email" }).fill("new@example.invalid");
  await accountForm.getByRole("textbox", { name: /Alias/ }).fill("new");
  await accountForm.getByRole("button", { name: "Tạo tài khoản", exact: true }).click();
  const accountSignIn = page.getByRole("dialog", { name: "Đăng nhập dịch vụ · Tài khoản mới" });
  await accountSignIn.getByRole("button", { name: "Mở Claude", exact: true }).click();
  await accountSignIn.getByRole("status").filter({ hasText: "Đã gửi yêu cầu mở" }).waitFor();
  assert.equal(await page.evaluate(() => window.launchRequests.at(-1).identity_id), "new-account-claude");
  await accountSignIn.getByRole("button", { name: "Đóng", exact: true }).click();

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
  await page.getByRole("button", { name: "Accounts", exact: true }).click();
  await page.getByRole("group", { name: "Account status" }).waitFor();
  await page.getByRole("heading", { name: "Công việc" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  await page.goto(`http://127.0.0.1:${server.address().port}/#setup`);
  await page.reload();
  const setup = page.getByRole("dialog", { name: "Thiết lập AAM Desktop" });
  await setup.getByRole("textbox", { name: "Tên hiển thị" }).fill("Cá nhân mới");
  await setup.getByRole("textbox", { name: "Email" }).fill("new@example.invalid");
  await setup.getByRole("textbox", { name: /Alias/ }).fill("new");
  await setup.getByRole("checkbox", { name: "Claude", exact: true }).uncheck();
  await setup.getByRole("button", { name: "Tạo và tiếp tục" }).click();
  assert.equal(await setup.getByRole("button", { name: /Claude · Web/ }).count(), 0);
  await setup.getByRole("button", { name: "Bật và mở Claude" }).click();
  await setup.getByRole("alert").getByText(/Đã bật dịch vụ.*Không tìm thấy trình duyệt/).waitFor();
  await setup.getByRole("button", { name: "Thử mở lại Claude", exact: true }).click();
  await setup.getByRole("status").filter({ hasText: "Đã gửi yêu cầu mở" }).waitFor();
  await setup.getByRole("button", { name: "Mở Claude", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.enableRequests), ["new-account-claude"]);
  assert.deepEqual(await page.evaluate(() => window.launchRequests.map(request => [request.identity_id, request.mode])),
    [["new-account-claude", "web"], ["new-account-claude", "web"]]);
  await setup.getByRole("button", { name: "Mở Gmail" }).click();
  await setup.getByRole("status").filter({ hasText: "Đã gửi yêu cầu mở" }).waitFor();
  await setup.getByRole("button", { name: "Tôi thấy đúng email" }).click();
  await setup.getByRole("button", { name: /Gmail · Web Đã xác nhận/ }).waitFor();
  await setup.getByRole("button", { name: "Hoàn tất thiết lập" }).click();
  await page.getByRole("button", { name: "Tài khoản", exact: true }).click();
  await page.getByRole("button", { name: "Đăng nhập dịch vụ" }).click();
  const newAccountSignIn = page.getByRole("dialog", { name: "Đăng nhập dịch vụ · Cá nhân mới" });
  await newAccountSignIn.getByRole("button", { name: /Gmail · Web Đã xác nhận/ }).waitFor();
  await newAccountSignIn.getByRole("button", { name: /ChatGPT · Web Chưa xác nhận/ }).waitFor();
  await newAccountSignIn.getByRole("button", { name: "Mở Claude", exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Edge UI smoke passed: layout, Quick Launch, enable and open, sign-in, setup, settings, and update retry.");
} finally {
  await browser?.close();
  server.close();
}
