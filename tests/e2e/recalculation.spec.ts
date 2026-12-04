import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { blank, createBlock, type Equation, type Plot, type Worksheet } from "../../src/core/model";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const region = (page: Page, id: string) => page.locator(`.editor-paper [data-region="${id}"]`);
const formula = (page: Page, id: string) => region(page, id).locator(".formula-line");
const eq = (id: string, source: string, x: number, y: number): Equation => ({
  ...createBlock("equation", x, y), kind: "equation", unit: "", precision: 4, substitution: false,
  id, source, label: id.toUpperCase(),
});

async function load(page: Page, input: Worksheet | Buffer) {
  await page.getByLabel("Abrir documento MathStruct").setInputFiles({
    name: "recalculo.mathstruct", mimeType: "application/json",
    buffer: Buffer.isBuffer(input) ? input : Buffer.from(JSON.stringify(input)),
  });
  await expect(region(page, "b")).toBeVisible();
}

async function command(page: Page, action: string) {
  await button(page, "Cálculo").click();
  await button(page, action).click();
}

async function changeSource(page: Page, id: string, source: string) {
  await region(page, id).click();
  await page.getByRole("textbox", { name: "Expressão", exact: true }).fill(source);
}

test("recalcula a região e a memória, imprime valores desatualizados e preserva equações desativadas", async ({ page }) => {
  await page.goto("/");
  await load(page, { ...blank(), blocks: [eq("a", "a := 2", 20, 20), eq("b", "b := 2*a", 20, 140)] });
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 4$/);
  await command(page, "Cálculo manual");
  await changeSource(page, "a", "a := 3");
  await expect(formula(page, "a")).toHaveAttribute("aria-label", /a := 3 = 2$/);
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 4$/);
  await expect(region(page, "b").getByText("Cálculo desatualizado", { exact: true })).toBeVisible();

  await button(page, "Exportar PDF").click();
  const preview = page.getByRole("dialog", { name: "Prévia de impressão" });
  await expect(preview.locator('.export-preview [data-region="b"]')).toContainText("Cálculo desatualizado");
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const printed = execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
  expect(printed).toMatch(/b\s*:=\s*2\*a\s*=\s*4/);
  expect(printed).toContain("Cálculo desatualizado");
  await preview.getByRole("button", { name: "Fechar prévia" }).click();

  await region(page, "b").click();
  await button(page, "Recalcular esta região").click();
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 6$/);
  await expect(region(page, "b").getByText("Cálculo desatualizado", { exact: true })).toHaveCount(0);
  await changeSource(page, "a", "a := 4");
  await command(page, "Recalcular documento");
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 8$/);

  const disabled = page.getByRole("checkbox", { name: "Desativar equação" });
  await disabled.check();
  await expect(region(page, "a").getByText("Equação desativada", { exact: true })).toBeVisible();
  await command(page, "Recalcular documento");
  await expect(region(page, "b").locator(".formula-error")).toContainText("A definição de a está desativada");
  await disabled.uncheck();
  await command(page, "Recalcular documento");
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 8$/);
  await button(page, "Desfazer").click();
  await expect(disabled).toBeChecked();
  await command(page, "Recalcular documento");
  await expect(region(page, "b").locator(".formula-error")).toContainText("desativada");

  const download = page.waitForEvent("download");
  await button(page, "Salvar").click();
  const saved = await readFile((await (await download).path())!);
  const persisted = JSON.parse(saved.toString());
  expect(persisted.calculationMode).toBe("manual");
  expect(persisted.blocks[0].disabled).toBe(true);
  await load(page, saved);
  await expect(region(page, "a").getByText("Equação desativada", { exact: true })).toBeVisible();
  await expect(region(page, "b").getByText("Cálculo pendente", { exact: true })).toBeVisible();
  await command(page, "Cálculo automático");
  await expect(region(page, "b").locator(".formula-error")).toContainText("desativada");
});

test("calcula os antecedentes fora da área visível e encerra o worker de um cálculo cancelado", async ({ page }) => {
  await page.goto("/");
  const plots: Plot[] = Array.from({ length: 80 }, (_, i) => ({
    ...createBlock("plot", 20, 2200 + 420 * i), kind: "plot", id: `plot-${i}`,
    expression: `sin(${3000 + i}*x)`, variable: "x", start: "0", end: "10", xUnit: "", yUnit: "",
  }));
  await load(page, { ...blank(), calculationMode: "manual", blocks: [
    eq("a", "a := 2", 2500, 20), eq("b", "b := 2*a", 20, 140), ...plots,
  ] });
  await expect(region(page, "a")).not.toBeInViewport();
  await command(page, "Recalcular parte visível");
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 4$/);
  await expect(page.getByText("80 região(ões) para recalcular", { exact: true })).toBeVisible();

  await command(page, "Recalcular documento");
  await button(page, "Cancelar cálculo").click();
  await expect(page.getByText("Cálculo cancelado", { exact: true })).toBeVisible();
  await expect.poll(() => page.workers().filter((worker) => worker.url().includes("calculationWorker")).length).toBe(0);
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 4$/);
  await changeSource(page, "b", "b := 3*a");
  await expect(region(page, "b").getByText("Cálculo desatualizado", { exact: true })).toBeVisible();
  await command(page, "Recalcular região");
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 6$/);
  await expect(page.getByText("80 região(ões) para recalcular", { exact: true })).toBeVisible();

  await command(page, "Recalcular documento");
  await expect(button(page, "Cancelar cálculo")).toBeVisible();
  await changeSource(page, "b", "b := 4*a");
  await expect.poll(() => page.workers().filter((worker) => worker.url().includes("calculationWorker")).length).toBe(0);
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 6$/);
  await expect(region(page, "b").getByText("Cálculo desatualizado", { exact: true })).toBeVisible();
  await command(page, "Recalcular região");
  await expect(formula(page, "b")).toHaveAttribute("aria-label", / = 8$/);
});
