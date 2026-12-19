'use client';

import { useId, useMemo, useRef, useState } from 'react';
import type { Station } from '@/lib/journeys';

const MAX_OPTIONS = 7;
const RECENT_KEY = 'bealach:recent-stations';
const MAX_RECENT = 4;
/** Busiest stations, offered before you type, after your recent ones. */
const POPULAR = ['CNLLY', 'TARA', 'PERSE', 'HSTON', 'DGHDA', 'MYNTH', 'CORK', 'GALWY'];

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function remember(code: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([code, ...readRecent().filter((c) => c !== code)].slice(0, MAX_RECENT)));
  } catch {}
}

/** Before you type: stations you picked lately, then popular ones. */
function suggestions(stations: Station[], exclude: string | undefined) {
  const byCode = new Map(stations.map((s) => [s[0], s]));
  const recent = readRecent().filter((c) => byCode.has(c) && c !== exclude);
  const popular = POPULAR.filter((c) => byCode.has(c) && c !== exclude && !recent.includes(c));
  return [
    ...recent.map((c) => ({ station: byCode.get(c)!, tag: 'Recent' })),
    ...popular.map((c) => ({ station: byCode.get(c)!, tag: 'Popular' })),
  ].slice(0, MAX_OPTIONS);
}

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
  /** Focused with nothing typed yet: offer recent and popular stations. */
  const [browsing, setBrowsing] = useState(false);
  const [active, setActive] = useState(0);
  const options = useMemo(
    () =>
      typing?.trim()
        ? search(stations, typing).map((station) => ({ station, tag: null as string | null }))
        : browsing
          ? suggestions(stations, value?.[0])
          : [],
    [stations, typing, browsing, value],
  );
  const open = options.length > 0;

  const choose = (s: Station) => {
    remember(s[0]);
    onChange(s[0]);
    setTyping(null);
    setBrowsing(false);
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
        onFocus={(e) => {
          e.target.select();
          // Show recent and popular stations straight away.
          setBrowsing(true);
          setActive(0);
        }}
        onChange={(e) => {
          setTyping(e.target.value);
          setActive(0);
        }}
        onBlur={() =>
          setTimeout(() => {
            setTyping(null);
            setBrowsing(false);
          }, 150)
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && open) {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === 'ArrowUp' && open) {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === 'Enter' && open) {
            e.preventDefault();
            choose(options[active].station);
          } else if (e.key === 'Escape') {
            setTyping(null);
            setBrowsing(false);
          }
        }}
      />
      {action}
      {open && (
        <ul className="picker-list" id={`${id}-list`} role="listbox" aria-label={`${label} stations`}>
          {options.map(({ station: s, tag }, i) => {
            const alias =
              typing?.trim() &&
              s[4].find((a) => fold(a).includes(fold(typing)) && !fold(s[1]).includes(fold(typing)));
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
                {tag && <span className="picker-tag">{tag}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
