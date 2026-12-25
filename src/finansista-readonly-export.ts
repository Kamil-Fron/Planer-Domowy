import type { Transaction, Bill, BudgetLimit, DebtItem, MortgageLoan } from './types';

const EXPENSE = ['Jedzenie i artykuły spożywcze','Remont i dom','Dla kotów i zwierząt','Rachunki i media','Zobowiązania i pożyczki','Kredyty i pożyczki','Zdrowie i kosmetyki','Transport i paliwo','Rozrywka i hobby','Odzież i obuwie','Edukacja i książki','Inne wydatki'] as const;
const INCOME = ['Wypłata z etatu','Premia / Bonus','Gotówka','Zobowiązania i pożyczki','Zwrot (zakupy, podatki)','Freelance / Zlecenia','Świadczenia / 800+','Sprzedaż (Vinted, OLX)','Prezent / Darowizna','Odsetki / Inwestycje','Alimenty','Inne wpływy'] as const;
const SERVICE = ['woda','prąd','gaz','czynsz','internet','ogrzewanie','śmieci','telefon','subskrypcje','kredyt','inne'] as const;

export function validFinanceDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === value;
}
function cents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100))) throw new Error('Nieprawidłowa kwota w danych.');
  return Math.round(value * 100);
}
function choice<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? value as T : fallback;
}
type Inputs = {transactions: Transaction[]; bills: Bill[]; budgetLimits: BudgetLimit[]; debts: DebtItem[]; mortgages: MortgageLoan[]};
export function buildFinanceExport(input: Inputs, from: string, to: string) {
  if (!validFinanceDate(from) || !validFinanceDate(to) || from > to) throw new Error('Sprawdź zakres dat.');
  const transactions = input.transactions.filter(t => {
    if (!validFinanceDate(t.date)) throw new Error('Wykryto transakcję z nieprawidłową datą.');
    return t.date >= from && t.date <= to;
  }).map(t => {
    if (t.type !== 'income' && t.type !== 'expense') throw new Error('Nieprawidłowy typ transakcji.');
    return { date:t.date, type:t.type, cents:cents(t.amount), category:t.type === 'expense' ? choice(t.category, EXPENSE, 'Inne wydatki') : choice(t.category, INCOME, 'Inne wpływy'), rollover:t.isBalanceRollover === true };
  });
  return {
    schema:'planer-finansista-v1', currency:'PLN', from, to,
    transactions,
    bills:input.bills.map(b=>({service:choice(b.serviceType,SERVICE,'inne'), cents:cents(b.amount), dueDate:validFinanceDate(b.dueDate)?b.dueDate:null, status:choice(b.status,['pending','paid','overdue'] as const,'pending')})),
    limits:input.budgetLimits.map(b=>({category:choice(b.category,EXPENSE,'Inne wydatki'), cents:cents(b.monthlyLimit)})),
    debts:input.debts.map(d=>({kind:choice(d.type,['borrowed','lent'] as const,'borrowed'), status:choice(d.status,['active','settled'] as const,'active'), remainingCents:cents(d.currentRemaining), dueDate:validFinanceDate(d.dueDate)?d.dueDate:null, monthlyCents:d.monthlyPayment == null ? null : cents(d.monthlyPayment)})),
    mortgages:input.mortgages.map(m=>({remainingCents:cents(m.remainingPrincipal), monthlyCents:cents(m.monthlyPayment), interestRate:typeof m.interestRate === 'number' && Number.isFinite(m.interestRate) && m.interestRate >= 0 ? m.interestRate : null})),
  };
}
