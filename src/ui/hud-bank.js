// @ts-check
// HUD del banco ficticio: acepta o rechaza los depósitos electrónicos (simulados) de las ventas.
import { buildRoleHud, KPI_FMT as F } from './hud-common.js';
import { h, fmt } from './dom.js';
import { slotTitle, DEPOSIT_TTL_MS } from '../config.js';

/**
 * @param {string} slot
 * @param {(changes:Record<string,any>)=>void} onChange
 * @param {(id:number, accept:boolean)=>void} onAnswer
 */
export function bankHud(slot, onChange, onAnswer) {
  const list = h('div', { class: 'stack' });
  const answered = new Set();
  let lastKey = '';
  const section = h('section', { class: 'section' }, [
    h('header', {}, [h('h3', { text: 'Depósitos por revisar' })]),
    list,
    h('div', {
      class: 'tiny muted',
      text: `Si no respondes en ${DEPOSIT_TTL_MS / 1000} s, el depósito se acepta automáticamente.`,
    }),
  ]);
  const render = (data) => {
    const pending = (data.K?.pending || []).filter((p) => !answered.has(p.id));
    const key = pending.map((p) => p.id).join(',');
    if (key === lastKey) return;
    lastKey = key;
    list.innerHTML = '';
    if (!pending.length) {
      list.append(h('span', { class: 'muted tiny', text: 'No hay depósitos pendientes.' }));
      return;
    }
    for (const p of pending) {
      const act = (accept) => {
        answered.add(p.id);
        onAnswer(p.id, accept);
        lastKey = '';
        render(data);
      };
      list.append(
        h('div', { class: 'change' }, [
          h('span', { class: 'grow', text: slotTitle(p.slot) }),
          h('b', { text: fmt.eur2(p.amount) }),
          h('button', { class: 'small ok', text: 'Aceptar', onclick: () => act(true) }),
          h('button', { class: 'small bad', text: 'Rechazar', onclick: () => act(false) }),
        ]),
      );
    }
  };
  return buildRoleHud({
    slot,
    entityKey: 'K',
    onChange,
    extra: [section],
    onUpdate: render,
    kpis: [
      { key: 'accepted', label: 'Depósitos aceptados (día)', f: F.int },
      { key: 'rejected', label: 'Rechazados (día)', f: F.int },
      { key: 'acceptRate', label: 'Tasa de aceptación', f: F.pct },
      { key: 'avgWaitH', label: 'Espera media', f: F.hours },
      { key: 'deposited', label: 'Importe depositado (día)', f: F.eur },
      { key: 'custody', label: 'Saldo custodiado', f: F.eur },
      { key: 'commissions', label: 'Comisiones (día)', f: F.eur },
      { key: 'margin', label: 'Margen del día', f: F.eur },
    ],
    status: (d) => {
      const n = d.K?.pending?.length || 0;
      return `${n} depósito${n === 1 ? '' : 's'} pendiente${n === 1 ? '' : 's'} · invierte lo custodiado al 4 % anual y paga ${fmt.num(d.K?.params?.interestPct)} % a los depositantes`;
    },
  });
}
