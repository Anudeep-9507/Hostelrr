import React from 'react';
import { Armchair, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleEllipsis, FileBadge, FileText, Flame, House, Image, Paperclip, Pencil, Plus, ReceiptText, Settings2, ShoppingBasket, Sparkles, Tag, Trash2, Truck, Users, Wallet, Wifi, Wrench, X, Zap, Droplets } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useApp } from '../context/AppContext';
import { supabase } from '../supabaseClient';
import { deleteExpenseRecord, getExpenseReceiptUrl, removeExpenseReceipt, uploadExpenseReceipt } from '../lib/supabaseAPI';
import { cn } from '../lib/utils';
import { getExpenseMonthRange, summarizeExpenses } from '../lib/expenseCalculations';

type Category = { id: string; hostel_id: string; name: string; is_default: boolean };
type Expense = { id: string; hostel_id: string; category_id: string; amount: number; expense_date: string; description: string | null; receipt_path?: string | null; category?: { name: string } | null };
const DEFAULTS = ['Groceries & Food','Electricity','Water','Gas & Fuel','Internet & Wi-Fi','Furniture & Appliances','Repairs & Maintenance','Cleaning & Housekeeping','Staff Salaries','Rent & Property','Transportation','Licenses & Other Fees','Miscellaneous'];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const money = (value: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(value);
const monthLabel = (value: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}-01T00:00:00Z`));
const dateLabel = (value: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
const localKey = (hostelId: string) => `hostelrr_expenses:${hostelId}`;
const categoryIcon = (name: string): LucideIcon => {
  if (/grocer|food/i.test(name)) return ShoppingBasket;
  if (/electric/i.test(name)) return Zap;
  if (/water/i.test(name)) return Droplets;
  if (/gas|fuel/i.test(name)) return Flame;
  if (/internet|wi-fi|wifi/i.test(name)) return Wifi;
  if (/furniture|appliance/i.test(name)) return Armchair;
  if (/repair|maintenance/i.test(name)) return Wrench;
  if (/clean|housekeeping/i.test(name)) return Sparkles;
  if (/staff|salary/i.test(name)) return Users;
  if (/rent|property/i.test(name)) return House;
  if (/transport/i.test(name)) return Truck;
  if (/license|fee/i.test(name)) return FileBadge;
  if (/misc/i.test(name)) return CircleEllipsis;
  return Tag;
};

export default function Expenses() {
  const { hostelProfile, isDemoMode } = useApp();
  const hostelId = hostelProfile?.id as string | undefined;
  const [month, setMonth] = React.useState(() => today().slice(0, 7));
  const [categories, setCategories] = React.useState<Category[]>([]);
  const [expenses, setExpenses] = React.useState<Expense[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [showExpense, setShowExpense] = React.useState(false);
  const [showCategories, setShowCategories] = React.useState(false);
  const [editing, setEditing] = React.useState<Expense | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [categoryName, setCategoryName] = React.useState('');
  const [inlineCategoryName, setInlineCategoryName] = React.useState('');
  const [isAddingInlineCategory, setIsAddingInlineCategory] = React.useState(false);
  const [savingInlineCategory, setSavingInlineCategory] = React.useState(false);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [receiptFile, setReceiptFile] = React.useState<File | null>(null);
  const [removeReceipt, setRemoveReceipt] = React.useState(false);
  const [draft, setDraft] = React.useState({ category_id: '', amount: '', expense_date: today(), description: '' });

  const load = React.useCallback(async () => {
    setLoading(true);
    const { start, endExclusive } = getExpenseMonthRange(month);
    try {
      if (isDemoMode) {
        let stored: { categories: Category[]; expenses: Expense[] } = { categories: [], expenses: [] };
        try { stored = JSON.parse(localStorage.getItem(localKey(hostelId || 'demo')) || 'null') || stored; } catch { /* empty demo store */ }
        const cats = stored.categories.length ? stored.categories : DEFAULTS.map((name, i) => ({ id: `default-${i}`, hostel_id: hostelId || 'demo', name, is_default: true }));
        setCategories([...cats].sort((a, b) => Number(a.is_default) - Number(b.is_default) || a.name.localeCompare(b.name)));
        setExpenses(stored.expenses.filter(item => item.expense_date >= start && item.expense_date < endExclusive).sort((a,b) => b.expense_date.localeCompare(a.expense_date)));
      } else if (hostelId) {
        const [catRes, expRes] = await Promise.all([
          supabase.from('hostel_expense_categories').select('id,hostel_id,name,is_default').eq('hostel_id', hostelId).order('is_default', { ascending: true }).order('name'),
          supabase.from('hostel_expenses').select('id,hostel_id,category_id,amount,expense_date,description,receipt_path,category:hostel_expense_categories(name)').eq('hostel_id', hostelId).gte('expense_date', start).lt('expense_date', endExclusive).order('expense_date', { ascending: false }),
        ]);
        if (catRes.error) throw catRes.error;
        if (expRes.error) throw expRes.error;
        setCategories((catRes.data || []) as Category[]);
        setExpenses((expRes.data || []) as unknown as Expense[]);
      } else { setCategories([]); setExpenses([]); }
    } catch (error) { console.error(error); toast.error('Could not load expenses'); }
    finally { setLoading(false); }
  }, [hostelId, isDemoMode, month]);
  React.useEffect(() => { void load(); }, [load]);

  const persistDemo = (cats: Category[], items: Expense[]) => {
    try { localStorage.setItem(localKey(hostelId || 'demo'), JSON.stringify({ categories: cats, expenses: items })); return true; }
    catch { toast.error('Could not save changes'); return false; }
  };
  const openNew = () => { setEditing(null); setReceiptFile(null); setRemoveReceipt(false); setIsAddingInlineCategory(false); setInlineCategoryName(''); setDraft({ category_id: categories[0]?.id || '', amount: '', expense_date: today(), description: '' }); setShowExpense(true); };
  const openEdit = (item: Expense) => { setEditing(item); setReceiptFile(null); setRemoveReceipt(false); setIsAddingInlineCategory(false); setInlineCategoryName(''); setDraft({ category_id: item.category_id, amount: String(item.amount), expense_date: item.expense_date, description: item.description || '' }); setShowExpense(true); };
  const chooseReceipt = (file?: File) => {
    if (!file) { setReceiptFile(null); return; }
    const allowed = ['image/jpeg','image/png','image/webp','image/heic','application/pdf'];
    if (!allowed.includes(file.type)) { toast.error('Upload JPG, PNG, WebP, HEIC, or PDF files'); return; }
    if (file.size > 5 * 1024 * 1024) { toast.error('File must be 5 MB or smaller'); return; }
    setReceiptFile(file); setRemoveReceipt(false);
  };
  const openReceipt = async (expenseId: string) => {
    const tab = window.open('about:blank', '_blank');
    try {
      const url = await getExpenseReceiptUrl(expenseId);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (error) { tab?.close(); console.error(error); toast.error('Could not open receipt'); }
  };
  const saveExpense = async (event: React.FormEvent) => {
    event.preventDefault();
    const amount = Number(draft.amount);
    if (!draft.category_id) { toast.error('Choose a category'); return; }
    if (!Number.isFinite(amount) || amount <= 0) { toast.error('Amount must be greater than zero'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.expense_date)) { toast.error('Choose an expense date'); return; }
    if (!hostelId && !isDemoMode) { toast.error('Hostel profile is not ready'); return; }
    if (isDemoMode && receiptFile) { toast.error('Receipt uploads need a connected hostel account'); return; }
    setSaving(true);
    try {
      let savedExpenseId = editing?.id;
      let receiptIssue = false;
      if (isDemoMode) {
        let stored = { categories, expenses: [] as Expense[] };
        try { stored = JSON.parse(localStorage.getItem(localKey(hostelId || 'demo')) || 'null') || stored; } catch { /* empty demo store */ }
        const nextItem: Expense = { id: editing?.id || crypto.randomUUID(), hostel_id: hostelId || 'demo', category_id: draft.category_id, amount, expense_date: draft.expense_date, description: draft.description.trim() || null };
        const next = editing ? stored.expenses.map(x => x.id === editing.id ? nextItem : x) : [nextItem, ...stored.expenses];
        persistDemo(categories, next);
      } else {
        const values = { hostel_id: hostelId!, category_id: draft.category_id, amount, expense_date: draft.expense_date, description: draft.description.trim() || null };
        if (editing) {
          const { error } = await supabase.from('hostel_expenses').update(values).eq('id', editing.id).eq('hostel_id', hostelId);
          if (error) throw error;
        } else {
          const { data, error } = await supabase.from('hostel_expenses').insert(values).select('id').single();
          if (error) throw error;
          savedExpenseId = data.id;
        }

        if (receiptFile && savedExpenseId) {
          try { await uploadExpenseReceipt(savedExpenseId, receiptFile); }
          catch (error) { console.error(error); receiptIssue = true; }
        } else if (removeReceipt && savedExpenseId && editing?.receipt_path) {
          try { await removeExpenseReceipt(savedExpenseId); }
          catch (error) { console.error(error); receiptIssue = true; }
        }
      }
      if (receiptIssue) toast.error(`Expense ${editing ? 'updated' : 'saved'}, but receipt update failed. Edit expense to retry.`);
      else toast.success(editing ? 'Expense updated' : 'Expense saved');
      setShowExpense(false); await load();
    } catch (error) { console.error(error); toast.error('Could not save expense'); }
    finally { setSaving(false); }
  };
  const deleteExpense = async (item: Expense) => {
    if (!window.confirm(`Delete this ${money(Number(item.amount))} expense?`)) return;
    try {
      if (isDemoMode) {
        let stored = { categories, expenses: [] as Expense[] };
        try { stored = JSON.parse(localStorage.getItem(localKey(hostelId || 'demo')) || 'null') || stored; } catch { /* empty demo store */ }
        persistDemo(categories, stored.expenses.filter(x => x.id !== item.id));
      } else {
        await deleteExpenseRecord(item.id);
      }
      toast.success('Expense deleted'); await load();
    } catch (error) { console.error(error); toast.error('Could not delete expense'); }
  };
  const saveCategory = async (id?: string) => {
    const name = categoryName.trim();
    if (!name) { toast.error('Enter a category name'); return; }
    if (!hostelId && !isDemoMode) { toast.error('Hostel profile is not ready'); return; }
    try {
      let next: Category[];
      if (id) {
        next = categories.map(category => category.id === id ? { ...category, name } : category);
        if (isDemoMode) persistDemo(next, readDemoExpenses());
        else { const { error } = await supabase.from('hostel_expense_categories').update({ name }).eq('id', id).eq('hostel_id', hostelId); if (error) throw error; }
        toast.success('Category renamed'); setRenaming(null);
      } else {
        const category: Category = { id: crypto.randomUUID(), hostel_id: hostelId || 'demo', name, is_default: false };
        if (isDemoMode) { next = [...categories, category]; persistDemo(next, readDemoExpenses()); }
        else { const { data, error } = await supabase.from('hostel_expense_categories').insert({ hostel_id: hostelId, name }).select('id,hostel_id,name,is_default').single(); if (error) throw error; next = [...categories, data as Category]; }
        toast.success('Category added');
      }
      setCategories([...next!].sort((a, b) => Number(a.is_default) - Number(b.is_default) || a.name.localeCompare(b.name))); setCategoryName('');
    } catch (error) { console.error(error); toast.error('Could not save category. Names must be unique.'); }
  };
  const addInlineCategory = async () => {
    const name = inlineCategoryName.trim();
    if (!name) { toast.error('Enter a category name'); return; }
    if (categories.some(category => category.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { toast.error('Category already exists'); return; }
    if (!hostelId && !isDemoMode) { toast.error('Hostel profile is not ready'); return; }
    setSavingInlineCategory(true);
    try {
      let category: Category;
      if (isDemoMode) {
        category = { id: crypto.randomUUID(), hostel_id: hostelId || 'demo', name, is_default: false };
        if (!persistDemo([...categories, category], readDemoExpenses())) return;
      } else {
        const { data, error } = await supabase.from('hostel_expense_categories').insert({ hostel_id: hostelId, name }).select('id,hostel_id,name,is_default').single();
        if (error) throw error;
        category = data as Category;
      }
      setCategories(current => [...current, category].sort((a, b) => Number(a.is_default) - Number(b.is_default) || a.name.localeCompare(b.name)));
      setDraft(current => ({ ...current, category_id: category.id }));
      setInlineCategoryName('');
      setIsAddingInlineCategory(false);
      toast.success('Category added and selected');
    } catch (error) { console.error(error); toast.error('Could not add category. Names must be unique.'); }
    finally { setSavingInlineCategory(false); }
  };
  const readDemoExpenses = (): Expense[] => { try { return JSON.parse(localStorage.getItem(localKey(hostelId || 'demo')) || 'null')?.expenses || []; } catch { return []; } };
  const deleteCategory = async (category: Category) => {
    let used = isDemoMode ? readDemoExpenses().some(item => item.category_id === category.id) : false;
    if (!isDemoMode) {
      const { count, error } = await supabase.from('hostel_expenses').select('id', { count: 'exact', head: true }).eq('hostel_id', hostelId).eq('category_id', category.id);
      if (error) { toast.error('Could not check category usage'); return; }
      used = (count || 0) > 0;
    }
    if (used) { toast.error('Category is in use. Reassign or delete its expenses first.'); return; }
    if (!window.confirm(`Delete “${category.name}”?`)) return;
    try {
      const next = categories.filter(item => item.id !== category.id);
      if (isDemoMode) persistDemo(next, readDemoExpenses());
      else { const { error } = await supabase.from('hostel_expense_categories').delete().eq('id', category.id).eq('hostel_id', hostelId); if (error) throw error; }
      setCategories(next); toast.success('Category deleted');
    } catch (error) { console.error(error); toast.error('Category is in use or could not be deleted'); }
  };

  const { total, highest } = summarizeExpenses(expenses);
  const moveMonth = (delta: number) => { const [y,m] = month.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1)); setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`); };
  const categoryNameFor = (id: string) => categories.find(item => item.id === id)?.name || 'Category';
  const inputClass = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10';

  return <div className="min-h-full min-w-0 bg-slate-100/60 p-3 sm:p-4 md:p-8"><div className="mx-auto max-w-7xl">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-5 sm:pb-6"><div className="min-w-0"><h1 className="text-xl font-bold tracking-tight text-slate-950 sm:text-2xl">Expenses</h1><p className="mt-1 text-sm leading-6 text-slate-500">Track hostel operating costs by month.</p></div><div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap"><button onClick={() => setShowCategories(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"><Settings2 className="h-4 w-4 shrink-0"/><span className="sm:hidden">Categories</span><span className="hidden sm:inline">Manage categories</span></button><button onClick={openNew} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 sm:px-4"><Plus className="h-4 w-4 shrink-0"/>Add Expense</button></div></header>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 sm:mt-5"><div className="inline-flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-0.5 shadow-sm sm:gap-1 sm:p-1"><button aria-label="Previous month" onClick={() => moveMonth(-1)} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 sm:h-10 sm:w-10"><ChevronLeft className="h-4 w-4 sm:h-5 sm:w-5"/></button><label className="relative flex items-center gap-1.5 px-1.5 sm:gap-2 sm:px-2"><CalendarDays className="h-3.5 w-3.5 text-blue-600 sm:h-4 sm:w-4"/><span className="min-w-24 text-center text-xs font-semibold text-slate-800 sm:min-w-32 sm:text-sm">{monthLabel(month)}</span><input aria-label="Choose month" type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0"/></label><button aria-label="Next month" onClick={() => moveMonth(1)} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 sm:h-10 sm:w-10"><ChevronRight className="h-4 w-4 sm:h-5 sm:w-5"/></button></div><span className="hidden text-xs font-medium text-slate-400 sm:inline">Totals use expense date</span></div>
    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3"><Summary title="Total expenses" value={money(total)} icon={<Wallet className="h-5 w-5"/>}/><Summary title="Number of expenses" value={String(expenses.length)} icon={<ReceiptText className="h-5 w-5"/>}/><Summary title="Highest expense" value={money(highest)} icon={<IndianRupeeIcon/>} className="col-span-2 sm:col-span-1"/></div>
    <section className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_14px_35px_-24px_rgba(15,23,42,0.55)] sm:mt-5">
      {loading ? <div className="p-8 text-center text-sm text-slate-500">Loading expenses…</div> : expenses.length === 0 ? <div className="px-5 py-14 text-center"><div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-blue-50 text-blue-600"><ReceiptText className="h-6 w-6"/></div><h3 className="font-semibold text-slate-800">No expenses this month</h3><p className="mt-1 text-sm text-slate-500">Add your first expense to see it here.</p><button onClick={openNew} className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700"><Plus className="h-4 w-4"/>Add Expense</button></div> : <>
        <div className="hidden grid-cols-[130px_minmax(140px,1fr)_minmax(160px,2fr)_130px_96px] gap-3 bg-slate-50 px-5 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid"><span>Date</span><span>Category</span><span>Description</span><span className="text-right">Amount</span><span className="text-right">Actions</span></div>
        <div className="divide-y divide-slate-100">{expenses.map(item => <article key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 md:grid-cols-[130px_minmax(140px,1fr)_minmax(160px,2fr)_130px_96px] md:gap-3 md:px-5 md:py-4"><span className="order-3 flex items-center gap-1.5 text-xs font-medium text-slate-600 md:order-none md:text-sm"><CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-400 md:hidden"/>{dateLabel(item.expense_date)}</span><span className="order-1 flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-800 md:order-none"><CategoryGlyph name={categoryNameFor(item.category_id)} className="h-4 w-4 shrink-0 text-blue-600"/><span className="truncate">{categoryNameFor(item.category_id)}</span></span><div className="order-5 col-span-2 min-w-0 md:order-none md:col-span-1"><p className="break-words text-sm text-slate-500">{item.description || <span className="text-slate-400">No description</span>}</p>{item.receipt_path && <button onClick={() => void openReceipt(item.id)} className="mt-1 inline-flex min-h-8 items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900"><Paperclip className="h-3.5 w-3.5"/>View attachment</button>}</div><span className="order-2 text-right text-base font-bold text-slate-900 tabular-nums md:order-none md:text-sm">{money(Number(item.amount))}</span><div className="order-4 flex justify-end gap-1 md:order-none"><button onClick={() => openEdit(item)} aria-label="Edit expense" className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-blue-50 hover:text-blue-700"><Pencil className="h-4 w-4"/></button><button onClick={() => void deleteExpense(item)} aria-label="Delete expense" className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4"/></button></div></article>)}</div>
      </>}
    </section></div>

    {showExpense && <Modal title={editing ? 'Edit expense' : 'Add expense'} onClose={() => setShowExpense(false)}><form onSubmit={saveExpense} className="space-y-4"><Field label="Expense category"><div className="space-y-2"><CategoryPicker categories={categories} selectedId={draft.category_id} onSelect={id => setDraft(current => ({ ...current, category_id: id }))} onAdd={() => { setIsAddingInlineCategory(true); setInlineCategoryName(''); }} />{isAddingInlineCategory && <div className="flex gap-2"><input aria-label="New category name" autoFocus className={inputClass} value={inlineCategoryName} onChange={e => setInlineCategoryName(e.target.value)} onKeyDown={e => {if(e.key==='Enter'){e.preventDefault();void addInlineCategory();}if(e.key==='Escape')setIsAddingInlineCategory(false);}} placeholder="New category name" maxLength={80}/><button type="button" onClick={() => void addInlineCategory()} disabled={savingInlineCategory} className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"><Plus className="h-4 w-4"/>Add</button><button type="button" aria-label="Cancel adding category" onClick={() => setIsAddingInlineCategory(false)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><X className="h-4 w-4"/></button></div>}</div></Field><Field label="Amount (₹)"><input className={inputClass} type="number" min="0.01" step="0.01" value={draft.amount} onChange={e => setDraft({...draft, amount:e.target.value})} placeholder="0.00" required/></Field><Field label="Expense date"><input className={inputClass} type="date" value={draft.expense_date} onChange={e => setDraft({...draft, expense_date:e.target.value})} required/></Field><Field label="Description / note"><textarea className={cn(inputClass,'min-h-24 py-3')} value={draft.description} onChange={e => setDraft({...draft, description:e.target.value})} placeholder="Optional details" maxLength={1000}/></Field><Field label="Receipt or related file"><div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3"><div className="flex flex-wrap items-center gap-2"><label className={cn('inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100',isDemoMode&&'cursor-not-allowed opacity-50')}><Paperclip className="h-4 w-4"/>Choose file<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf,.jpg,.jpeg,.png,.webp,.heic,.pdf" disabled={isDemoMode||saving} onChange={e => {chooseReceipt(e.target.files?.[0]);e.currentTarget.value='';}}/></label>{editing?.receipt_path && !removeReceipt && !receiptFile && <button type="button" onClick={() => void openReceipt(editing.id)} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-blue-700 hover:bg-blue-50"><FileText className="h-4 w-4"/>View current file</button>}{(receiptFile || (editing?.receipt_path && !removeReceipt)) && <button type="button" onClick={() => {if(receiptFile){setReceiptFile(null);}else setRemoveReceipt(true);}} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4"/>Remove</button>}{removeReceipt && !receiptFile && <button type="button" onClick={() => setRemoveReceipt(false)} className="min-h-10 px-2 text-sm font-semibold text-slate-600">Undo removal</button>}</div>{receiptFile ? <p className="mt-2 flex items-center gap-2 truncate text-xs font-medium text-slate-600">{receiptFile.type.startsWith('image/')?<Image className="h-4 w-4 shrink-0 text-blue-600"/>:<FileText className="h-4 w-4 shrink-0 text-blue-600"/>}{receiptFile.name}</p> : removeReceipt ? <p className="mt-2 text-xs text-red-600">Current attachment removed when saved.</p> : <p className="mt-2 text-xs text-slate-500">JPG, PNG, WebP, HEIC, or PDF · max 5 MB. Private to hostel owners.</p>}{isDemoMode && <p className="mt-2 text-xs text-amber-700">Uploads need a connected hostel account.</p>}</div></Field><div className="flex justify-end gap-2 pt-1"><button type="button" onClick={() => setShowExpense(false)} className="min-h-11 rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button><button disabled={saving} className="min-h-11 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{saving ? 'Saving…' : 'Save expense'}</button></div></form></Modal>}
    {showCategories && <Modal title="Manage categories" onClose={() => setShowCategories(false)}><form className="mb-4 flex gap-2" onSubmit={e => {e.preventDefault(); void saveCategory();}}><input className={inputClass} value={categoryName} onChange={e => setCategoryName(e.target.value)} placeholder="New category name" maxLength={80}/><button aria-label="Add category" className="grid h-11 w-12 shrink-0 place-items-center rounded-xl bg-blue-600 text-white hover:bg-blue-700"><Plus className="h-5 w-5"/></button></form><div className="max-h-[55vh] space-y-1 overflow-y-auto">{categories.map(category => <div key={category.id} className="flex min-h-12 items-center justify-between gap-2 rounded-lg px-2 hover:bg-slate-50">{renaming === category.id ? <input autoFocus className={cn(inputClass,'h-10 min-h-10')} value={categoryName} onChange={e => setCategoryName(e.target.value)} onKeyDown={e => {if(e.key==='Enter'){e.preventDefault();void saveCategory(category.id);}if(e.key==='Escape')setRenaming(null);}}/> : <span className="flex items-center gap-2 text-sm text-slate-700"><CategoryGlyph name={category.name} className="h-4 w-4 shrink-0 text-blue-600"/>{category.name}{category.is_default && <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">Default</span>}</span>}<div className="flex shrink-0"><button aria-label="Rename expense category" onClick={() => {setRenaming(category.id);setCategoryName(category.name);}} className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:bg-blue-50 hover:text-blue-700"><Pencil className="h-4 w-4"/></button><button aria-label="Delete expense category" onClick={() => void deleteCategory(category)} className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4"/></button></div></div>)}</div><p className="mt-3 text-xs leading-5 text-slate-500">Unused categories can be deleted. Default categories can be renamed or deleted; their default status stays fixed.</p></Modal>}
  </div>;
}

function Summary({title,value,icon,className}:{title:string;value:string;icon:React.ReactNode;className?:string}) { return <div className={cn('flex h-full flex-col rounded-2xl border border-slate-200 bg-white p-3.5 shadow-[0_14px_35px_-24px_rgba(15,23,42,0.4)] sm:p-5',className)}><div className="flex items-center justify-between gap-2"><p className="text-xs font-medium leading-tight text-slate-500 sm:text-sm">{title}</p><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-600 sm:h-9 sm:w-9 sm:rounded-xl">{icon}</span></div><p className="mt-2 break-words text-lg font-bold tracking-tight text-slate-950 tabular-nums sm:mt-3 sm:text-2xl">{value}</p></div>; }
function CategoryPicker({categories,selectedId,onSelect,onAdd}:{categories:Category[];selectedId:string;onSelect:(id:string)=>void;onAdd:()=>void}) {
  const [open, setOpen] = React.useState(false);
  const selected = categories.find(category => category.id === selectedId);
  return <div className="space-y-1.5">
    <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(value => !value)} className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-slate-300 bg-white px-3 text-left text-sm text-slate-800 outline-none hover:border-slate-400 focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10">
      <CategoryGlyph name={selected?.name || 'Category'} className="h-4 w-4 shrink-0 text-blue-600"/>
      <span className={cn('flex-1 truncate', !selected && 'text-slate-400')}>{selected?.name || 'Choose category'}</span>
      <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform',open&&'rotate-180')}/>
    </button>
    {open && <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
      <div role="listbox" aria-label="Expense categories" className="max-h-52 overflow-y-auto p-1">
        {categories.length ? categories.map(category => <button type="button" role="option" aria-selected={category.id===selectedId} key={category.id} onClick={() => {onSelect(category.id);setOpen(false);}} className={cn('flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors',category.id===selectedId?'bg-blue-50 text-blue-800':'text-slate-700 hover:bg-slate-50')}>
          <CategoryGlyph name={category.name} className="h-4 w-4 shrink-0 text-blue-600"/><span className="flex-1 truncate">{category.name}</span>{category.id===selectedId&&<Check className="h-4 w-4 text-blue-600"/>}
        </button>) : <p className="px-3 py-2 text-sm text-slate-500">No categories yet</p>}
      </div>
      <div className="border-t border-slate-100 p-1"><button type="button" onClick={() => {setOpen(false);onAdd();}} className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm font-semibold text-blue-700 hover:bg-blue-50"><Plus className="h-4 w-4"/>Add new category</button></div>
    </div>}
  </div>;
}
function CategoryGlyph({name,className}:{name:string;className?:string}) { const Icon = categoryIcon(name); return <Icon aria-hidden="true" className={className}/>; }
function IndianRupeeIcon() { return <span className="text-lg font-semibold">₹</span>; }
function Field({label,children}:{label:string;children:React.ReactNode}) { return <label className="block space-y-1.5"><span className="text-sm font-semibold text-slate-700">{label}</span>{children}</label>; }
function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}) { return <div className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={e => {if(e.target===e.currentTarget)onClose();}}><section role="dialog" aria-modal="true" aria-label={title} className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-slate-200 bg-white px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-5 shadow-2xl sm:rounded-2xl sm:p-5"><header className="mb-5 flex items-center justify-between"><h2 className="text-lg font-bold text-slate-900">{title}</h2><button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5"/></button></header>{children}</section></div>; }
