import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/materialLines.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const exports = {};
runInNewContext(compiled.outputText, { exports });
const { findItem, duplicateItemIds, isBlankLine } = exports;
// Arrays built inside the VM have another realm's prototype; compare plain data instead.
const plain = (value) => JSON.parse(JSON.stringify(value));
const parsePastedLines = (...args) => plain(exports.parsePastedLines(...args));
const lineProblems = (...args) => plain(exports.lineProblems(...args));

const items = [
  { id: "i1", code: "STK-PIPE-001", name: "PVC Pipe 2 inch", baseUomId: "u-nos" },
  { id: "i2", code: "STK-CEM-001", name: "Cement OPC 53", baseUomId: "u-bag" },
  { id: "i3", code: "STK-ANG-001", name: "L Angle 25x3", baseUomId: "u-nos" },
  { id: "i4", code: "STK-SAME-A", name: "Duplicate Name", baseUomId: "u-nos" },
  { id: "i5", code: "STK-SAME-B", name: "Duplicate Name", baseUomId: "u-nos" }
];
const uoms = [{ id: "u-nos", code: "NOS" }, { id: "u-bag", code: "BAG" }, { id: "u-kg", code: "KG" }];

test("items resolve by full label, code or a unique name, case-insensitively", () => {
  assert.equal(findItem(items, "STK-PIPE-001 — PVC Pipe 2 inch").id, "i1");
  assert.equal(findItem(items, "stk-cem-001").id, "i2");
  assert.equal(findItem(items, "cement opc 53").id, "i2");
  assert.equal(findItem(items, "Duplicate Name"), undefined, "an ambiguous name must not guess");
  assert.equal(findItem(items, "  "), undefined);
  assert.equal(findItem(items, "unknown"), undefined);
});

test("Excel rows with tabs add items with quantity and optional unit", () => {
  const { rows, unmatched } = parsePastedLines("STK-PIPE-001\t25\nCement OPC 53\t10\tKG", items, uoms);
  assert.deepEqual(unmatched, []);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].itemId, rows[0].qty, rows[0].uomId], ["i1", "25", "u-nos"]);
  assert.deepEqual([rows[1].itemId, rows[1].qty, rows[1].uomId], ["i2", "10", "u-kg"]);
});

test("comma and space separated lines are read, and the item default unit is used", () => {
  const { rows, unmatched } = parsePastedLines("STK-CEM-001, 40\nSTK-PIPE-001 12 NOS", items, uoms);
  assert.deepEqual(unmatched, []);
  assert.deepEqual(rows.map((row) => [row.itemId, row.qty, row.uomId]), [["i2", "40", "u-bag"], ["i1", "12", "u-nos"]]);
});

test("a number inside an item name is not mistaken for a quantity or unit", () => {
  const { rows, unmatched } = parsePastedLines("L Angle 25x3\nL Angle 25x3, 8", items, uoms);
  assert.deepEqual(rows.map((row) => [row.itemId, row.qty]), [["i3", "8"]]);
  assert.deepEqual(unmatched, ["L Angle 25x3 (no quantity)"]);
});

test("unknown items, ambiguous names and zero quantities are reported, not guessed", () => {
  const { rows, unmatched } = parsePastedLines("Mystery thing\t5\nDuplicate Name\t2\nSTK-PIPE-001\t0\n\n   \nSTK-PIPE-001\t3", items, uoms);
  assert.deepEqual(rows.map((row) => [row.itemId, row.qty]), [["i1", "3"]]);
  assert.deepEqual(unmatched, ["Mystery thing\t5 (item not found)", "Duplicate Name\t2 (item not found)", "STK-PIPE-001\t0 (no quantity)"]);
});

test("repeated items are flagged as duplicates", () => {
  const rows = [{ itemId: "i1", qty: "1", uomId: "", notes: "" }, { itemId: "i2", qty: "1", uomId: "", notes: "" }, { itemId: "i1", qty: "2", uomId: "", notes: "" }, { itemId: "", qty: "", uomId: "", notes: "" }];
  assert.deepEqual([...duplicateItemIds(rows)], ["i1"]);
});

test("half-filled rows are reported with their row number and blank rows are ignored", () => {
  const lines = [
    { itemId: "i1", qty: "5", uomId: "", notes: "" },
    { itemId: "", qty: "", uomId: "", notes: "" },
    { itemId: "i2", qty: "", uomId: "", notes: "" },
    { itemId: "", itemText: "Pipe xyz", qty: "3", uomId: "", notes: "" },
    { itemId: "", qty: "4", uomId: "", notes: "" },
    { itemId: "i3", qty: "-1", uomId: "", notes: "" }
  ];
  assert.equal(isBlankLine(lines[1]), true);
  assert.deepEqual(lineProblems(lines), [
    "Row 3: enter a quantity greater than zero.",
    'Row 4: "Pipe xyz" is not in the item master. Pick an item from the list.',
    "Row 5: choose an item.",
    "Row 6: enter a quantity greater than zero."
  ]);
  assert.deepEqual(lineProblems([lines[0], lines[1]]), []);
});
