export function rupeesToPaise(value: string | number): number {
  const input = typeof value === "number" ? String(value) : value.trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) throw new Error("Enter a non-negative amount with up to two decimal places.");
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? "").padEnd(2, "0") || "0");
  const total = rupees * 100 + paise;
  if (!Number.isSafeInteger(total)) throw new Error("Amount is too large to store safely.");
  return total;
}

export function formatINR(paise: number, compact = false): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2,
    notation: compact ? "compact" : "standard"
  }).format(rupees);
}
