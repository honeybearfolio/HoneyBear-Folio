import { describe, it, expect } from "vitest";
import {
  getJsonRows,
  parseCsvText,
  parseCsvPreview,
  parseJsonPreview,
  collectColumnsFromRows,
  parseFileForImport,
  parseFilePreview,
} from "../../utils/import-parser";

describe("import-parser", () => {
  it("extracts rows from HoneyBear JSON shape", () => {
    const parsed = {
      transactions: [{ date: "2024-01-01", amount: 10 }],
      accounts: [],
    };
    expect(getJsonRows(parsed)).toEqual([{ date: "2024-01-01", amount: 10 }]);
  });

  it("extracts rows from top-level array", () => {
    const rows = [{ payee: "Store" }];
    expect(getJsonRows(rows)).toEqual(rows);
  });

  it("extracts rows from data property", () => {
    const parsed = { data: [{ payee: "Shop" }] };
    expect(getJsonRows(parsed)).toEqual([{ payee: "Shop" }]);
  });

  it("parses CSV text into columns and rows", () => {
    const csv = "date,amount\n2024-01-01,10\n2024-01-02,20";
    const { columns, rows } = parseCsvText(csv);
    expect(columns).toEqual(["date", "amount"]);
    expect(rows).toHaveLength(2);
  });

  it("limits CSV preview to five rows", () => {
    const csv =
      "date,amount\n" +
      Array.from(
        { length: 8 },
        (_, i) => `2024-01-0${String(i + 1)},${String(i)}`,
      ).join("\n");
    const preview = parseCsvPreview(csv);
    expect(preview.previewRows).toHaveLength(5);
    expect(preview.parseError).toBeNull();
  });

  it("reports unsupported JSON structure", () => {
    const preview = parseJsonPreview(
      JSON.stringify({ meta: "only" }),
      "Unsupported JSON",
    );
    expect(preview.columns).toEqual([]);
    expect(preview.parseError).toBe("Unsupported JSON");
  });

  it("collects union of keys as columns", () => {
    const cols = collectColumnsFromRows([
      { date: "2024-01-01", amount: 1 },
      { payee: "Store", amount: 2 },
    ]);
    expect(cols.sort()).toEqual(["amount", "date", "payee"].sort());
  });

  it("parses OFX and QIF files into import rows", async () => {
    const ofxText = [
      "<OFX><BANKACCTFROM><ACCTID>123",
      "<BANKTRANLIST><STMTTRN><DTPOSTED>20240507",
      "<TRNAMT>-12.5<NAME>Cafe</STMTTRN></BANKTRANLIST></OFX>",
    ].join("");
    const ofx = new File([ofxText], "statement.OFX");
    const qif = new File(
      ["!Type:Bank\nD5/7/2024\nT12.5\nPCafe\n^"],
      "statement.qif",
    );

    await expect(parseFileForImport(ofx)).resolves.toMatchObject({
      rows: [{ date: "2024-05-07", account: "123", amount: -12.5 }],
    });
    await expect(parseFileForImport(qif)).resolves.toMatchObject({
      rows: [
        {
          date: "2024-05-07",
          account: "statement",
          payee: "Cafe",
          amount: 12.5,
        },
      ],
    });
  });

  it("previews supported financial files and reports empty statements", async () => {
    const file = new File(["<OFX></OFX>"], "empty.ofx");
    const preview = await parseFilePreview(file, {
      unsupportedJsonStructure: "Unsupported JSON",
      failedParseJson: (error) => error,
      failedParseExcel: (error) => error,
      noFinancialTransactions: "No transactions",
    });

    expect(preview.columns).toEqual([]);
    expect(preview.parseError).toBe("No transactions");
  });
});
