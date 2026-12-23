// Shapes shared by the league table, refund helper and commute report and
// their API routes.

export type BusRank = {
  route: string;
  /** "Dublin City Centre - Howth" */
  name: string;
  operator: string;
  expected: number;
  tracked: number;
};
export type TrainRank = {
  /** Missing for a whole route. */
  code?: string;
  origin: string;
  destination: string;
  /** Scheduled departure, "HH:MM"; missing for a whole route. */
  depart?: string;
  runs: number;
  onTime: number;
  /** Minutes. */
  average: number;
  worst: number;
};
export type League = {
  buses: { from: string; to: string; expected: number; tracked: number; routes: BusRank[] } | null;
  trains: { since: string; runs: number; onTime: number; routes: TrainRank[]; services: TrainRank[] } | null;
};

/** One recorded train between two stations. Times are "HH:MM"; late is minutes at the second station. */
export type Run = {
  date: string;
  code: string;
  depart: string;
  left: string | null;
  arrive: string;
  arrived: string | null;
  late: number | null;
};

export type CommuteSummary = {
  from: string;
  to: string;
  /** "06:00–10:00" */
  window: string;
  /** Trains with a recorded arrival at your station, and those without. */
  runs: number;
  missing: number;
  onTime: number;
  /** Median minutes late. */
  usual: number;
  worst: Run | null;
  days: number;
  trains: { depart: string; runs: number; onTime: number; usual: number }[];
};

/** A train counts as on time up to this many minutes late. */
export const ON_TIME = 5;

// Irish Rail Passenger's Charter, "Compensation payments in the event of a
// delay", read 23 Dec 2026. Regulation (EU) 2021/782.
export const CHARTER_URL = 'https://www.irishrail.ie/en-ie/legal/passengers-charter/irish-domestic-rail-travel';
export const CLAIM_URL = 'https://www.transportforireland.ie/support/send-a-message/';
export const REFUND_AFTER = 60;

export function refund(late: number) {
  if (late < REFUND_AFTER) return null;
  return late < 120
    ? { cash: 25, vouchers: 50, season: 25 }
    : { cash: 50, vouchers: 100, season: 50 };
}
