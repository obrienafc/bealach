import { Check, Minus, X } from 'lucide-react';
import type { Facility } from '@/lib/facilities';
import { STROKE } from './icons';

/** A short checklist of what's on board: toilet, Wi-Fi, sockets, food, bikes. */
export function OnBoard({ list, label = 'On board' }: { list: Facility[] | null; label?: string }) {
  if (!list) return null;
  return (
    <section aria-label={label}>
      <ul className="onboard">
        {list.map((f) => {
          const Icon = f.has === true ? Check : f.has === false ? X : Minus;
          const state = f.has === true ? 'yes' : f.has === false ? 'no' : 'some';
          return (
            <li key={f.label} data-has={state} title={f.note}>
              <Icon size={14} strokeWidth={STROKE} aria-hidden />
              <span>
                <span className="visually-hidden">{state === 'yes' ? 'Yes: ' : state === 'no' ? 'No: ' : 'Some: '}</span>
                {f.label}
                {f.note && f.label === 'Bikes' && <span className="onboard-note"> · {f.note}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
