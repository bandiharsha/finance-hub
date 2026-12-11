export function rupeesToPaise(value: string | number): number {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Enter a valid non-negative amount.");
  return Math.round(amount * 100);
}

export function formatINR(paise: number, compact = false): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 0,
    notation: compact ? "compact" : "standard"
  }).format(rupees);
}
