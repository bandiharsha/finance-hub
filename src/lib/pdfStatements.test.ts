import { describe, expect, it } from "vitest";
import { readFinanceStatement } from "./pdfStatements";

describe("PDF input safeguards", () => {
  it("rejects non-PDF files before parsing", async () => {
    const file = new File(["not a statement"], "statement.txt", { type: "text/plain" });
    await expect(readFinanceStatement(file)).rejects.toThrow("Choose a PDF statement.");
  });

  it("rejects PDFs larger than 30 MB", async () => {
    const file = new File([new Uint8Array(30 * 1024 * 1024 + 1)], "large.pdf", { type: "application/pdf" });
    await expect(readFinanceStatement(file)).rejects.toThrow("smaller than 30 MB");
  });
});
