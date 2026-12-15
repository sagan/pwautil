// Pure financial math engine — zero external dependencies, deterministic & high precision.

export type LoanMethod = "equal-payment" | "equal-principal" | "interest-only";

export interface LoanInput {
  principal: number; // Loan amount > 0
  annualRatePercent: number; // Annual interest rate in %, e.g. 3.5
  months: number; // Total repayment months >= 1
  method: LoanMethod;
}

export interface LoanScheduleRow {
  month: number;
  year: number;
  payment: number;
  principal: number;
  interest: number;
  remainingBalance: number;
  cumulativeInterest: number;
  cumulativePrincipal: number;
}

export interface LoanYearlyRow {
  year: number;
  monthsCount: number;
  payment: number;
  principal: number;
  interest: number;
  endingBalance: number;
  cumulativeInterest: number;
}

export interface LoanResult {
  principal: number;
  annualRatePercent: number;
  months: number;
  method: LoanMethod;
  firstMonthPayment: number;
  lastMonthPayment: number;
  monthlyDecrease: number; // > 0 only for equal-principal
  totalPayment: number;
  totalInterest: number;
  interestRatio: number; // totalInterest / totalPayment (0..1)
  schedule: LoanScheduleRow[];
  yearlySchedule: LoanYearlyRow[];
}

export function calculateLoan(input: LoanInput): LoanResult | null {
  const { principal, annualRatePercent, months, method } = input;
  if (!Number.isFinite(principal) || principal <= 0) return null;
  if (!Number.isFinite(annualRatePercent) || annualRatePercent < 0) return null;
  const n = Math.round(months);
  if (!Number.isFinite(n) || n < 1 || n > 1200) return null;

  const monthlyRate = annualRatePercent / 100 / 12;
  const schedule: LoanScheduleRow[] = [];

  let balance = principal;
  let cumulativeInterest = 0;
  let cumulativePrincipal = 0;

  let fixedMonthlyPayment = 0;
  if (method === "equal-payment") {
    if (monthlyRate === 0) {
      fixedMonthlyPayment = principal / n;
    } else {
      const factor = Math.pow(1 + monthlyRate, n);
      fixedMonthlyPayment = (principal * monthlyRate * factor) / (factor - 1);
    }
  }

  const fixedMonthlyPrincipal = method === "equal-principal" ? principal / n : 0;

  for (let m = 1; m <= n; m++) {
    const interest = balance * monthlyRate;
    let princ = 0;
    let payment = 0;

    if (method === "equal-payment") {
      if (m === n) {
        princ = balance;
        payment = princ + interest;
      } else {
        payment = fixedMonthlyPayment;
        princ = payment - interest;
      }
    } else if (method === "equal-principal") {
      princ = m === n ? balance : fixedMonthlyPrincipal;
      payment = princ + interest;
    } else {
      // interest-only
      princ = m === n ? balance : 0;
      payment = princ + interest;
    }

    balance = Math.max(0, balance - princ);
    if (m === n) balance = 0;
    cumulativeInterest += interest;
    cumulativePrincipal += princ;

    schedule.push({
      month: m,
      year: Math.ceil(m / 12),
      payment,
      principal: princ,
      interest,
      remainingBalance: balance,
      cumulativeInterest,
      cumulativePrincipal,
    });
  }

  const yearlySchedule: LoanYearlyRow[] = [];
  for (const row of schedule) {
    let yr = yearlySchedule[row.year - 1];
    if (!yr) {
      yr = {
        year: row.year,
        monthsCount: 0,
        payment: 0,
        principal: 0,
        interest: 0,
        endingBalance: row.remainingBalance,
        cumulativeInterest: row.cumulativeInterest,
      };
      yearlySchedule.push(yr);
    }
    yr.monthsCount += 1;
    yr.payment += row.payment;
    yr.principal += row.principal;
    yr.interest += row.interest;
    yr.endingBalance = row.remainingBalance;
    yr.cumulativeInterest = row.cumulativeInterest;
  }

  const totalInterest = cumulativeInterest;
  const totalPayment = principal + totalInterest;
  const firstMonthPayment = schedule[0]?.payment ?? 0;
  const lastMonthPayment = schedule[schedule.length - 1]?.payment ?? 0;
  const monthlyDecrease = method === "equal-principal" ? fixedMonthlyPrincipal * monthlyRate : 0;

  return {
    principal,
    annualRatePercent,
    months: n,
    method,
    firstMonthPayment,
    lastMonthPayment,
    monthlyDecrease,
    totalPayment,
    totalInterest,
    interestRatio: totalPayment > 0 ? totalInterest / totalPayment : 0,
    schedule,
    yearlySchedule,
  };
}

// ============================================================================
// PV / FV & NPV Calculations
// ============================================================================

export type CompoundingFreq = "annual" | "semiannual" | "quarterly" | "monthly" | "daily" | "continuous";

export function freqToPeriodsPerYear(freq: CompoundingFreq): number {
  switch (freq) {
    case "annual":
      return 1;
    case "semiannual":
      return 2;
    case "quarterly":
      return 4;
    case "monthly":
      return 12;
    case "daily":
      return 365;
    case "continuous":
      return Infinity;
  }
}

export function effectiveAnnualRate(nominalAnnualRate: number, freq: CompoundingFreq): number {
  if (freq === "continuous") {
    return Math.exp(nominalAnnualRate) - 1;
  }
  const m = freqToPeriodsPerYear(freq);
  return Math.pow(1 + nominalAnnualRate / m, m) - 1;
}

export interface PvFvInput {
  mode: "pv" | "fv"; // solve for PV given FV, or solve for FV given PV
  amount: number; // FV (if mode=pv) or PV (if mode=fv)
  annualRatePercent: number;
  years: number;
  compounding: CompoundingFreq;
  pmt: number; // Optional periodic cash flow (per year)
  pmtAtBeginning: boolean; // Annuity due vs ordinary annuity
}

export interface PvFvRow {
  year: number;
  discountFactor: number;
  lumpValue: number;
  cumulativePmtValue: number;
  totalValue: number;
}

export interface PvFvResult {
  mode: "pv" | "fv";
  lumpResult: number;
  annuityResult: number;
  totalResult: number;
  totalNominalCash: number;
  totalDiscountOrInterest: number;
  discountFactor: number;
  effectiveAnnualRatePercent: number;
  rows: PvFvRow[];
}

export function calculatePvFv(input: PvFvInput): PvFvResult | null {
  const { mode, amount, annualRatePercent, years, compounding, pmt, pmtAtBeginning } = input;
  if (!Number.isFinite(amount) || !Number.isFinite(annualRatePercent) || !Number.isFinite(years)) return null;
  if (years < 0 || years > 200) return null;
  if (annualRatePercent <= -100) return null;

  const r = annualRatePercent / 100;
  const ear = effectiveAnnualRate(r, compounding);

  const growthFactorAt = (t: number): number => {
    if (t === 0) return 1;
    if (compounding === "continuous") return Math.exp(r * t);
    const m = freqToPeriodsPerYear(compounding);
    return Math.pow(1 + r / m, m * t);
  };

  const gfTotal = growthFactorAt(years);
  const dfTotal = 1 / gfTotal;

  let lumpResult = 0;
  let annuityResult = 0;

  if (mode === "pv") {
    lumpResult = amount * dfTotal;
    if (pmt !== 0 && years > 0) {
      if (Math.abs(ear) < 1e-12) {
        annuityResult = pmt * years;
      } else {
        const base = pmt * ((1 - Math.pow(1 + ear, -years)) / ear);
        annuityResult = pmtAtBeginning ? base * (1 + ear) : base;
      }
    }
  } else {
    lumpResult = amount * gfTotal;
    if (pmt !== 0 && years > 0) {
      if (Math.abs(ear) < 1e-12) {
        annuityResult = pmt * years;
      } else {
        const base = pmt * ((Math.pow(1 + ear, years) - 1) / ear);
        annuityResult = pmtAtBeginning ? base * (1 + ear) : base;
      }
    }
  }

  const totalResult = lumpResult + annuityResult;
  const totalNominalCash = amount + pmt * years;
  const totalDiscountOrInterest =
    mode === "pv" ? totalNominalCash - totalResult : totalResult - totalNominalCash;

  const wholeYears = Math.min(Math.ceil(years), 100);
  const rows: PvFvRow[] = [];
  for (let y = 1; y <= wholeYears; y++) {
    const t = y === wholeYears && years < wholeYears ? years : y;
    const gf = growthFactorAt(t);
    const df = 1 / gf;
    let lVal = 0;
    let aVal = 0;
    if (mode === "pv") {
      lVal = amount * df;
      if (pmt !== 0) {
        if (Math.abs(ear) < 1e-12) {
          aVal = pmt * t;
        } else {
          const base = pmt * ((1 - Math.pow(1 + ear, -t)) / ear);
          aVal = pmtAtBeginning ? base * (1 + ear) : base;
        }
      }
    } else {
      lVal = amount * gf;
      if (pmt !== 0) {
        if (Math.abs(ear) < 1e-12) {
          aVal = pmt * t;
        } else {
          const base = pmt * ((Math.pow(1 + ear, t) - 1) / ear);
          aVal = pmtAtBeginning ? base * (1 + ear) : base;
        }
      }
    }
    rows.push({
      year: t,
      discountFactor: df,
      lumpValue: lVal,
      cumulativePmtValue: aVal,
      totalValue: lVal + aVal,
    });
  }

  return {
    mode,
    lumpResult,
    annuityResult,
    totalResult,
    totalNominalCash,
    totalDiscountOrInterest,
    discountFactor: dfTotal,
    effectiveAnnualRatePercent: ear * 100,
    rows,
  };
}

export interface NpvRow {
  period: number;
  cashFlow: number;
  discountFactor: number;
  presentValue: number;
  cumulativeCashFlow: number;
  cumulativePv: number;
}

export interface NpvResult {
  npv: number;
  pvOfFutureFlows: number;
  initialCashFlow: number;
  totalNominalCashFlow: number;
  profitabilityIndex: number | null; // PV(future) / |CF0| when CF0 < 0
  irrPeriodPercent: number | null;
  staticPaybackPeriod: number | null;
  discountedPaybackPeriod: number | null;
  rows: NpvRow[];
}

export function calculateNpv(discountRatePercent: number, cashFlows: number[]): NpvResult | null {
  if (!Number.isFinite(discountRatePercent) || discountRatePercent <= -100) return null;
  if (!cashFlows.length || cashFlows.some((v) => !Number.isFinite(v))) return null;

  const r = discountRatePercent / 100;
  const rows: NpvRow[] = [];
  let npv = 0;
  let pvOfFutureFlows = 0;
  let totalNominalCashFlow = 0;
  let cumulativeCashFlow = 0;
  let cumulativePv = 0;
  let staticPaybackPeriod: number | null = null;
  let discountedPaybackPeriod: number | null = null;

  for (let t = 0; t < cashFlows.length; t++) {
    const cf = cashFlows[t];
    const df = 1 / Math.pow(1 + r, t);
    const pv = cf * df;
    const prevCumCf = cumulativeCashFlow;
    const prevCumPv = cumulativePv;

    cumulativeCashFlow += cf;
    cumulativePv += pv;
    totalNominalCashFlow += cf;
    npv += pv;
    if (t > 0) pvOfFutureFlows += pv;

    if (t > 0 && staticPaybackPeriod === null && prevCumCf < 0 && cumulativeCashFlow >= 0 && cf > 0) {
      staticPaybackPeriod = t - 1 + -prevCumCf / cf;
    }
    if (t > 0 && discountedPaybackPeriod === null && prevCumPv < 0 && cumulativePv >= 0 && pv > 0) {
      discountedPaybackPeriod = t - 1 + -prevCumPv / pv;
    }

    rows.push({
      period: t,
      cashFlow: cf,
      discountFactor: df,
      presentValue: pv,
      cumulativeCashFlow,
      cumulativePv,
    });
  }

  const initialCashFlow = cashFlows[0] ?? 0;
  const profitabilityIndex = initialCashFlow < 0 ? pvOfFutureFlows / Math.abs(initialCashFlow) : null;
  const irrRes = calculatePeriodicIrr(cashFlows, 1);

  return {
    npv,
    pvOfFutureFlows,
    initialCashFlow,
    totalNominalCashFlow,
    profitabilityIndex,
    irrPeriodPercent: irrRes.ok ? irrRes.periodIrrPercent : null,
    staticPaybackPeriod,
    discountedPaybackPeriod,
    rows,
  };
}

// ============================================================================
// IRR, XIRR & Nominal-to-Effective Yield Solver
// ============================================================================

export type PeriodUnit = "year" | "half-year" | "quarter" | "month";

export function periodUnitToPerYear(unit: PeriodUnit): number {
  switch (unit) {
    case "year":
      return 1;
    case "half-year":
      return 2;
    case "quarter":
      return 4;
    case "month":
      return 12;
  }
}

export interface IrrSolveResult {
  ok: boolean;
  errorCode?: "insufficient" | "no_sign_change" | "no_convergence";
  periodIrrPercent: number;
  annualIrrPercent: number;
  totalInflow: number;
  totalOutflow: number;
  netProfit: number;
  roiPercent: number | null;
  signChanges: number;
}

/**
 * Robust root finder for strictly-positive (1 + r) domain using bracketing + bisection/secant.
 */
function solveIrrRoot(
  npvFn: (rate: number) => number,
  derivFn?: (rate: number) => number,
): number | null {
  // 1. Try fast Newton-Raphson from a few common guesses
  if (derivFn) {
    const guesses = [0.05, 0.1, 0.01, -0.05, 0.25, 0.5, -0.2];
    for (const g of guesses) {
      let r = g;
      for (let iter = 0; iter < 60; iter++) {
        if (r <= -0.999999 || r > 1e6 || !Number.isFinite(r)) break;
        const f = npvFn(r);
        if (!Number.isFinite(f)) break;
        if (Math.abs(f) < 1e-8) return r;
        const df = derivFn(r);
        if (!Number.isFinite(df) || Math.abs(df) < 1e-14) break;
        const next = r - f / df;
        if (Math.abs(next - r) < 1e-11 && Math.abs(npvFn(next)) < 1e-6) return next;
        r = next;
      }
    }
  }

  // 2. Grid scan to find a bracket [lo, hi] where npvFn changes sign
  const grid: number[] = [];
  for (let r = -0.99; r < -0.5; r += 0.05) grid.push(r);
  for (let r = -0.5; r < 0.5; r += 0.01) grid.push(r);
  for (let r = 0.5; r < 5; r += 0.05) grid.push(r);
  for (let r = 5; r <= 100; r += 1) grid.push(r);
  grid.push(500, 1000, 10000);

  // Prefer the root closest to 0 if multiple brackets exist
  const brackets: [number, number][] = [];
  let prevR = grid[0];
  let prevF = npvFn(prevR);
  for (let i = 1; i < grid.length; i++) {
    const curR = grid[i];
    const curF = npvFn(curR);
    if (Number.isFinite(curF) && Math.abs(curF) < 1e-10) return curR;
    if (Number.isFinite(prevF) && Number.isFinite(curF) && prevF * curF < 0) {
      brackets.push([prevR, curR]);
    }
    prevR = curR;
    prevF = curF;
  }

  if (brackets.length === 0) return null;

  // Pick bracket closest to 0
  brackets.sort((a, b) => Math.abs((a[0] + a[1]) / 2) - Math.abs((b[0] + b[1]) / 2));
  let [lo, hi] = brackets[0];
  let fLo = npvFn(lo);

  for (let iter = 0; iter < 120; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = npvFn(mid);
    if (!Number.isFinite(fMid)) return null;
    if (Math.abs(fMid) < 1e-10 || Math.abs(hi - lo) < 1e-12) {
      return mid;
    }
    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

function countSignChanges(values: number[]): number {
  let changes = 0;
  let lastSign = 0;
  for (const v of values) {
    if (v === 0) continue;
    const s = v > 0 ? 1 : -1;
    if (lastSign !== 0 && s !== lastSign) changes++;
    lastSign = s;
  }
  return changes;
}

export function calculatePeriodicIrr(cashFlows: number[], periodsPerYear = 1): IrrSolveResult {
  const empty: IrrSolveResult = {
    ok: false,
    errorCode: "insufficient",
    periodIrrPercent: 0,
    annualIrrPercent: 0,
    totalInflow: 0,
    totalOutflow: 0,
    netProfit: 0,
    roiPercent: null,
    signChanges: 0,
  };

  if (cashFlows.length < 2 || cashFlows.some((v) => !Number.isFinite(v))) {
    return empty;
  }

  let totalInflow = 0;
  let totalOutflow = 0;
  for (const cf of cashFlows) {
    if (cf > 0) totalInflow += cf;
    else if (cf < 0) totalOutflow += -cf;
  }

  const netProfit = totalInflow - totalOutflow;
  const roiPercent = totalOutflow > 0 ? (netProfit / totalOutflow) * 100 : null;
  const signChanges = countSignChanges(cashFlows);

  if (totalInflow === 0 || totalOutflow === 0) {
    return {
      ...empty,
      errorCode: "no_sign_change",
      totalInflow,
      totalOutflow,
      netProfit,
      roiPercent,
      signChanges,
    };
  }

  const npvFn = (r: number) => {
    let sum = 0;
    for (let t = 0; t < cashFlows.length; t++) {
      sum += cashFlows[t] / Math.pow(1 + r, t);
    }
    return sum;
  };

  const derivFn = (r: number) => {
    let sum = 0;
    for (let t = 1; t < cashFlows.length; t++) {
      sum += (-t * cashFlows[t]) / Math.pow(1 + r, t + 1);
    }
    return sum;
  };

  const root = solveIrrRoot(npvFn, derivFn);
  if (root === null || !Number.isFinite(root)) {
    return {
      ...empty,
      errorCode: "no_convergence",
      totalInflow,
      totalOutflow,
      netProfit,
      roiPercent,
      signChanges,
    };
  }

  const annualIrr = Math.pow(1 + root, periodsPerYear) - 1;
  return {
    ok: true,
    periodIrrPercent: root * 100,
    annualIrrPercent: annualIrr * 100,
    totalInflow,
    totalOutflow,
    netProfit,
    roiPercent,
    signChanges,
  };
}

export interface DatedCashFlow {
  date: string; // YYYY-MM-DD
  amount: number;
}

export interface XirrSolveResult extends IrrSolveResult {
  spanDays: number;
}

export function calculateXirr(entries: DatedCashFlow[]): XirrSolveResult {
  const empty: XirrSolveResult = {
    ok: false,
    errorCode: "insufficient",
    periodIrrPercent: 0,
    annualIrrPercent: 0,
    totalInflow: 0,
    totalOutflow: 0,
    netProfit: 0,
    roiPercent: null,
    signChanges: 0,
    spanDays: 0,
  };

  const parsed = entries
    .map((e) => ({
      time: Date.parse(e.date + "T00:00:00Z"),
      amount: e.amount,
    }))
    .filter((e) => Number.isFinite(e.time) && Number.isFinite(e.amount))
    .sort((a, b) => a.time - b.time);

  if (parsed.length < 2) return empty;

  const t0 = parsed[0].time;
  const msPerDay = 86400000;
  const spanDays = Math.round((parsed[parsed.length - 1].time - t0) / msPerDay);
  if (spanDays <= 0) return empty;

  let totalInflow = 0;
  let totalOutflow = 0;
  for (const p of parsed) {
    if (p.amount > 0) totalInflow += p.amount;
    else if (p.amount < 0) totalOutflow += -p.amount;
  }

  const netProfit = totalInflow - totalOutflow;
  const roiPercent = totalOutflow > 0 ? (netProfit / totalOutflow) * 100 : null;
  const signChanges = countSignChanges(parsed.map((p) => p.amount));

  if (totalInflow === 0 || totalOutflow === 0) {
    return {
      ...empty,
      errorCode: "no_sign_change",
      totalInflow,
      totalOutflow,
      netProfit,
      roiPercent,
      signChanges,
      spanDays,
    };
  }

  const yearsArr = parsed.map((p) => (p.time - t0) / (msPerDay * 365));

  const npvFn = (r: number) => {
    let sum = 0;
    for (let i = 0; i < parsed.length; i++) {
      sum += parsed[i].amount / Math.pow(1 + r, yearsArr[i]);
    }
    return sum;
  };

  const derivFn = (r: number) => {
    let sum = 0;
    for (let i = 0; i < parsed.length; i++) {
      const y = yearsArr[i];
      if (y === 0) continue;
      sum += (-y * parsed[i].amount) / Math.pow(1 + r, y + 1);
    }
    return sum;
  };

  const root = solveIrrRoot(npvFn, derivFn);
  if (root === null || !Number.isFinite(root)) {
    return {
      ...empty,
      errorCode: "no_convergence",
      totalInflow,
      totalOutflow,
      netProfit,
      roiPercent,
      signChanges,
      spanDays,
    };
  }

  return {
    ok: true,
    periodIrrPercent: root * 100,
    annualIrrPercent: root * 100,
    totalInflow,
    totalOutflow,
    netProfit,
    roiPercent,
    signChanges,
    spanDays,
  };
}

// ============================================================================
// Nominal Rate -> Actual Effective Compound Annual Yield (CAGR / IRR)
// ============================================================================

export type NominalProductType =
  | "simple-maturity" // e.g., 5-year treasury bond @ 3% simple interest, principal+interest at maturity
  | "nominal-compound" // Nominal APR compounded m times/year -> EAR
  | "installment-fee" // Flat-rate installment (e.g. 0.5%/month fee) -> real annual IRR & APR
  | "zero-coupon"; // Buy at P0, receive FV after T years -> CAGR

export interface NominalYieldInput {
  type: NominalProductType;
  principal: number;
  nominalRatePercent: number; // Annual rate % (for simple-maturity, nominal-compound) or monthly fee % (for installment-fee)
  years: number; // Term in years (simple-maturity, zero-coupon)
  compounding: CompoundingFreq; // For nominal-compound
  installmentMonths: number; // For installment-fee
  installmentFeeUnit: "monthly" | "annual"; // Whether fee rate input is monthly or annual nominal
  maturityValue: number; // For zero-coupon
}

export interface NominalYieldResult {
  effectiveAnnualPercent: number; // True compound annual yield / IRR
  nominalAnnualPercent: number; // Stated nominal annual rate
  nominalAprPercent?: number; // For installment: 12 * monthly IRR (nominal APR)
  rateDiffPercent: number; // effectiveAnnual - nominalAnnual
  finalAmount: number;
  totalInterestOrFee: number;
  totalReturnPercent: number;
  monthlyPayment?: number;
}

export function calculateNominalYield(input: NominalYieldInput): NominalYieldResult | null {
  const {
    type,
    principal,
    nominalRatePercent,
    years,
    compounding,
    installmentMonths,
    installmentFeeUnit,
    maturityValue,
  } = input;

  if (!Number.isFinite(principal) || principal <= 0) return null;

  if (type === "simple-maturity") {
    if (!Number.isFinite(nominalRatePercent) || !Number.isFinite(years) || years <= 0) return null;
    const r = nominalRatePercent / 100;
    const totalMultiplier = 1 + r * years;
    if (totalMultiplier <= 0) return null;
    const cagr = Math.pow(totalMultiplier, 1 / years) - 1;
    const finalAmount = principal * totalMultiplier;
    const totalInterestOrFee = finalAmount - principal;
    return {
      effectiveAnnualPercent: cagr * 100,
      nominalAnnualPercent: nominalRatePercent,
      rateDiffPercent: cagr * 100 - nominalRatePercent,
      finalAmount,
      totalInterestOrFee,
      totalReturnPercent: (totalMultiplier - 1) * 100,
    };
  }

  if (type === "nominal-compound") {
    if (!Number.isFinite(nominalRatePercent) || !Number.isFinite(years) || years <= 0) return null;
    const r = nominalRatePercent / 100;
    const ear = effectiveAnnualRate(r, compounding);
    const finalAmount = principal * Math.pow(1 + ear, years);
    const totalInterestOrFee = finalAmount - principal;
    return {
      effectiveAnnualPercent: ear * 100,
      nominalAnnualPercent: nominalRatePercent,
      rateDiffPercent: ear * 100 - nominalRatePercent,
      finalAmount,
      totalInterestOrFee,
      totalReturnPercent: ((finalAmount - principal) / principal) * 100,
    };
  }

  if (type === "installment-fee") {
    const n = Math.round(installmentMonths);
    if (!Number.isFinite(nominalRatePercent) || nominalRatePercent < 0 || !Number.isFinite(n) || n < 2 || n > 360) {
      return null;
    }
    const monthlyFeeRate =
      installmentFeeUnit === "monthly" ? nominalRatePercent / 100 : nominalRatePercent / 100 / 12;
    const statedAnnualRate = monthlyFeeRate * 12 * 100;
    const monthlyPayment = principal / n + principal * monthlyFeeRate;
    const totalRepayment = monthlyPayment * n;
    const totalFee = totalRepayment - principal;

    if (monthlyFeeRate === 0) {
      return {
        effectiveAnnualPercent: 0,
        nominalAnnualPercent: 0,
        nominalAprPercent: 0,
        rateDiffPercent: 0,
        finalAmount: totalRepayment,
        totalInterestOrFee: 0,
        totalReturnPercent: 0,
        monthlyPayment,
      };
    }

    const cashFlows: number[] = [principal];
    for (let i = 0; i < n; i++) cashFlows.push(-monthlyPayment);
    const irr = calculatePeriodicIrr(cashFlows, 12);
    if (!irr.ok) return null;

    return {
      effectiveAnnualPercent: irr.annualIrrPercent,
      nominalAnnualPercent: statedAnnualRate,
      nominalAprPercent: irr.periodIrrPercent * 12,
      rateDiffPercent: irr.annualIrrPercent - statedAnnualRate,
      finalAmount: totalRepayment,
      totalInterestOrFee: totalFee,
      totalReturnPercent: (totalFee / principal) * 100,
      monthlyPayment,
    };
  }

  // zero-coupon
  if (!Number.isFinite(maturityValue) || maturityValue <= 0 || !Number.isFinite(years) || years <= 0) return null;
  const ratio = maturityValue / principal;
  const cagr = Math.pow(ratio, 1 / years) - 1;
  const simpleAnnual = ((ratio - 1) / years) * 100;
  return {
    effectiveAnnualPercent: cagr * 100,
    nominalAnnualPercent: simpleAnnual,
    rateDiffPercent: cagr * 100 - simpleAnnual,
    finalAmount: maturityValue,
    totalInterestOrFee: maturityValue - principal,
    totalReturnPercent: (ratio - 1) * 100,
  };
}

// ============================================================================
// Compound Interest & SIP / DCA Calculator
// ============================================================================

export interface CompoundInput {
  initialPrincipal: number;
  monthlyContribution: number;
  annualRatePercent: number;
  years: number;
  compounding: CompoundingFreq;
  contributeAtBeginning: boolean;
  inflationRatePercent: number;
}

export interface CompoundYearlyRow {
  year: number;
  contributed: number;
  interestEarned: number;
  endingBalance: number;
  realBalance: number;
}

export interface CompoundResult {
  finalBalance: number;
  realFinalBalance: number;
  totalContributed: number;
  totalInterest: number;
  roiPercent: number;
  effectiveAnnualRatePercent: number;
  doublingYears: number | null;
  yearlyRows: CompoundYearlyRow[];
}

export function calculateCompound(input: CompoundInput): CompoundResult | null {
  const {
    initialPrincipal,
    monthlyContribution,
    annualRatePercent,
    years,
    compounding,
    contributeAtBeginning,
    inflationRatePercent,
  } = input;

  if (
    !Number.isFinite(initialPrincipal) ||
    initialPrincipal < 0 ||
    !Number.isFinite(monthlyContribution) ||
    monthlyContribution < 0 ||
    !Number.isFinite(annualRatePercent) ||
    annualRatePercent <= -100 ||
    !Number.isFinite(years) ||
    years < 1 ||
    years > 100 ||
    !Number.isFinite(inflationRatePercent) ||
    inflationRatePercent <= -100
  ) {
    return null;
  }

  const wholeYears = Math.round(years);
  const r = annualRatePercent / 100;
  const ear = effectiveAnnualRate(r, compounding);
  // Equivalent monthly compounding rate matching EAR
  const monthlyRate = Math.pow(1 + ear, 1 / 12) - 1;
  const inf = inflationRatePercent / 100;

  let balance = initialPrincipal;
  let totalContributed = initialPrincipal;
  const yearlyRows: CompoundYearlyRow[] = [];

  for (let y = 1; y <= wholeYears; y++) {
    for (let m = 0; m < 12; m++) {
      if (contributeAtBeginning) {
        balance += monthlyContribution;
        totalContributed += monthlyContribution;
      }
      balance *= 1 + monthlyRate;
      if (!contributeAtBeginning) {
        balance += monthlyContribution;
        totalContributed += monthlyContribution;
      }
    }
    const realBalance = balance / Math.pow(1 + inf, y);
    yearlyRows.push({
      year: y,
      contributed: totalContributed,
      interestEarned: balance - totalContributed,
      endingBalance: balance,
      realBalance,
    });
  }

  const totalInterest = balance - totalContributed;
  const roiPercent = totalContributed > 0 ? (totalInterest / totalContributed) * 100 : 0;
  const realFinalBalance = balance / Math.pow(1 + inf, wholeYears);
  const doublingYears = ear > 0 ? Math.log(2) / Math.log(1 + ear) : null;

  return {
    finalBalance: balance,
    realFinalBalance,
    totalContributed,
    totalInterest,
    roiPercent,
    effectiveAnnualRatePercent: ear * 100,
    doublingYears,
    yearlyRows,
  };
}

// ============================================================================
// Formatting Helpers
// ============================================================================

export function formatCurrency(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPercent(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(decimals)}%`;
}

export function parseCashFlowText(text: string): number[] {
  return text
    .split(/[\s,;，；\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => Number(s.replaceAll("_", "")))
    .filter((n) => Number.isFinite(n));
}
