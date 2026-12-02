export type UpiAccount = {
  upiId: string;
  displayName: string;
  isPrimary: boolean;
};

export type RentPaymentLink = {
  label: string;
  url: string;
  amount: number;
};

export type DueRentCycle = {
  id: string;
  cycleStart: string;
  dueDate: string;
  totalAmount: number;
  paidAmount: number;
  status: string;
};

export function getOutstandingDueCycles(cycles: DueRentCycle[], today: string) {
  return cycles.map(cycle => ({
    id: cycle.id,
    cycleStart: cycle.cycleStart.slice(0, 10),
    outstanding: Math.max(0, Number(cycle.totalAmount) - Number(cycle.paidAmount)),
    dueDate: cycle.dueDate.slice(0, 10),
    status: cycle.status,
  })).filter(cycle =>
    ['pending', 'partial', 'late', 'overdue'].includes(cycle.status) &&
    cycle.dueDate <= today && Number.isSafeInteger(cycle.outstanding) && cycle.outstanding > 0
  );
}

const UPI_ID_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z0-9.-]{2,64}$/;

export function validateUpiAccounts(accounts: UpiAccount[]): string | null {
  const seen = new Set<string>();
  for (const account of accounts) {
    const upiId = account.upiId.trim();
    if (!UPI_ID_PATTERN.test(upiId)) return `Enter a valid UPI ID for ${account.displayName.trim() || 'each account'}.`;
    if (account.displayName.length > 60 || /[\u0000-\u001f\u007f]/.test(account.displayName)) return 'Display names must be 60 characters or fewer and contain no line breaks.';
    const normalized = upiId.toLowerCase();
    if (seen.has(normalized)) return 'UPI IDs must be unique.';
    seen.add(normalized);
  }
  if (accounts.length > 0 && accounts.filter(account => account.isPrimary).length !== 1) {
    return 'Choose one primary UPI ID.';
  }
  return null;
}

export function appendRentPaymentLink(message: string, link: RentPaymentLink | null): string {
  if (!link) return message;
  const label = link.label.trim() || 'UPI';
  const formattedAmount = `₹${Number(link.amount).toLocaleString('en-IN')}`;
  const lines = message.split('\n');
  const amountPattern = /₹\s*[\d,]+(?:\.\d{1,2})?/;
  const amountLineIndex = lines.findIndex(line => amountPattern.test(line));
  if (amountLineIndex >= 0) {
    lines[amountLineIndex] = lines[amountLineIndex].replace(amountPattern, formattedAmount);
  }
  const dueDateIndex = lines.findIndex(line => /^\s*\*?Due Date\*?:/i.test(line));
  if (dueDateIndex >= 0) {
    lines[dueDateIndex] = lines[dueDateIndex].replace(/^\s*\*?Due Date\*?:/i, '*Due Date:*');
  }
  const instructionIndex = lines.findIndex(line => /please pay soon\s+(?:and|&)\s+reply\s+\*?PAID\*?\s+with\s+(?:a\s+)?screenshot\.?/i.test(line));
  if (instructionIndex >= 0) {
    lines[instructionIndex] = 'Please pay soon and reply *PAID* with a screenshot.';
  }
  const thankYouIndex = lines.findIndex(line => /^\s*Thank you,?\s*$/i.test(line));
  const signatureIndex = lines.findIndex(line => /^\s*Powered by Hostelrr\s*$/i.test(line));
  const insertAt = instructionIndex >= 0 ? instructionIndex + 1 :
    thankYouIndex >= 0 ? thankYouIndex : signatureIndex >= 0 ? signatureIndex : lines.length;
  lines.splice(insertAt, 0, '', '*Tap below to pay via UPI (mobile):*', `${label}: ${link.url}`, '');
  return lines.join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\n\n(?=Powered by Hostelrr\s*$)/m, '\n');
}

export async function createRentCycleReference(
  hostelId: string,
  residentId: string,
  amount: number,
  cycles: Array<{ id: string; outstanding: number }>,
): Promise<string> {
  const cycleData = cycles.map(cycle => `${cycle.id}:${cycle.outstanding}`).sort().join('|');
  const input = `${hostelId}|${residentId}|${amount}|${cycleData}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `HR${hex.slice(0, 32).toUpperCase()}`;
}
