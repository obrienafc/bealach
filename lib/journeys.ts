// Shared between /api/plan and the client.

export type Journey = {
  /** Irish Rail train code, e.g. "E932". */
  code: string;
  dart: boolean;
  origin: string;
  destination: string;
  /** Expected departure from your station, "HH:MM". */
  depart: string;
  /** Scheduled departure, "HH:MM", when it differs from expected. */
  scheduled?: string;
  /** Minutes until it leaves your station. */
  departIn: number;
  /** Expected arrival at your destination, "HH:MM". */
  arrive: string;
  /** Minutes until it reaches your destination. */
  arriveIn: number;
  /** Minutes from your station to your destination. */
  duration: number;
  /** Stations it stops at in between. */
  stopsBetween: number;
  /** Minutes late; negative is early. Missing for timetable-only rows. */
  late?: number;
  /** Not yet left its origin, or Irish Rail has no live data for it. */
  notStarted?: boolean;
  lastLocation?: string;
  /** "live": from the train's live movements; "estimate": timetable plus its current delay; "timetable": no live data yet. */
  source: 'live' | 'estimate' | 'timetable';
  /** For timetable rows beyond the live window: "today" or "tomorrow". */
  day?: 'today' | 'tomorrow';
};

export type Plan = {
  from: string;
  to: string;
  /** When Irish Rail produced the departure board (ISO, Irish time). */
  updated: string;
  journeys: Journey[];
  /** Next trains from the timetable when none are due in the live window. */
  later: Journey[];
};

/** Irish Rail code, name, lat, lon, other names. Built by scripts/update-rail.mjs. */
export type Station = [code: string, name: string, lat: number, lon: number, aliases: string[]];
