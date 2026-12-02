import { chromium } from "@playwright/test";
import ts from "typescript";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { fixtureApi, organizationId, projectId, routes, sizes, storageDrafts, user } from "./fixtures.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const args = process.argv.slice(2);
const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const phase = option("--phase", "after");
const checksOnly = args.includes("--checks-only");
const baseUrl = option("--base-url", "http://localhost:5173");
const output = path.join(root, "docs/responsive-audit", phase);
const selectedWidths = option("--widths", sizes.join(",")).split(",").map(Number);
const selectedRoutes = option("--routes", routes.join(",")).split(",");
const selectedHeights = option("--heights", "").split(",").filter(Boolean).map(Number);
assert(selectedHeights.length === 0 || selectedHeights.length === selectedWidths.length, "Provide one height for each selected width");
assert(selectedHeights.every(height => Number.isInteger(height) && height > 0), "Heights must be positive integers");
const viewportHeight = width => selectedHeights.length ? selectedHeights[selectedWidths.indexOf(width)] : width >= 1366 ? 900 : width >= 768 ? 1024 : 844;
const viewports = selectedWidths.map(width => ({ width, height: viewportHeight(width) }));
await mkdir(output, { recursive: true });
if (args.includes("--report-only")) {
  const evidenceRoot = path.join(root, "docs/responsive-audit");
  const before = JSON.parse(await readFile(path.join(evidenceRoot, "before/results.json"), "utf8"));
  const after = JSON.parse(await readFile(path.join(evidenceRoot, "after/results.json"), "utf8"));
  const functional = JSON.parse(await readFile(path.join(evidenceRoot, "after/functional-results.json"), "utf8"));
  assert.equal(after.length, routes.length * sizes.length);
  assert.equal(before.length, routes.length * sizes.length);
  assert.equal(new Set(after.map(record => `${record.width}:${record.route}`)).size, after.length);
  assert.equal(functional.length, 19);
  assert(functional.every(check => check.passed));
  const lines = ["# Responsive Screenshot Index", "", "All links refer to the final indexed captures. Before uses unchanged commit 5950dc3; after uses the fixed local frontend. Populated API fixtures are synthetic.", "", "Widths are CSS pixels. Before failures are intentionally retained. See results.json in each phase for metrics and interactions.", ""];
  let images = 0;
  for (const route of routes) {
    lines.push(`## ${route.replace(projectId, ":projectId")}`, "", "| Width | Before States | After States |", "| --- | --- | --- |");
    for (const width of sizes) {
      const matching = [before.find(record => record.route === route && record.width === width), after.find(record => record.route === route && record.width === width)];
      assert(matching.every(Boolean));
      assert(matching.every(record => record.states.some(state => state.state === "page")));
      const cells = [];
      for (const [index, record] of matching.entries()) {
        if (index === 1) {
          assert.deepEqual(record.errors, []);
          assert.deepEqual(record.unknownRequests, []);
          assert(record.states.every(state => !state.majorFailure && !state.metrics.smallTargets.length));
          assert(record.interactions.every(interaction => interaction.passed));
        }
        const phaseName = index === 0 ? "before" : "after";
        for (const state of record.states) {
          const bytes = await readFile(path.join(evidenceRoot, phaseName, state.screenshot));
          assert.equal(bytes.subarray(1, 4).toString(), "PNG");
          if (index === 1) assert.equal(bytes.readUInt32BE(16), width);
          images++;
        }
        cells.push(record.states.map(state => `[${state.state}](${phaseName}/${state.screenshot})`).join("; "));
      }
      lines.push(`| ${width} | ${cells[0]} | ${cells[1]} |`);
    }
    lines.push("");
  }
  await writeFile(path.join(evidenceRoot, "screenshot-index.md"), lines.join("\n"));
  console.log(JSON.stringify({ validatedRouteViewportPairs: after.length, validatedScreenshots: images, functionalChecks: functional.length, index: "docs/responsive-audit/screenshot-index.md" }, null, 2));
  process.exit(0);
}
const sourceInspection = [];
const permissions = new Set();
async function inspect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) await inspect(filename);
    else if (/\.(tsx?|css)$/.test(entry.name)) {
      const text = await readFile(filename, "utf8");
      const constraints = [];
      if (/\.tsx?$/.test(entry.name)) {
        const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, entry.name.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
        const visit = node => {
          if (ts.isStringLiteral(node) && /^[a-z]+\.[a-z]+$/.test(node.text)) permissions.add(node.text);
          if (ts.isPropertyAssignment(node) && /^(width|minWidth|maxWidth|height|gridTemplateColumns|overflow|position)$/.test(node.name.getText(source))) constraints.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, property: node.name.getText(source), value: node.initializer.getText(source) });
          ts.forEachChild(node, visit);
        };
        visit(source);
      }
      sourceInspection.push({ file: path.relative(root, filename).replaceAll("\\", "/"), lines: text.split("\n").length, constraints });
    }
  }
}
await inspect(path.join(root, "frontend/src"));
user.permissions = [...permissions];
await writeFile(path.join(output, "source-inspection.json"), JSON.stringify(sourceInspection, null, 2));
const token = `synthetic.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.not-a-real-signature`;
const browser = await chromium.launch();
const results = args.includes("--resume") ? JSON.parse(await readFile(path.join(output, "results.json"), "utf8")).filter(record => selectedWidths.includes(record.width) && record.height === viewportHeight(record.width) && selectedRoutes.includes(record.route) && !record.errors.length && !record.unknownRequests.length && !record.states.some(state => state.majorFailure || state.metrics.smallTargets.length) && !record.interactions.some(interaction => !interaction.passed)) : [];

async function measure(page) {
  return page.evaluate(() => {
    const viewport = innerWidth;
    const shown = element => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0;
    };
    const escapes = [];
    for (const element of document.querySelectorAll(".content *, .topbar *, .login-card *, .modal *")) {
      if (!shown(element)) continue;
      const box = element.getBoundingClientRect();
      if (box.left >= -1 && box.right <= viewport + 1) continue;
      let container = element.parentElement;
      let scrollable = false;
      while (container && container !== document.body) {
        const style = getComputedStyle(container);
        const bounds = container.getBoundingClientRect();
        if (["auto", "scroll"].includes(style.overflowX) && bounds.left >= -1 && bounds.right <= viewport + 1) { scrollable = true; break; }
        container = container.parentElement;
      }
      if (!scrollable) escapes.push({ tag: element.tagName, class: element.className, text: (element.textContent ?? "").trim().slice(0, 70), left: Math.round(box.left), right: Math.round(box.right) });
    }
    const smallTargets = [];
    for (const element of document.querySelectorAll("button, a.nav-item, a.btn, .tabs .tab, input:not([type=hidden]), select")) {
      if (!shown(element) || element.disabled || element.closest(".sidebar") && !shown(element.closest(".sidebar"))) continue;
      const target = element.matches("input[type=checkbox],input[type=radio]") ? element.closest("label") ?? element : element;
      const box = target.getBoundingClientRect();
      if (viewport <= 768 && (box.width < 40 || box.height < 40)) smallTargets.push((element.getAttribute("aria-label") || element.textContent || element.getAttribute("placeholder") || element.tagName).trim().slice(0, 70));
    }
    const overlaps = [];
    for (const group of document.querySelectorAll(".head-actions,.row-actions,.filter-bar,.modal-foot,.cal-nav,.tabs,.sheet-row,.lines-editor-row,.bom-component-row,.stock-line-row")) {
      const controls = [...group.children].filter(shown);
      for (let first = 0; first < controls.length; first++) for (let second = first + 1; second < controls.length; second++) {
        const left = controls[first].getBoundingClientRect();
        const right = controls[second].getBoundingClientRect();
        if (Math.min(left.right, right.right) - Math.max(left.left, right.left) > 2 && Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top) > 2) overlaps.push(`${controls[first].textContent.trim().slice(0, 30)} / ${controls[second].textContent.trim().slice(0, 30)}`);
      }
    }
    const modals = [...document.querySelectorAll(".modal")].map(element => {
      const box = element.getBoundingClientRect();
      const body = element.querySelector(".modal-body");
      const controlsFit = [...element.querySelectorAll(".modal-head button,.modal-foot button")].filter(shown).every(control => { const bounds = control.getBoundingClientRect(); return bounds.top >= -1 && bounds.bottom <= innerHeight + 1; });
      return { fits: box.left >= -1 && box.right <= viewport + 1 && box.top >= -1 && box.bottom <= innerHeight + 1 && controlsFit, bodyOverflow: body ? body.scrollWidth > body.clientWidth + 1 : false };
    });
    const textClipped = [...document.querySelectorAll("button,.page-title,.modal-head h3,.brand-name,.sheet-row > span,.lines-editor-head > *")].filter(shown).filter(element => element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).textOverflow !== "ellipsis").map(element => element.textContent.trim().slice(0, 70));
    return { documentOverflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) > viewport + 1, escapes: escapes.slice(0, 12), smallTargets: [...new Set(smallTargets)].slice(0, 15), overlaps, modals, textClipped, tables: document.querySelectorAll("table").length };
  });
}
function failed(metrics) {
  return metrics.documentOverflow || metrics.escapes.length || metrics.overlaps.length || metrics.modals.some(modal => !modal.fits || modal.bodyOverflow) || metrics.textClipped.length;
}
async function snapshot(page, record, state) {
  await page.locator(".spinner,.skeleton").first().waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready);
  const metrics = await measure(page);
  const filename = `${record.slug}-${record.width}-${state}.png`;
  await page.screenshot({ path: path.join(output, filename), fullPage: true, animations: "disabled" });
  record.states.push({ state, screenshot: filename, metrics, majorFailure: !!failed(metrics) });
  const localScroll = await page.locator(".table-wrap,.table-scroll,.lines-editor,.sheet-rows").evaluateAll(elements => elements.filter(element => element.scrollWidth > element.clientWidth + 1).map(element => {
    const previous = element.scrollLeft;
    element.scrollLeft = element.scrollWidth;
    const reached = element.scrollLeft > 0;
    element.scrollLeft = previous;
    return reached;
  }));
  if (localScroll.length) record.interactions.push({ name: `local-horizontal-scroll:${state}`, passed: localScroll.every(Boolean) });
  if (phase !== "before" && state === "page") {
    const scroll = page.locator(".table-wrap[tabindex],.table-scroll[tabindex]").first();
    if (await scroll.count() && await scroll.evaluate(element => element.scrollWidth > element.clientWidth + 1)) {
      const previous = await scroll.evaluate(element => { const previous = element.scrollLeft; element.scrollLeft = 0; return previous; });
      await scroll.focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(() => [...document.querySelectorAll(".table-wrap,.table-scroll")].some(element => element === document.activeElement && element.scrollLeft > 0));
      record.interactions.push({ name: "keyboard-table-scroll", passed: true });
      await scroll.evaluate((element, previous) => { element.scrollLeft = previous; element.blur(); }, previous);
    }
  }
}
async function dismissModal(page) {
  try {
  const modal = page.locator(".modal").last();
  const close = modal.locator(".modal-head button.icon-btn").last();
  if (await close.count()) await close.click({ timeout: 1500 });
  else {
    const cancel = modal.getByRole("button", { name: /^(Cancel|Close|Back)$/ }).last();
    if (await cancel.count()) await cancel.click({ timeout: 1500 });
    else await page.keyboard.press("Escape");
  }
  return true;
  } catch (error) {
    if (phase !== "before") throw error;
    await page.reload({ waitUntil: "networkidle" });
    return false;
  }
}
const modalButtons = {
  "/projects": [/New Project|Create Project|Add Project/, /Files/],
  [`/projects/${projectId}`]: [/^Edit$/, /New Task/, /\+ Sub/],
  "/requirements": [/New Requirement|Add Requirement/, /Edit \/ Documents/, /Convert/],
  "/planning": [/Plan Workspace/],
  "/clients": [/Add Client|New Client/, /^Edit$/],
  "/employees": [/Add Employee|New Employee|Add User/, /^Edit$/],
  "/inventory/items": [/New Item|Add Item/, /Category/, /^Edit$/],
  "/inventory/warehouses": [/Add Warehouse|New Warehouse/, /^Edit$/],
  "/inventory/suppliers": [/Add Supplier|New Supplier/, /^Edit$/],
  "/inventory/stock": [/\+ Receive/, /^Issue$/, /^Transfer$/, /^Adjust$/],
  "/inventory/requests": [/^Create PO$/, /^Ready to Ship$/],
  "/inventory/production": [/Mark completed/],
  "/inventory/purchase-orders": [/New PO/, /^Edit draft$/, /^Mark ordered$/, /^Reject$/],
  "/shipment": [/Dispatch/, /Documents/],
  "/profile": [/Reset Password/]
};
async function validateForm(page, record, name) {
  const form = page.locator("form.modal").last();
  if (!await form.count()) return;
  const field = form.locator("input[required]:not([disabled]):not([readonly])").first();
  const saved = await field.count() ? await field.inputValue() : null;
  if (saved !== null) await field.fill("");
  if (!await form.evaluate(element => element.checkValidity())) {
    const submits = form.locator(".modal-foot button:not([type=button])");
    const writeCount = record.writes.length;
    if (await submits.count() && await submits.last().isEnabled()) {
      try {
        await submits.last().click({ timeout: 1500 });
        record.interactions.push({ name: `required-validation:${name}`, passed: record.writes.length === writeCount && !await form.evaluate(element => element.checkValidity()) });
      } catch (error) {
        if (phase !== "before") throw error;
        record.interactions.push({ name: `required-validation:${name}`, passed: false, reason: "Validation submit control unreachable" });
      }
    }
  }
  if (saved !== null) await field.fill(saved);
}
try {
  for (const width of selectedWidths) {
    for (const routePath of checksOnly ? [] : selectedRoutes) {
      if (results.some(record => record.width === width && record.route === routePath)) continue;
      const height = viewportHeight(width);
      const context = await browser.newContext({ viewport: { width, height }, acceptDownloads: true });
      const page = await context.newPage();
      const record = { route: routePath, slug: routePath.replace(/^\//, "").replaceAll("/", "-") || "root", width, height, states: [], errors: [], interactions: [], unknownRequests: [], writes: [] };
      page.on("pageerror", error => record.errors.push(error.message));
      page.on("dialog", dialog => dialog.dismiss());
      await context.route("**/api/v1/**", async intercepted => {
        const request = intercepted.request();
        const url = new URL(request.url());
        const apiPath = url.pathname.split("/api/v1")[1];
        let body;
        try { body = request.postDataJSON(); } catch {}
        if (!["GET", "OPTIONS"].includes(request.method())) record.writes.push({ method: request.method(), path: apiPath, body });
        const response = fixtureApi(apiPath, request.method(), body);
        if (response.unknown) record.unknownRequests.push(`${request.method()} ${apiPath}`);
        await intercepted.fulfill({ status: response.status ?? 200, contentType: response.contentType ?? "application/json", body: response.text ?? (response.json ? JSON.stringify(response.json) : "") });
      });
      await context.addInitScript(({ authUser, authToken, drafts, orgId, publicPage }) => {
        if (publicPage) { localStorage.clear(); return; }
        localStorage.setItem("erp_token", authToken);
        localStorage.setItem("erp_user", JSON.stringify(authUser));
        localStorage.setItem(`erp_requirements_${orgId}`, JSON.stringify(drafts));
      }, { authUser: user, authToken: token, drafts: storageDrafts, orgId: organizationId, publicPage: routePath === "/login" });
      try {
        const response = await page.goto(`${baseUrl}${routePath}`, { waitUntil: "networkidle", timeout: 30000 });
        if (!response?.ok()) throw new Error(`Route document returned HTTP ${response?.status()}`);
        await page.locator("#root > *").first().waitFor({ state: "visible", timeout: 10000 });
        if (new URL(page.url()).pathname !== routePath) throw new Error(`Unexpected route redirect to ${new URL(page.url()).pathname}`);
        await snapshot(page, record, "page");
        if (routePath !== "/login" && width <= 900) {
          const toggle = page.getByRole("button", { name: "Open navigation", exact: true });
          if (!await toggle.count()) record.interactions.push({ name: "mobile-navigation", passed: false, reason: "No mobile navigation control" });
          else {
            await toggle.click();
            await snapshot(page, record, "navigation");
            await page.keyboard.press("Escape");
            const closed = await page.locator(".sidebar").evaluate(element => getComputedStyle(element).visibility === "hidden");
            await toggle.click();
            await page.locator(".sidebar a[href='/dashboard']").click();
            record.interactions.push({ name: "mobile-navigation", passed: closed && new URL(page.url()).pathname === "/dashboard" });
            await page.goto(`${baseUrl}${routePath}`, { waitUntil: "networkidle" });
          }
        }
        const filter = page.locator("input.filter-search").first();
        if (await filter.count()) {
          await filter.fill("nonmatching-responsive-audit-filter");
          await snapshot(page, record, "filtered");
          await filter.fill("");
          record.interactions.push({ name: "filter-input", passed: true });
        }
        if (routePath === "/login") {
          await page.locator("input").nth(0).fill("INCORRECT");
          await page.locator("input").nth(1).fill("responsive@example.test");
          await page.locator("input[type=password]").fill("Synthetic-Audit-Password1");
          await page.getByRole("button", { name: "Sign in", exact: true }).click();
          await page.locator(".form-error").waitFor();
          await snapshot(page, record, "validation");
          record.interactions.push({ name: "login-error", passed: (await page.locator(".form-error").innerText()).includes("Organization") });
        }
        if (["/clients", "/employees", "/inventory/requests", "/inventory/purchase-orders"].includes(routePath)) {
          const row = page.locator(".content tbody tr.clickable td").first();
          if (!await row.count()) throw new Error("Expected populated record detail control was not rendered");
          await row.click({ timeout: 2000 });
          await page.locator(".modal").last().waitFor({ state: "visible" });
          await snapshot(page, record, "record-detail");
          record.interactions.push({ name: "record-detail-dismiss", passed: await dismissModal(page) });
        }
        if (routePath !== "/inventory/production") {
          const tabNames = await page.locator(".content .tabs .tab").allTextContents();
          for (const tabName of tabNames) {
            await page.locator(".content .tabs .tab").filter({ hasText: tabName }).first().click({ timeout: 2000 });
            await snapshot(page, record, `tab-${record.states.length}`);
            record.interactions.push({ name: `tab:${tabName}`, passed: true });
          }
          if (tabNames.length) await page.locator(".content .tabs .tab").filter({ hasText: tabNames[0] }).first().click();
        }
        for (const expression of modalButtons[routePath] ?? []) {
          const control = page.getByRole("button", { name: expression }).first();
          await control.waitFor({ state: "visible", timeout: 4000 }).catch(() => {});
          if (!await control.count() || !await control.isEnabled()) {
            record.interactions.push({ name: `dialog:${expression.source}`, passed: false, reason: "Expected enabled dialog control missing" });
            continue;
          }
          await control.scrollIntoViewIfNeeded();
          await control.click();
          await page.locator(".modal").last().waitFor({ state: "visible" });
          await snapshot(page, record, `dialog-${record.states.length}`);
          await validateForm(page, record, expression.source);
          record.interactions.push({ name: `dialog:${expression.source}`, passed: true });
          if (routePath === "/requirements" && !expression.source.includes("Convert")) {
            const title = page.locator(".modal input[required]").first();
            await title.fill("Responsive audit construction requirement with a long descriptive title");
            try { await page.locator(".modal").getByRole("button", { name: /^Next/ }).click({ timeout: 2000 }); }
            catch (error) {
              if (phase !== "before") throw error;
              record.interactions.push({ name: "wizard-next-touch", passed: false, reason: "Next control unreachable" });
              await title.press("Enter");
            }
            await page.locator(".modal-head h3").filter({ hasText: "Step 2" }).waitFor();
            await snapshot(page, record, `wizard-review-${record.states.length}`);
            await page.locator(".modal").getByRole("button", { name: /Back/ }).click();
            record.interactions.push({ name: "requirement-wizard-next-back", passed: true });
          }
          if (routePath === "/planning") {
            for (const tabName of ["Calendar", "Attachments", "Publish", "Materials"]) {
              const tab = page.locator(".modal .tab").filter({ hasText: tabName }).first();
              if (await tab.count()) { await tab.click(); await snapshot(page, record, `workspace-${tabName.toLowerCase()}`); }
            }
            const sheet = page.locator(".modal").getByRole("button", { name: /Civil Materials|Civil sheet/ }).first();
            if (await sheet.count()) {
              await sheet.click();
              const section = page.locator(".modal .sheet-section-head").first();
              if (await section.getAttribute("aria-expanded") !== "true") await section.click();
              await page.locator(".sheet-row input[type=number]").first().fill("2");
              await page.locator(".sheet-rows").evaluateAll(elements => elements.forEach(element => { element.scrollLeft = 0; }));
              await snapshot(page, record, "requirement-sheet");
              await page.locator(".sheet-rows").evaluateAll(elements => elements.forEach(element => { element.scrollLeft = element.scrollWidth; }));
              await snapshot(page, record, "requirement-sheet-scrolled");
              await validateForm(page, record, "requirement-sheet");
              await dismissModal(page);
            }
            if (!await page.locator(".modal").count()) await control.click();
            await page.locator(".modal").getByRole("button", { name: /Custom items/ }).click();
            await snapshot(page, record, "custom-materials");
            await validateForm(page, record, "custom-materials");
            await dismissModal(page);
          }
          if (routePath === "/inventory/stock" && expression.source.includes("Receive")) {
            for (const tabName of await page.locator(".modal .tabs .tab").allTextContents()) {
              await page.locator(".modal .tabs .tab").filter({ hasText: tabName }).click();
              await snapshot(page, record, `receipt-${record.states.length}`);
              await validateForm(page, record, tabName);
            }
          }
          record.interactions.push({ name: `dismiss:${expression.source}`, passed: await dismissModal(page) });
        }
        if (routePath === "/inventory/production") {
          for (const [tabName, buttonName] of [["Work Orders", /Work Order/], ["Bills of Materials", /BOM/]]) {
            await page.locator(".tabs .tab").filter({ hasText: tabName }).click();
            await snapshot(page, record, `tab-${tabName.replaceAll(" ", "-").toLowerCase()}`);
            const button = page.locator(".head-actions").getByRole("button", { name: buttonName });
            if (await button.count()) { await button.click(); await snapshot(page, record, `create-${tabName.replaceAll(" ", "-").toLowerCase()}`); await validateForm(page, record, tabName); await dismissModal(page); }
          }
        }
        if (routePath === `/projects/${projectId}`) {
          for (const title of ["Project Artifacts", "Project Plan", "Activity Timeline"]) {
            const section = page.locator(".section-toggle").filter({ hasText: title });
            if (await section.getAttribute("aria-expanded") !== "true") await section.click();
            await snapshot(page, record, `section-${record.states.length}`);
            record.interactions.push({ name: `expand:${title}`, passed: true });
          }
          await page.getByRole("button", { name: /Add plan item/ }).click();
          await snapshot(page, record, "calendar-entry");
          await validateForm(page, record, "calendar-entry");
          await dismissModal(page);
        }
      } catch (error) { record.errors.push(error.message.split("\n").slice(0, 3).join(" ")); }
      results.push(record);
      await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2));
      await context.close();
      console.log(`${phase} ${width} ${routePath}: ${record.states.length} states, ${record.states.filter(state => state.majorFailure).length} layout failures, ${record.errors.length} execution errors`);
    }
  }
  if (checksOnly) {
    const checks = [];
    const scenarios = ["anonymous-route", "restricted-route", "logout", "expired-token", "401-logout", "client-create", "client-edit", "stock-validation", "procurement-submit", "navigation-keyboard"];
    for (const width of selectedWidths) for (const name of scenarios) {
      if (name === "navigation-keyboard" && width > 900) continue;
      const height = selectedHeights.length ? viewportHeight(width) : 900;
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      const writes = [];
      const unknown = [];
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("dialog", dialog => dialog.accept());
      await context.route("**/api/v1/**", async intercepted => {
        const request = intercepted.request();
        const apiPath = new URL(request.url()).pathname.split("/api/v1")[1];
        let body;
        try { body = request.postDataJSON(); } catch {}
        if (!['GET', 'OPTIONS'].includes(request.method())) writes.push({ method: request.method(), path: apiPath, body });
        const response = name === "401-logout" && apiPath === "/projects" ? { status: 401, json: { error: { code: "UNAUTHORIZED", message: "Session expired." } } } : fixtureApi(apiPath, request.method(), body);
        if (response.unknown) unknown.push(apiPath);
        await intercepted.fulfill({ status: response.status ?? 200, contentType: "application/json", body: response.json ? JSON.stringify(response.json) : "" });
      });
      const authUser = name === "restricted-route" ? { ...user, roles: [], permissions: ["project.read"] } : user;
      const authToken = name === "expired-token" ? `synthetic.${Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url")}.not-a-real-signature` : token;
      if (name !== "anonymous-route") await context.addInitScript(({ authUser, authToken }) => {
        localStorage.setItem("erp_user", JSON.stringify(authUser)); localStorage.setItem("erp_token", authToken);
      }, { authUser, authToken });
      const record = { name, width, height, passed: false, writes, unknown, errors };
      try {
        const route = name === "anonymous-route" ? "/inventory/items" : name === "restricted-route" ? "/employees" : name.startsWith("client-") ? "/clients" : name === "stock-validation" ? "/inventory/stock" : name === "procurement-submit" || name === "401-logout" ? "/inventory/purchase-orders" : "/dashboard";
        await page.goto(`${baseUrl}${name === "401-logout" ? "/projects" : route}`, { waitUntil: "networkidle" });
        if (["anonymous-route", "expired-token", "401-logout"].includes(name)) {
          await page.waitForURL("**/login");
          assert.equal(await page.evaluate(() => localStorage.getItem("erp_token")), null);
        } else if (name === "restricted-route") {
          await page.waitForURL("**/dashboard");
          assert.equal(await page.locator(".sidebar a[href='/employees']").count(), 0);
          assert.equal(await page.locator(".sidebar a[href='/projects']").count(), 1);
        } else if (name === "logout") {
          await page.getByRole("button", { name: "Sign out", exact: true }).click();
          await page.waitForURL("**/login");
          assert.deepEqual(await page.evaluate(() => [localStorage.getItem("erp_token"), localStorage.getItem("erp_user")]), [null, null]);
        } else if (name === "client-create" || name === "client-edit") {
          await page.getByRole("button", { name: name === "client-create" ? /Add Client/ : /^Edit$/ }).first().click();
          const form = page.locator("form.modal");
          if (name === "client-create") await form.getByPlaceholder("SKY", { exact: true }).fill("AUDIT-NEW-CLIENT");
          await form.getByPlaceholder("Skyline Developers", { exact: true }).fill("Responsive audit client with a long construction company name");
          await form.locator(".modal-foot").getByRole("button", { name: name === "client-create" ? "Add Client" : "Save Changes", exact: true }).click();
          await form.waitFor({ state: "hidden" });
          const mutation = writes.find(write => write.path.startsWith("/clients"));
          assert.equal(mutation?.method, name === "client-create" ? "POST" : "PUT");
          assert.equal(mutation?.body.name, "Responsive audit client with a long construction company name");
        } else if (name === "stock-validation") {
          await page.getByRole("button", { name: "Issue", exact: true }).click();
          await page.locator(".modal-foot").getByRole("button", { name: /Post/ }).click();
          await page.locator(".modal .form-error").waitFor();
          assert.equal(writes.length, 0);
        } else if (name === "procurement-submit") {
          await Promise.all([
            page.waitForResponse(response => response.url().endsWith("/submit")),
            page.getByRole("button", { name: "Submit", exact: true }).first().click()
          ]);
          assert.equal(writes.filter(write => write.path.endsWith("/submit") && write.method === "POST").length, 1);
        } else if (name === "navigation-keyboard") {
          const toggle = page.getByRole("button", { name: "Open navigation", exact: true });
          await toggle.click();
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Close navigation");
          await page.keyboard.press("Shift+Tab");
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("href")), "/settings");
          await page.keyboard.press("Tab");
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Close navigation");
          await page.keyboard.press("Escape");
          await toggle.waitFor({ state: "visible" });
          assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Open navigation");
          await toggle.click();
          await page.locator(".nav-backdrop").click({ position: { x: width - 5, y: 400 } });
          assert.equal(await toggle.getAttribute("aria-expanded"), "false");
          assert.notEqual(await page.evaluate(() => document.body.style.overflow), "hidden");
        }
        assert.deepEqual(unknown, []);
        assert.deepEqual(errors, []);
        record.passed = true;
      } catch (error) { record.failure = error.message.split("\n").slice(0, 4).join(" "); }
      checks.push(record);
      await context.close();
      console.log(`functional ${width} ${name}: ${record.passed ? "PASS" : record.failure}`);
    }
    await writeFile(path.join(output, "functional-results.json"), JSON.stringify(checks, null, 2));
    if (checks.some(check => !check.passed)) process.exitCode = 1;
  }
} finally { await browser.close(); }
const summary = { phase, baseUrl, routes: selectedRoutes.length, widths: selectedWidths, cases: results.length, screenshots: results.reduce((count, record) => count + record.states.length, 0), majorFailures: results.reduce((count, record) => count + record.states.filter(state => state.majorFailure).length, 0), executionErrors: results.filter(record => record.errors.length || record.unknownRequests.length).length, interactionFailures: results.reduce((count, record) => count + record.interactions.filter(interaction => !interaction.passed).length, 0), smallTouchTargets: results.reduce((count, record) => count + record.states.reduce((total, state) => total + state.metrics.smallTargets.length, 0), 0) };
summary.viewports = viewports;
if (!checksOnly) await writeFile(path.join(output, "summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
if (phase !== "before" && (summary.majorFailures || summary.executionErrors || summary.interactionFailures || summary.smallTouchTargets)) process.exitCode = 1;