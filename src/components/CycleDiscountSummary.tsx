import React from 'react';

type CycleDiscountSummaryProps = {
  totalAmount?: number | string | null;
  discountAmount?: number | string | null;
  className?: string;
};

export default function CycleDiscountSummary({ totalAmount, discountAmount, className = '' }: CycleDiscountSummaryProps) {
  const total = Number(totalAmount) || 0;
  const discount = Math.max(0, Number(discountAmount) || 0);
  if (total <= 0 || discount <= 0) return null;

  const money = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;
  return (
    <p className={`text-xs font-medium text-emerald-700 ${className}`}>
      <span className="text-slate-500">Cycle rent </span>
      <span className="text-slate-500 line-through">{money(total)}</span>
      <span> − {money(discount)} discount = </span>
      <strong>{money(Math.max(0, total - discount))}</strong>
    </p>
  );
}
