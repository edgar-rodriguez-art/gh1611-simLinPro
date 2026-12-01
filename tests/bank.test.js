import { describe, it, expect } from 'vitest';
import { Engine, replay } from '../src/sim/engine.js';
import { BANK_SLOT, clampParams, defaultParams } from '../src/config.js';

const SLOT = 'buyer-textile';

function withSales(controllers = {}) {
  const e = Engine.create({ seed: 31, days: 20, controllers: { [SLOT]: 'human', ...controllers } });
  e.runHours(20); // la tienda ya vendió entre las 8 y las 20 h
  return e;
}

describe('banco ficticio y depósitos electrónicos', () => {
  it('el jugador deposita el total de ventas y el banco BOT lo acepta tras 1 h', () => {
    const e = withSales();
    const b = e.state.buyers.textile;
    const sales = b.undeposited;
    expect(sales).toBeGreaterThan(0);
    const cash0 = b.cash;
    const funds0 = e.cashOf(SLOT);
    const dep = e.requestDeposit(SLOT);
    expect(dep.amount).toBeCloseTo(sales, 2);
    expect(b.cash).toBeCloseTo(cash0 - sales, 2);
    expect(b.inTransit).toBeCloseTo(sales, 2);
    expect(e.cashOf(SLOT)).toBeCloseTo(funds0, 6); // los fondos no cambian al pedir
    // no puede haber dos depósitos pendientes del mismo puesto
    expect(e.requestDeposit(SLOT)).toBeNull();
    e.step();
    e.step();
    expect(e.state.bank.pending).toHaveLength(0);
    const fee = (sales * 0.1) / 100;
    expect(b.bankBalance).toBeCloseTo(sales - fee, 2);
    expect(e.state.bank.cash).toBeGreaterThan(20000);
  });

  it('un banco humano debe decidir; al rechazar se devuelve el dinero a la caja', () => {
    const e = withSales({ [BANK_SLOT]: 'human' });
    const b = e.state.buyers.textile;
    const cash0 = b.cash;
    const sales = b.undeposited;
    const dep = e.requestDeposit(SLOT);
    e.runHours(5);
    expect(e.state.bank.pending.filter((p) => p.slot === SLOT)).toHaveLength(1); // nadie lo acepta solo
    const cashBefore = b.cash;
    e.resolveDeposit(dep.id, false, 'banco');
    expect(b.cash).toBeCloseTo(cashBefore + dep.amount, 2);
    expect(b.undeposited).toBeGreaterThanOrEqual(sales - 0.01);
    expect(b.bankBalance).toBe(0);
    expect(cash0).toBeGreaterThan(0);
  });

  it('los BOT depositan al cerrar el día, cobran intereses y nadie quiebra', () => {
    for (const seed of [1, 2, 3]) {
      const e = Engine.create({ seed, days: 40 });
      e.runDays(40);
      expect(e.state.bankruptcies || []).toEqual([]);
      const k = e.state.kpiDaily.at(-1).slots;
      expect(k[BANK_SLOT].custody).toBeGreaterThan(0);
      expect(k['producer-textile'].bank).toBeGreaterThan(0);
    }
  });

  it('débito automático: si la caja queda negativa el banco cubre con el saldo', () => {
    const e = withSales();
    e.requestDeposit(SLOT);
    e.step();
    e.step();
    const b = e.state.buyers.textile;
    b.cash = -100;
    const bal = b.bankBalance;
    while (e.state.t % 24 !== 0) e.step();
    expect(b.cash).toBeGreaterThanOrEqual(-0.01);
    expect(b.bankBalance).toBeLessThan(bal);
  });

  it('parámetros del banco con clamp', () => {
    const out = clampParams('bank', 'central', defaultParams('bank', 'central'), {
      interestPct: 9,
      commissionPct: -1,
    });
    expect(out).toEqual({ interestPct: 4, commissionPct: 0 });
    const e = Engine.create({ seed: 1 });
    expect(e.setParams(BANK_SLOT, { interestPct: 3.5 })).toEqual({ interestPct: 3.5 });
  });

  it('el replay reproduce una partida con depósitos humanos y decisiones del banco', () => {
    const ctl = { [SLOT]: 'human', [BANK_SLOT]: 'human' };
    const e = Engine.create({ seed: 77, days: 6, controllers: ctl });
    e.runHours(30);
    const d1 = e.requestDeposit(SLOT);
    e.runHours(3);
    e.resolveDeposit(d1.id, true, 'banco');
    e.runHours(40);
    const d2 = e.requestDeposit(SLOT);
    e.runHours(2);
    e.resolveDeposit(d2.id, false, 'banco');
    e.setParams(BANK_SLOT, { commissionPct: 0.5 }, 'jugador');
    while (!e.state.over) e.step();
    const r = replay({
      seed: 77,
      days: 6,
      paramLog: e.state.paramLog,
      controlLog: e.state.controlLog,
      bankLog: e.state.bankLog,
      initialControllers: ctl,
    });
    expect(JSON.stringify(r.state.kpiDaily)).toBe(JSON.stringify(e.state.kpiDaily));
  });

  it('reanuda estados guardados antes del banco', () => {
    const e = Engine.create({ seed: 5, days: 5 });
    const st = JSON.parse(JSON.stringify(e.state));
    delete st.bank;
    delete st.bankLog;
    delete st.slots[BANK_SLOT];
    for (const b of Object.values(st.buyers)) delete b.undeposited;
    const r = Engine.fromState(st);
    r.runDays(5);
    expect(r.state.over).toBe(true);
  });
});
