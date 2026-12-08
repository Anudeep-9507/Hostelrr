export type ExpenseAmount = { amount: number | string };

export function getExpenseMonthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  if (!year || monthNumber < 1 || monthNumber > 12) throw new Error('Invalid expense month');
  const nextYear = year + (monthNumber === 12 ? 1 : 0);
  const nextMonth = monthNumber === 12 ? 1 : monthNumber + 1;
  return { start: `${month}-01`, endExclusive: `${nextYear}-${String(nextMonth).padStart(2, '0')}-01` };
}

export function summarizeExpenses(expenses: ExpenseAmount[]) {
  return expenses.reduce((summary, expense) => {
    const amount = Number(expense.amount);
    return { total: summary.total + amount, count: summary.count + 1, highest: Math.max(summary.highest, amount) };
  }, { total: 0, count: 0, highest: 0 });
}
