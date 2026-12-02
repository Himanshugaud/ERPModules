// Feature checks for the site address, bulk material entry, transport card and request actions.
// All API traffic is served by synthetic fixtures; nothing touches a real database.
// Usage: node frontend/tests/responsive/features.mjs [--base-url http://localhost:5173]
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fixtureApi, projectId, user } from "./fixtures.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const baseUrl = args.includes("--base-url") ? args[args.indexOf("--base-url") + 1] : "http://localhost:5173";

const permissions = new Set();
async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await scan(file);
    else if (/\.tsx?$/.test(entry.name)) for (const match of (await readFile(file, "utf8")).matchAll(/"([a-z]+\.[a-z]+)"/g)) permissions.add(match[1]);
  }
}
await scan(path.join(root, "src"));
const token = `synthetic.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.not-a-real-signature`;

const browser = await chromium.launch();
const results = [];

async function scenario(name, viewport, run) {
  const context = await browser.newContext({ viewport });
  const writes = [];
  const errors = [];
  await context.route("**/api/v1/**", async (intercepted) => {
    const request = intercepted.request();
    const apiPath = new URL(request.url()).pathname.split("/api/v1")[1];
    let body;
    try { body = request.postDataJSON(); } catch { /* no body */ }
    if (!["GET", "OPTIONS"].includes(request.method())) writes.push({ method: request.method(), path: apiPath, body });
    const response = fixtureApi(apiPath, request.method(), body);
    await intercepted.fulfill({ status: response.status ?? 200, contentType: response.contentType ?? "application/json", body: response.text ?? (response.json ? JSON.stringify(response.json) : "") });
  });
  await context.addInitScript(({ authUser, authToken }) => {
    localStorage.setItem("erp_token", authToken);
    localStorage.setItem("erp_user", JSON.stringify(authUser));
  }, { authUser: { ...user, permissions: [...permissions] }, authToken: token });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await run({ page, writes });
    assert.deepEqual(errors, [], "page errors");
    results.push({ name, passed: true });
  } catch (error) {
    results.push({ name, passed: false, failure: error.message.split("\n").slice(0, 3).join(" ") });
  }
  await context.close();
  console.log(`${results.at(-1).passed ? "PASS" : "FAIL"} ${name}${results.at(-1).failure ? ` :: ${results.at(-1).failure}` : ""}`);
}

const go = (page, route) => page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
const headers = (page) => page.locator("thead th").allTextContents();

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  const tag = `${viewport.width}px`;

  await scenario(`list pages show a created date-time column (${tag})`, viewport, async ({ page }) => {
    await go(page, "/requirements");
    assert((await headers(page)).includes("Created"), "Requirements needs Created");
    assert.match(await page.locator("tbody tr").first().innerText(), /\d{4}.*\d{1,2}:\d{2}/, "Requirements row shows a time");
    await go(page, "/planning");
    assert((await headers(page)).includes("Created"), "Planning needs Created");
    await go(page, "/inventory/requests");
    assert((await headers(page)).includes("Requested"), "Material Requests needs Requested");
    await go(page, "/shipment");
    assert((await headers(page)).includes("Created"), "Transport needs Created");
  });

  await scenario(`new requirement captures site address and contact (${tag})`, viewport, async ({ page, writes }) => {
    await go(page, "/requirements");
    await page.getByRole("button", { name: /New Requirement/ }).click();
    await page.getByPlaceholder("Build a 3-tower residential complex").fill("Site office");
    await page.getByLabel("Construction site / destination address").fill("Plot 7, Industrial Estate");
    await page.getByLabel("Site contact (POC) name").fill("Asha Rao");
    await page.getByLabel("Contact phone").fill("+91 90000 11111");
    await page.getByLabel("Contact email").fill("asha@example.test");
    await page.getByRole("button", { name: /^Next/ }).click();
    assert.match(await page.locator(".modal-body").innerText(), /Plot 7, Industrial Estate/, "review shows the address");
    await page.getByRole("button", { name: "Convert to Project" }).click();
    await page.waitForURL("**/planning");
    const create = writes.find((write) => write.method === "POST" && write.path === "/projects");
    assert.equal(create?.body.siteAddress, "Plot 7, Industrial Estate");
    assert.equal(create?.body.sitePocName, "Asha Rao");
    assert.equal(create?.body.sitePocPhone, "+91 90000 11111");
    assert.equal(create?.body.sitePocEmail, "asha@example.test");
  });

  await scenario(`site details can be added later from the project and Planning (${tag})`, viewport, async ({ page, writes }) => {
    await go(page, `/projects/${projectId}`);
    await page.locator(".site-card").waitFor();
    assert.match(await page.locator(".site-card").innerText(), /North Campus Gate 3/);
    await page.locator(".site-card").getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Construction site / destination address").fill("Updated gate 5 address");
    await page.getByRole("button", { name: "Save site details" }).click();
    await page.locator(".site-card .meta-value", { hasText: "Updated gate 5 address" }).waitFor();
    const update = writes.find((write) => write.method === "PUT" && write.path === `/projects/${projectId}/site`);
    assert.equal(update?.body.siteAddress, "Updated gate 5 address");

    await go(page, "/planning");
    await page.getByRole("button", { name: "Plan Workspace" }).first().click();
    await page.locator(".site-card").waitFor();
    assert.match(await page.locator(".site-card").innerText(), /North Campus Gate 3/);
  });

  await scenario(`materials editor defaults to the site address and helps with long lists (${tag})`, viewport, async ({ page, writes }) => {
    await go(page, "/planning");
    await page.getByRole("button", { name: "Plan Workspace" }).first().click();
    await page.getByRole("button", { name: "+ Custom items" }).click();
    const modal = page.locator(".modal.modal-wide");
    await modal.waitFor();
    assert.match(await modal.locator("input[required]").first().inputValue(), /North Campus Gate 3/, "destination defaults to the project site");
    const box = await modal.boundingBox();
    if (viewport.width >= 1200) assert(box.width >= 1000, `modal should be wide, was ${box.width}`);
    else assert(box.width <= viewport.width, "modal fits the phone");
    assert(await modal.locator(".lines-editor-row").count() >= 5, "starts with several rows");

    const labels = await modal.locator("datalist option").evaluateAll((options) => options.map((option) => option.value));
    const [firstLabel, secondLabel] = labels;
    const firstCode = firstLabel.split(" \u2014 ")[0];
    const secondCode = secondLabel.split(" \u2014 ")[0];
    await modal.getByLabel("Row 1 item").fill(firstLabel);
    await modal.getByLabel("Row 1 quantity").fill("12");
    await modal.getByLabel("Row 1 quantity").press("Enter");
    assert.equal(await modal.getByLabel("Row 2 item").evaluate((el) => el === document.activeElement), true, "Enter moves to the next row");
    await modal.getByLabel("Row 2 item").fill(secondCode);
    await modal.getByLabel("Row 2 item").blur();
    assert.equal(await modal.getByLabel("Row 2 item").inputValue(), secondLabel, "a typed code resolves to the item");
    assert.notEqual(await modal.getByLabel("Row 2 unit").inputValue(), "", "unit defaults from the item");
    await modal.getByLabel("Row 2 quantity").fill("5");

    await modal.getByRole("button", { name: "Paste list" }).click();
    await modal.locator("#paste-lines").fill(`${firstCode}\t3\nNOT-AN-ITEM-9999\t2\n${secondCode}, 7`);
    await modal.getByRole("button", { name: "Add to list" }).click();
    assert.deepEqual(await modal.locator(".sheet-unmatched li").allTextContents(), ["NOT-AN-ITEM-9999\t2 (item not found)"]);
    assert.match(await modal.locator(".lines-summary").innerText(), /repeated item/, "repeated items are called out");
    assert((await modal.locator(".lines-editor-row.is-duplicate").count()) >= 2, "repeated rows are highlighted");

    await modal.getByRole("button", { name: "+ 5 rows" }).click();
    await modal.locator(".lines-editor-row").last().getByLabel(/quantity/).fill("4");
    await modal.getByRole("button", { name: /Save to estimate|Send to Supply Chain/ }).click();
    assert.match(await modal.locator(".form-error").innerText(), /Row \d+: choose an item/, "a half-filled row blocks saving with its row number");
    assert.equal(writes.filter((write) => write.path === "/material-requirements").length, 0, "nothing saved while a row is incomplete");

    await modal.getByRole("button", { name: "Remove empty rows" }).click();
    await modal.locator(".lines-editor-row").last().getByLabel(/quantity/).fill("");
    await modal.getByRole("button", { name: /Save to estimate|Send to Supply Chain/ }).click();
    await modal.waitFor({ state: "hidden" });
    const save = writes.find((write) => write.method === "POST" && write.path === "/material-requirements");
    assert(save, "estimate saved once rows are valid");
    assert.match(save.body.destinationAddress, /North Campus Gate 3/);
    assert.equal(save.body.lines.length, 4, "pasted and typed rows are all sent");
    assert.deepEqual(save.body.lines.map((line) => line.qty), [12, 5, 3, 7]);
  });

  await scenario(`Ready to Ship is hidden once a request is with transport (${tag})`, viewport, async ({ page }) => {
    await go(page, "/inventory/requests");
    const rows = page.locator("tbody tr.clickable");
    await rows.first().waitFor();
    const sent = rows.filter({ hasText: "MR-2026-1" });
    const open = rows.filter({ hasText: "MR-2026-2" });
    assert.equal(await sent.getByRole("button", { name: "Ready to Ship" }).count(), 0, "no second hand-over");
    assert.equal(await sent.getByText("Sent to transport").count(), 1, "shows it was sent");
    assert.equal(await open.getByRole("button", { name: "Ready to Ship" }).count(), 1, "an unsent request can still be shipped");
    await sent.locator("td").first().click();
    assert.equal(await page.locator(".modal").getByRole("button", { name: "Ready to Ship" }).count(), 0, "detail view has no hand-over either");
  });

  await scenario(`transport card lists items and takes documents (${tag})`, viewport, async ({ page }) => {
    await go(page, "/shipment");
    await page.getByRole("button", { name: /Arrange & Dispatch/ }).first().click();
    const modal = page.locator(".modal");
    await modal.locator(".load-list").waitFor();
    assert.equal(await modal.locator(".load-list tbody tr").count(), 2, "both lines are listed");
    assert.match(await modal.locator(".load-list").innerText(), /Reinforcement steel bars/, "item names are shown");
    assert.match(await modal.locator(".load-list-head").innerText(), /2 items \u00b7 10 PCS/, "total load is summarised");
    assert.equal(await modal.locator(".load-docs").count(), 1, "documents section on the same card");
    assert.equal(await modal.locator(".dropzone, input[type=file]").count() > 0, true, "an upload control is available");
    const box = await modal.boundingBox();
    assert(box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, "card fits the screen");
  });

  await scenario(`purchase orders show a created date-time (${tag})`, viewport, async ({ page }) => {
    await go(page, "/inventory/purchase-orders");
    assert((await headers(page)).includes("Created"), "Purchase Orders needs Created");
    assert.match(await page.locator("tbody tr").first().innerText(), /\d{4}.*\d{1,2}:\d{2}/, "PO row shows a time");
  });

  await scenario(`irreversible actions ask for confirmation first (${tag})`, viewport, async ({ page, writes }) => {
    const messages = [];
    let accept = false;
    page.on("dialog", (dialog) => { messages.push(dialog.message()); return accept ? dialog.accept() : dialog.dismiss(); });
    await go(page, "/shipment");
    await page.getByText("In Transit", { exact: true }).click();
    const confirmDelivery = page.getByRole("button", { name: "Confirm Delivery" }).first();
    await confirmDelivery.click();
    await page.waitForTimeout(300);
    assert.match(messages.at(-1) ?? "", /delivered to site/, "delivery asks first");
    assert.equal(writes.filter((write) => write.path.endsWith("/receive")).length, 0, "cancelling sends nothing");
    accept = true;
    await Promise.all([page.waitForResponse((response) => response.url().endsWith("/receive")), confirmDelivery.click()]);
    assert.equal(writes.filter((write) => write.path.endsWith("/receive")).length, 1, "accepting sends it once");

    accept = false;
    await go(page, "/inventory/purchase-orders");
    for (const label of ["Submit", "Approve", "Close"]) {
      const button = page.getByRole("button", { name: label, exact: true }).first();
      if (!await button.count()) continue;
      const before = messages.length;
      await button.click();
      await page.waitForTimeout(200);
      assert.equal(messages.length, before + 1, `${label} asks first`);
    }
    assert.equal(writes.filter((write) => /\/(submit|approve|close)$/.test(write.path)).length, 0, "cancelled PO actions send nothing");
  });
}

await browser.close();
const failed = results.filter((result) => !result.passed);
console.log(`${results.length - failed.length}/${results.length} feature checks passed`);
if (failed.length) process.exitCode = 1;
