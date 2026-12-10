import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/fees.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { matchesFeeView, compareFeePriority } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const dateFromToday = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const overdue = { balance: 1000, dueDate: dateFromToday(-5) };
const future = { balance: 1500, dueDate: dateFromToday(40) };
const paid = { balance: 0, dueDate: dateFromToday(-10) };
const today = { balance: 500, dueDate: dateFromToday(0) };

test("Por cobrar incluye cuotas futuras a más de 15 días y excluye las pagadas", () => {
  assert.deepEqual([overdue, future, paid, today].filter((fee) => matchesFeeView(fee, "pending")), [overdue, future, today]);
});
test("Vencidas excluye cuotas pagadas y las que vencen hoy", () => {
  assert.deepEqual([overdue, future, paid, today].filter((fee) => matchesFeeView(fee, "overdue")), [overdue]);
});
test("Pagadas conserva el historial y Todas no oculta ninguna cuota", () => {
  const fees = [overdue, future, paid, today];
  assert.deepEqual(fees.filter((fee) => matchesFeeView(fee, "paid")), [paid]);
  assert.deepEqual(fees.filter((fee) => matchesFeeView(fee, "all")), fees);
});
test("El orden prioriza deuda vencida, luego próxima a vencer y al final pagadas", () => {
  assert.deepEqual([paid, future, today, overdue].sort(compareFeePriority), [overdue, today, future, paid]);
});
