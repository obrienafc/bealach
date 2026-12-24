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
  /** When Irish Rail recorded it leaving your station, though its board still lists it. */
  left?: string;
  /** Set on days it's diverted: what it misses. */
  note?: string;
};

/** A train that normally makes this trip but is diverted today. */
export type MissedTrain = { code: string; depart: string; departIn: number; destination: string; note: string };

export type ItineraryLeg =
  | {
      kind: 'train';
      code: string;
      dart: boolean;
      /** Where the train ends. */
      destination: string;
      from: string;
      to: string;
      depart: string;
      arrive: string;
      /** Minutes from today's midnight; can pass 1440. */
      departMins: number;
      arriveMins: number;
      /** Stops between boarding and getting off. */
      stops: number;
      late?: number;
      /** Times are from the train's live movements, not the timetable. */
      live: boolean;
      /** When Irish Rail recorded it leaving, though it's still listed for later. */
      left?: string;
      /** After a change: on how many recorded days you'd have caught this train. */
      odds?: { made: number; days: number };
    }
  | { kind: 'link'; from: string; to: string; minutes: number; via: string };

/** A journey with at least one change. */
export type Itinerary = {
  depart: string;
  arrive: string;
  departIn: number;
  arriveIn: number;
  duration: number;
  changes: number;
  legs: ItineraryLeg[];
  /** A live delay leaves under two minutes for a change. */
  risk?: boolean;
  day: 'today' | 'tomorrow';
};

export type Plan = {
  from: string;
  to: string;
  /** When Irish Rail produced the departure board (ISO, Irish time). */
  updated: string;
  journeys: Journey[];
  /** Next trains from the timetable when none are due in the live window. */
  later: Journey[];
  /** Diverted today, so not going this way. */
  missed: MissedTrain[];
  /** Journeys with a change, when there's no direct train or a change gets there sooner. */
  connections: Itinerary[];
};

/** A train due by the time you need to be there. */
export type ArriveOption = {
  code: string;
  dart: boolean;
  origin: string;
  destination: string;
  /** Timetabled, "HH:MM". */
  depart: string;
  due: string;
  /** `due` plus `late`. */
  expected: string;
  /** Minutes it's usually late there, or is now if it's running. Null with nothing recorded. */
  late: number | null;
  stopsBetween: number;
  /** Whose record this is: this train's, similar trains', its delay right now, or none. */
  basis: 'train' | 'similar' | 'live' | 'timetable';
  /** When Irish Rail recorded it leaving, though it's still listed. */
  left?: string;
  /** Set on days it's diverted: what it misses. */
  note?: string;
  runs: number;
  /** Of `runs`, how many got there by the time asked for. */
  inTime: number;
  reliable: boolean;
};

export type ArriveBy = {
  from: string;
  to: string;
  /** Whether any direct train runs that day. */
  direct: boolean;
  /** Code of the train to get. */
  best: string | null;
  options: ArriveOption[];
};

/** Irish Rail code, name, lat, lon, other names. Built by scripts/update-rail.mjs. */
export type Station = [code: string, name: string, lat: number, lon: number, aliases: string[]];

/** One stop in a train's calling pattern, for the live map's train card. */
export type TrainStop = {
  code: string;
  name: string;
  /** Scheduled arrival (departure at the origin), "HH:MM". */
  sched: string;
  /** When it actually got there, once it has. */
  actual: string | null;
  /** Minutes late when it got there. */
  late: number | null;
  /** Estimated time for stops still to come. */
  estimate: string | null;
  estimateLate: number | null;
  /** "history": live delay plus how this train usually gains or loses; "live": Irish Rail's own estimate. */
  basis: 'history' | 'live' | null;
  /** Median minutes late here over recent recorded runs. */
  usually: number | null;
  usuallyRuns: number;
  passed: boolean;
  /** Irish Rail says the train is here now. */
  here: boolean;
};

export type TrainDetail = {
  code: string;
  from: string;
  to: string;
  stops: TrainStop[];
  /** Recorded runs of this train code over the last four weeks. */
  history: { runs: number; onTime: number; short: number; since: string | null } | null;
  /** Set when it's diverted today: what it misses. */
  note?: string;
  updated: string;
};

/** A service notice, worked out from the live trains feed (lib/notices.ts). */
export type Notice =
  | {
      kind: 'late';
      code: string;
      mode: import('./vehicles').Mode;
      /** "18:48 Howth → Greystones" */
      title: string;
      late: number;
      /** "Departed Seapoint" */
      at: string | null;
      /** Stations still ahead, with scheduled minutes after midnight. */
      ahead: Record<string, number>;
    }
  | { kind: 'line'; mode: import('./vehicles').Mode; title: string; text: string };

/** One Luas line's part of a notice, for one day. */
export type LuasBrief = {
  title: string;
  intro?: string;
  /** "From Tallaght", "05:30 – 20:00". */
  inbound: [label: string, times: string][];
  outbound: [label: string, times: string][];
  /** The day after, in a line. */
  next?: string;
};

/** A planned change: a diversion, closed stop, temporary timetable or holiday hours. */
export type ServiceAlert = {
  id: string;
  mode: 'rail' | 'luas' | 'bus';
  /** The Luas line it's about, when it's only one. */
  line?: 'Red' | 'Green';
  /** Each Luas line's hours, when the notice could be read. */
  briefs?: Record<'Red' | 'Green', LuasBrief>;
  /** Sets its colour and icon. */
  kind: 'closed' | 'changed' | 'holiday' | 'info';
  title: string;
  /** A short AI summary of a long notice. */
  summary?: string;
  /** One paragraph per line. */
  text: string;
  /** Codes of the stations it names. */
  stations?: string[];
  /** Bus routes it covers, as "operator|route". */
  routes?: string[];
  /** IDs of the bus stops it covers. */
  stops?: string[];
  source?: { label: string; url: string };
};

export type Notices = { notices: Notice[]; running: number; updated: string };

/** One bus, from the fleet snapshot in data/fleet.json (bustimes.org contributors). */
export type BusDetail = {
  fleet?: string;
  reg?: string;
  model?: string;
  fuel?: 'diesel' | 'hybrid' | 'electric' | 'hydrogen' | string;
  /** 1: single deck; 2: double deck. */
  deck?: 1 | 2;
  coach?: boolean;
  /** As bustimes.org lists them: 'USB-A', 'USB-C', 'power sockets'. */
  features?: string[];
  operator?: string;
};

/** A bus stop (GTFS stop ID, the number on its pole, name, position) or a Luas stop ("luas:ABB", its line as the code). */
export type BusStop = {
  id: string;
  code: string;
  name: string;
  lat: number;
  lon: number;
  routes: string[];
  luas?: 'Red' | 'Green';
};

/** One departure from a stop. Times are epoch milliseconds. */
export type StopDeparture = {
  route: string;
  to: string;
  operator?: string;
  scheduled: number;
  /** Scheduled time plus the live delay; missing when there's no live data for this trip. */
  expected?: number;
  cancelled?: boolean;
  /** The bus's ID on the live map ("bus:123"), when it's reporting. */
  vehicle?: string;
  /**
   * 'missing': the trip should have left its first stop by now, but no bus is
   * reporting for it: a likely ghost bus. 'live': a bus is reporting for it.
   * Left out before the trip starts, or when the live feeds are down.
   */
  tracking?: 'live' | 'missing';
  /** A tram: `route` is the line and there's only a forecast, no timetabled time. */
  luas?: boolean;
  /** "Inbound" or "Outbound", for trams. */
  direction?: string;
};

/** How many of a route's timetabled trips at a stop had a bus on live tracking. */
export type RouteReliability = { route: string; expected: number; tracked: number };

export type StopBoard = {
  stop: BusStop;
  departures: StopDeparture[];
  live: boolean;
  updated: string;
  /** Recent days at this stop, worst route first; missing until there's enough history. */
  reliability?: { days: number; since: string; routes: RouteReliability[] };
  /** Luas's service message, when it isn't running normally. */
  message?: string;
};

/** What a station has, from its Irish Rail page. null: the page doesn't say. */
export type StationFacts = Record<
  | 'toilet'
  | 'accessibleToilet'
  | 'waitingRoom'
  | 'wifi'
  | 'charging'
  | 'food'
  | 'atm'
  | 'ticketMachine'
  | 'stepFree'
  | 'carPark'
  | 'bikeParking',
  boolean | 'some' | null
>;

export type StationPhoto = { src: string; credit: string; license: string; licenseUrl: string | null; source: string };

/** One train on a station's live board. Times are "HH:MM" in Dublin. */
export type StationTrain = {
  code: string;
  origin: string;
  destination: string;
  /** Scheduled and expected departure (arrival, for trains that terminate here). */
  scheduled: string;
  expected: string;
  dueIn: number;
  late: number;
  terminates: boolean;
  dart: boolean;
  /** It has already left here, though the board still lists it. */
  gone?: boolean;
  /** Set on days it's diverted: what it misses. */
  note?: string;
  /** "Departed Tara Street", when Irish Rail says where it is. */
  status?: string;
};

export type StationBoard = {
  station: { code: string; name: string };
  /** Irish Rail's page for the station, for the details. */
  page?: string;
  facts?: StationFacts;
  photo?: StationPhoto;
  trains: StationTrain[];
  updated: string;
};
