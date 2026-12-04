import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { blank, createBlock } from "../../src/core/model";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const region = (page: Page, id: string) => page.locator(`.editor-paper [data-region="${id}"]`);
const open = (page: Page, buffer: Buffer) => page.getByLabel("Abrir documento MathStruct").setInputFiles({
  name: "formatos.mathstruct", mimeType: "application/json", buffer,
});

async function documentFormat(page: Page, notation: string, digits: string, label: string) {
  await button(page, "Arquivo").click();
  await button(page, "Formato dos resultados…").click();
  const dialog = page.getByRole("dialog", { name: "Formato dos resultados" });
  await dialog.getByRole("combobox", { name: "Notação", exact: true }).selectOption(notation);
  await dialog.getByRole("combobox", { name: label, exact: true }).selectOption(digits);
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).click();
}

test("formata a folha e o PDF, herda o padrão ao reabrir e copia as duas precisões", async ({ page, context }) => {
  const doc = blank();
  doc.blocks = [
    { ...createBlock("equation", 20, 20), kind: "equation", id: "third", source: "t := 1/3", precision: 4, unit: "", substitution: false },
    { ...createBlock("equation", 20, 130), kind: "equation", id: "check", source: "3*t =", precision: 4, unit: "", substitution: false },
    { ...createBlock("equation", 20, 240), kind: "equation", id: "force", source: "F := 12500 N", precision: 4, unit: "N", substitution: false },
  ];
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await open(page, Buffer.from(JSON.stringify(doc)));
  const third = region(page, "third");
  const force = region(page, "force");
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", /0,3333$/);

  await documentFormat(page, "decimal", "2", "Casas decimais");
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", /0,33$/);
  await third.click();
  await button(page, "Copiar valor exibido").click();
  await expect.poll(clipboard).toBe("0,33");
  await button(page, "Copiar valor de cálculo").click();
  await expect.poll(clipboard).toBe("0.3333333333333333");

  await page.getByText("Formato do resultado", { exact: true }).click();
  await page.getByRole("combobox", { name: "Formato numérico", exact: true }).selectOption("local");
  await page.getByRole("combobox", { name: "Notação", exact: true }).selectOption("scientific");
  await page.getByRole("combobox", { name: "Algarismos significativos", exact: true }).selectOption("3");
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", /3,33 × 10⁻¹$/);
  await page.getByRole("combobox", { name: "Notação", exact: true }).selectOption("fraction");
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", / = 1\/3$/);
  await expect(region(page, "check").locator(".formula-line")).toHaveAttribute("aria-label", / 1$/);

  await documentFormat(page, "engineering", "3", "Algarismos significativos");
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", / = 1\/3$/);
  await expect(force.locator(".formula-line")).toHaveAttribute("aria-label", /12,5 × 10³ N$/);
  await expect(force.locator(".numeric-result")).toBeVisible();
  await page.getByRole("combobox", { name: "Formato numérico", exact: true }).selectOption("document");
  await expect(third.locator(".formula-line")).toHaveAttribute("aria-label", /333 × 10⁻³$/);

  const pendingDownload = page.waitForEvent("download");
  await button(page, "Salvar").click();
  const saved = await readFile((await (await pendingDownload).path())!);
  const savedDocument = JSON.parse(saved.toString());
  expect(savedDocument.numberFormat).toMatchObject({ notation: "engineering", digits: 3 });
  expect(savedDocument.blocks[0].numberFormat).toBeUndefined();
  await open(page, saved);
  await expect(force.locator(".formula-line")).toHaveAttribute("aria-label", /12,5 × 10³ N$/);
  await force.click();
  await button(page, "Copiar valor exibido").click();
  await expect.poll(clipboard).toBe("12,5 × 10³ N");
  await button(page, "Copiar valor de cálculo").click();
  await expect.poll(clipboard).toBe("12500 N");

  await button(page, "Exportar PDF").click();
  const preview = page.getByRole("dialog", { name: "Prévia de impressão" }).locator(".export-preview");
  await expect(preview.locator('[data-region="force"] .formula-line')).toHaveAttribute("aria-label", /12,5 × 10³ N$/);
  await expect(preview.locator('[data-region="force"] .numeric-result')).toContainText("12,5");
  const pdf = await page.pdf({ preferCSSPageSize: true });
  const text = execFileSync("pdftotext", ["-layout", "-", "-"], { input: pdf, encoding: "utf8" });
  expect(text).toMatch(/^\s*3 *\n[^\n]*12500 N = 12,5\s*×\s*10\s+N/m);
});
