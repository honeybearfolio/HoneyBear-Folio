export interface FinancialTransactionRow extends Record<string, unknown> {
  date: string;
  account?: string;
  payee: string;
  amount: number;
  category: string;
  notes: string;
  currency?: string;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, "&");
}

function ofxValue(block: string, tag: string): string {
  const match = new RegExp(`<${tag}>([^<]*)`, "i").exec(block);
  return match?.[1] ? decodeXml(match[1].trim()) : "";
}

function ofxDate(value: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value);
  return match
    ? `${match[1] ?? ""}-${match[2] ?? ""}-${match[3] ?? ""}`
    : value;
}

export function parseOfxText(text: string): FinancialTransactionRow[] {
  const transactions: FinancialTransactionRow[] = [];
  const statements = [...text.matchAll(/<STMTRS>([\s\S]*?)<\/STMTRS>/gi)].map(
    (match) => match[1] ?? "",
  );
  const statementBlocks = statements.length > 0 ? statements : [text];

  for (const statement of statementBlocks) {
    const account = ofxValue(statement, "ACCTID") || ofxValue(text, "ACCTID");
    const currency = ofxValue(statement, "CURDEF") || ofxValue(text, "CURDEF");
    const transactionBlocks = statement.matchAll(
      /<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|$)/gi,
    );

    for (const match of transactionBlocks) {
      const block = match[1] ?? "";
      const date = ofxDate(ofxValue(block, "DTPOSTED"));
      const rawAmount = ofxValue(block, "TRNAMT");
      const amount = Number(rawAmount);
      if (!date || !rawAmount || !Number.isFinite(amount)) continue;

      const memo = ofxValue(block, "MEMO");
      const name = ofxValue(block, "NAME");
      const checkNumber = ofxValue(block, "CHECKNUM");
      transactions.push({
        date,
        account,
        payee: name || memo,
        amount,
        category: "",
        notes: [memo && name ? memo : "", checkNumber && `Check ${checkNumber}`]
          .filter(Boolean)
          .join(" "),
        currency,
      });
    }
  }

  return transactions;
}

function qifDate(value: string): string {
  const match = /^(\d{1,2})\/(\d{1,2})(?:\/|')?(\d{2}|\d{4})$/.exec(
    value.trim(),
  );
  if (!match) return value.trim();
  const month = match[1] ?? "";
  const day = match[2] ?? "";
  const rawYear = match[3] ?? "";
  const year =
    rawYear && rawYear.length === 2
      ? String(
          Number(rawYear) >= 70
            ? 1900 + Number(rawYear)
            : 2000 + Number(rawYear),
        )
      : rawYear;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

export function parseQifText(
  text: string,
  fallbackAccount: string,
): FinancialTransactionRow[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const transactions: FinancialTransactionRow[] = [];
  let account = "";
  let currentType = "";
  let current: Record<string, string> | null = null;

  const saveTransaction = () => {
    if (!current) return;
    const amountText = current.T ?? current.U ?? "";
    const amount = Number(amountText.replace(/,/g, ""));
    if (current.D && Number.isFinite(amount)) {
      transactions.push({
        date: qifDate(current.D),
        account: account || fallbackAccount,
        payee: current.P ?? "",
        amount,
        category: current.L ?? "",
        notes: current.M ?? "",
      });
    }
    current = null;
  };

  for (const line of lines) {
    if (line.startsWith("!Account")) {
      saveTransaction();
      currentType = "";
      account = "";
    } else if (line.startsWith("!Type:")) {
      saveTransaction();
      currentType = line.slice("!Type:".length).trim();
    } else if (line === "^") {
      saveTransaction();
    } else if (line.startsWith("N") && !current && !currentType) {
      account = line.slice(1).trim();
    } else if (currentType && /^[DTPMLU]/.test(line)) {
      current ??= {};
      const key = line[0];
      const value = line.slice(1).trim();
      if (key) current[key] = value;
    }
  }
  saveTransaction();

  return transactions;
}

export interface ExportTransaction {
  id: string | number;
  date: string;
  amount: number;
  payee: string;
  category?: string;
  notes?: string;
  currency?: string;
  account_id: string | number;
}

export interface ExportAccount {
  id: string | number;
  name: string;
  currency?: string;
  balance?: number;
}

function safeQifValue(value: string | number | null | undefined): string {
  return (value ?? "")
    .toString()
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function qifExportDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return match
    ? `${match[2] ?? ""}/${match[3] ?? ""}/${match[1] ?? ""}`
    : safeQifValue(date);
}

export function exportQif(
  transactions: ExportTransaction[],
  accounts: ExportAccount[],
): string {
  const accountName = (id: string | number) =>
    accounts.find((account) => account.id === id)?.name ?? String(id);
  const groups = new Map<string, ExportTransaction[]>();
  for (const transaction of transactions) {
    const name = accountName(transaction.account_id);
    const group = groups.get(name) ?? [];
    group.push(transaction);
    groups.set(name, group);
  }

  const sections: string[] = [];
  for (const [name, group] of groups) {
    sections.push(
      "!Account",
      `N${safeQifValue(name)}`,
      "TBank",
      "^",
      "!Type:Bank",
    );
    for (const transaction of group) {
      sections.push(
        `D${qifExportDate(transaction.date)}`,
        `T${String(transaction.amount)}`,
        `P${safeQifValue(transaction.payee)}`,
      );
      if (transaction.category) {
        sections.push(`L${safeQifValue(transaction.category)}`);
      }
      if (transaction.notes) {
        sections.push(`M${safeQifValue(transaction.notes)}`);
      }
      sections.push("^");
    }
  }
  return `${sections.join("\n")}\n`;
}

function escapeXml(value: string | number): string {
  return Array.from(String(value), (character) => {
    if (character === "&") return "&amp;";
    if (character === "<") return "&lt;";
    if (character === ">") return "&gt;";
    if (character === '"') return "&quot;";
    if (character === "'") return "&apos;";
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && codePoint > 127
      ? `&#${String(codePoint)};`
      : character;
  }).join("");
}

function ofxDateTime(date: string): string {
  return date.replace(/-/g, "").slice(0, 8);
}

export function exportOfx(
  transactions: ExportTransaction[],
  accounts: ExportAccount[],
  defaultCurrency: string,
  asOfDate: string,
): string {
  const groups = new Map<string | number, ExportTransaction[]>();
  for (const transaction of transactions) {
    const group = groups.get(transaction.account_id) ?? [];
    group.push(transaction);
    groups.set(transaction.account_id, group);
  }

  const statements = [...groups].map(([accountId, group]) => {
    const account = accounts.find((candidate) => candidate.id === accountId);
    const dates = group.map((transaction) => ofxDateTime(transaction.date));
    const startDate = dates.reduce((earliest, date) =>
      date < earliest ? date : earliest,
    );
    const endDate = dates.reduce(
      (latest, date) => (date > latest ? date : latest),
      ofxDateTime(asOfDate),
    );
    const currency = account?.currency || group[0]?.currency || defaultCurrency;
    const entries = group
      .map((transaction) => {
        const memo = [transaction.category, transaction.notes]
          .filter(Boolean)
          .join("; ");
        return [
          "<STMTTRN>",
          `<TRNTYPE>${transaction.amount < 0 ? "DEBIT" : "CREDIT"}`,
          `<DTPOSTED>${ofxDateTime(transaction.date)}`,
          `<TRNAMT>${String(transaction.amount)}`,
          `<FITID>${escapeXml(transaction.id)}`,
          `<NAME>${escapeXml(transaction.payee)}`,
          ...(memo ? [`<MEMO>${escapeXml(memo)}`] : []),
          "</STMTTRN>",
        ].join("\n");
      })
      .join("\n");

    return [
      "<STMTTRNRS>",
      `<TRNUID>${escapeXml(accountId)}`,
      "<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>",
      "<STMTRS>",
      `<CURDEF>${escapeXml(currency)}`,
      "<BANKACCTFROM>",
      `<ACCTID>${escapeXml(account?.name ?? accountId)}`,
      "<ACCTTYPE>CHECKING</ACCTTYPE>",
      "</BANKACCTFROM>",
      "<BANKTRANLIST>",
      `<DTSTART>${startDate}`,
      `<DTEND>${endDate}`,
      entries,
      "</BANKTRANLIST>",
      `<LEDGERBAL><BALAMT>${String(account?.balance ?? 0)}</BALAMT><DTASOF>${endDate}</LEDGERBAL>`,
      "</STMTRS>",
      "</STMTTRNRS>",
    ].join("\n");
  });

  return [
    "OFXHEADER:100",
    "DATA:OFXSGML",
    "VERSION:102",
    "SECURITY:NONE",
    "ENCODING:USASCII",
    "CHARSET:1252",
    "COMPRESSION:NONE",
    "OLDFILEUID:NONE",
    "NEWFILEUID:NONE",
    "",
    "<OFX>",
    "<BANKMSGSRSV1>",
    ...statements,
    "</BANKMSGSRSV1>",
    "</OFX>",
    "",
  ].join("\n");
}
