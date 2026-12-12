'use client';

import { useId, useMemo, useRef, useState } from 'react';
import type { Station } from '@/lib/journeys';

const MAX_OPTIONS = 7;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Stations whose name starts with the query first, then any name or alias containing it. */
function search(stations: Station[], query: string) {
  const q = fold(query.trim());
  if (!q) return [];
  const starts: Station[] = [];
  const contains: Station[] = [];
  for (const s of stations) {
    const names = [s[1], ...s[4]].map(fold);
    if (names.some((n) => n.startsWith(q) || n.includes(` ${q}`))) starts.push(s);
    else if (names.some((n) => n.includes(q)) || s[0].toLowerCase() === q) contains.push(s);
  }
  return [...starts, ...contains].slice(0, MAX_OPTIONS);
}

/** A text field that suggests stations as you type (ARIA combobox with a listbox). */
export function StationPicker({
  label,
  stations,
  value,
  onChange,
  placeholder,
  action,
}: {
  label: string;
  stations: Station[];
  value: Station | null;
  onChange: (code: string) => void;
  placeholder: string;
  /** A button shown inside the field, such as "use my location". */
  action?: React.ReactNode;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const options = useMemo(() => (typing === null ? [] : search(stations, typing)), [stations, typing]);
  const open = options.length > 0;

  const choose = (s: Station) => {
    onChange(s[0]);
    setTyping(null);
    input.current?.blur();
  };

  return (
    <div className="picker">
      <label className="picker-label" htmlFor={`${id}-input`}>
        {label}
      </label>
      <input
        ref={input}
        id={`${id}-input`}
        className="picker-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder={placeholder}
        value={typing ?? value?.[1] ?? ''}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setTyping(e.target.value);
          setActive(0);
        }}
        onBlur={() => setTimeout(() => setTyping(null), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && open) {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === 'ArrowUp' && open) {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === 'Enter' && open) {
            e.preventDefault();
            choose(options[active]);
          } else if (e.key === 'Escape') {
            setTyping(null);
          }
        }}
      />
      {action}
      {open && (
        <ul className="picker-list" id={`${id}-list`} role="listbox" aria-label={`${label} stations`}>
          {options.map((s, i) => {
            const alias = s[4].find((a) => fold(a).includes(fold(typing ?? '')) && !fold(s[1]).includes(fold(typing ?? '')));
            return (
              <li
                key={s[0]}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                // mousedown, so the choice lands before the input's blur closes the list.
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
                onMouseEnter={() => setActive(i)}
              >
                {s[1]}
                {alias && <span className="muted"> · {alias}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
