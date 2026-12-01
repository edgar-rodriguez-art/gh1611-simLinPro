// @ts-check
// Banco ficticio: custodia los depósitos electrónicos (simulados) de las ventas de cada jugador.
// El jugador pide depositar sus ventas pendientes; el banco (humano o BOT) acepta o rechaza.
// Al aceptar cobra una comisión; cada día paga intereses por los saldos e ingresa el rendimiento de invertirlos.
import { ALL_SLOTS, BANK_SLOT, BANK_INVEST_RATE, BANK_BOT_DELAY_H, round2 } from '../../config.js';

export function createBank(params, cash) {
  return {
    params,
    cash,
    pending: /** @type {{id:number, slot:string, amount:number, t:number}[]} */ ([]),
    seq: 0,
    acc: newBankAcc(),
    negDays: 0,
    bankrupt: false,
  };
}

export function newBankAcc() {
  return {
    requested: 0,
    accepted: 0,
    rejected: 0,
    amount: 0,
    commissions: 0,
    interestPaid: 0,
    investIncome: 0,
    waitSum: 0,
    revenue: 0,
    costs: 0,
  };
}

/** Suma ventas cobradas pendientes de depositar. */
export function addSales(ent, amount) {
  ent.undeposited = (ent.undeposited || 0) + amount;
}

/**
 * Solicitud de depósito del total de ventas pendientes (limitado a la caja disponible).
 * @returns {null | {id:number, slot:string, amount:number, t:number}}
 */
export function requestDeposit(engine, slot, origin = 'jugador') {
  const st = engine.state;
  const bank = st.bank;
  const ent = engine.entityOf(slot);
  if (!ent || slot === BANK_SLOT) return null;
  if (bank.pending.some((p) => p.slot === slot)) return null;
  const amount = round2(Math.min(ent.undeposited || 0, ent.cash));
  if (!(amount >= 1)) return null;
  ent.cash -= amount;
  ent.undeposited = Math.max(0, ent.undeposited - amount);
  ent.inTransit = (ent.inTransit || 0) + amount;
  const dep = { id: ++bank.seq, slot, amount, t: st.t };
  bank.pending.push(dep);
  bank.acc.requested += 1;
  if (origin !== 'bot') st.bankLog.push({ t: st.t, type: 'request', slot, origin });
  engine.emit('deposit_request', { slot, id: dep.id, amount, origin });
  return dep;
}

/** El banco acepta o rechaza un depósito pendiente. */
export function resolveDeposit(engine, id, accept, origin = 'banco') {
  const st = engine.state;
  const bank = st.bank;
  const i = bank.pending.findIndex((p) => p.id === id);
  if (i < 0) return null;
  const dep = bank.pending[i];
  bank.pending.splice(i, 1);
  const ent = engine.entityOf(dep.slot);
  ent.inTransit -= dep.amount;
  const wait = st.t - dep.t;
  if (accept) {
    const fee = round2((dep.amount * bank.params.commissionPct) / 100);
    ent.bankBalance = (ent.bankBalance || 0) + dep.amount - fee;
    if (ent.acc) ent.acc.costs += fee;
    bank.cash += fee;
    bank.acc.accepted += 1;
    bank.acc.amount += dep.amount;
    bank.acc.commissions += fee;
    bank.acc.revenue += fee;
    bank.acc.waitSum += wait;
    engine.emit('deposit_accepted', { slot: dep.slot, id, amount: dep.amount, fee, wait, origin });
  } else {
    ent.cash += dep.amount;
    ent.undeposited += dep.amount;
    bank.acc.rejected += 1;
    engine.emit('deposit_rejected', { slot: dep.slot, id, amount: dep.amount, origin });
  }
  if (origin !== 'bot') st.bankLog.push({ t: st.t, type: 'resolve', id, accept: !!accept, origin });
  return { ...dep, accepted: !!accept };
}

/** Cada hora: el banco BOT acepta los depósitos que llevan esperando al menos 1 hora. */
export function bankTick(engine) {
  const st = engine.state;
  if (st.slots[BANK_SLOT].controller !== 'bot') return;
  for (const dep of [...st.bank.pending]) {
    if (st.t - dep.t >= BANK_BOT_DELAY_H) resolveDeposit(engine, dep.id, true, 'bot');
  }
}

/** Cierre del día: intereses, rendimiento de la inversión, débito automático y depósitos de los BOT. */
export function bankEndOfDay(engine) {
  const st = engine.state;
  const bank = st.bank;
  let custody = 0;
  for (const slot of ALL_SLOTS) {
    const ent = engine.entityOf(slot);
    // débito automático: si la caja queda negativa, el banco cubre con el saldo del jugador
    if (ent.cash < 0 && ent.bankBalance > 0) {
      const w = Math.min(-ent.cash, ent.bankBalance);
      ent.bankBalance -= w;
      ent.cash += w;
      engine.emit('auto_withdraw', { slot, amount: w });
    }
    const interest = (ent.bankBalance * bank.params.interestPct) / 100 / 365;
    if (interest > 0) {
      ent.bankBalance += interest;
      bank.cash -= interest;
      bank.acc.interestPaid += interest;
      bank.acc.costs += interest;
    }
    custody += ent.bankBalance + ent.inTransit;
  }
  const invest = (custody * BANK_INVEST_RATE) / 100 / 365;
  bank.cash += invest;
  bank.acc.investIncome += invest;
  bank.acc.revenue += invest;
  // Los puestos BOT depositan sus ventas al cerrar el día
  for (const slot of ALL_SLOTS) {
    if (st.slots[slot].controller === 'bot') requestDeposit(engine, slot, 'bot');
  }
  return custody;
}

export function bankKpi(engine) {
  const st = engine.state;
  const bank = st.bank;
  const a = bank.acc;
  let custody = 0;
  for (const slot of ALL_SLOTS) {
    const ent = engine.entityOf(slot);
    custody += ent.bankBalance + ent.inTransit;
  }
  const decided = a.accepted + a.rejected;
  return {
    requested: a.requested,
    accepted: a.accepted,
    rejected: a.rejected,
    acceptRate: decided ? Math.round((a.accepted / decided) * 1000) / 1000 : 1,
    avgWaitH: a.accepted ? Math.round((a.waitSum / a.accepted) * 100) / 100 : 0,
    deposited: round2(a.amount),
    commissions: round2(a.commissions),
    interestPaid: round2(a.interestPaid),
    revenue: round2(a.revenue),
    margin: round2(a.revenue - a.costs),
    custody: round2(custody),
    pending: bank.pending.length,
    cash: round2(bank.cash),
  };
}
