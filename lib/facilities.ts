import type { BusDetail, StationFacts } from './journeys';
import type { Vehicle } from './vehicles';

// What's on board, by type of service, for the train and tram cards. From
// Irish Rail's own pages (Dec 2026): Wi-Fi "available on all of our fleet",
// 220V sockets at every seat on 22000 class (ICR) and Mark 4 trains, the
// catering timetable, and the bicycle rules. DART and Luas have no toilets;
// Luas has no Wi-Fi and takes folding bikes only.
// https://www.irishrail.ie/en-ie/travel-information/wifi-and-power
// https://www.irishrail.ie/en-ie/travel-information/rail-onboard-catering
// https://www.irishrail.ie/en-ie/travel-information/bicycle-information-for-rail-travel

export type Facility = {
  label: string;
  /** true: yes; false: no; 'some': on some trains or at some times. */
  has: true | false | 'some';
  note?: string;
};

/** DART and Commuter: full-size bikes not on weekdays 07:00–10:00 and 16:00–19:00. */
function bikePeak(at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', weekday: 'short', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const weekend = parts.weekday === 'Sat' || parts.weekday === 'Sun';
  const h = Number(parts.hour);
  return !weekend && ((h >= 7 && h < 10) || (h >= 16 && h < 19));
}

const commuterBikes = (): Facility =>
  bikePeak()
    ? { label: 'Bikes', has: false, note: 'Folding only until the peak ends (07–10, 16–19 weekdays)' }
    : { label: 'Bikes', has: true, note: 'Off-peak now; folding bikes any time' };

export function facilities(v: Pick<Vehicle, 'mode' | 'title'>): Facility[] | null {
  const route = v.title.toLowerCase();
  switch (v.mode) {
    case 'dart':
      return [
        { label: 'Toilet', has: false },
        { label: 'Wi-Fi', has: true },
        { label: 'Power sockets', has: false },
        { label: 'Food and drink served', has: false },
        commuterBikes(),
      ];
    case 'commuter':
      return [
        { label: 'Toilet', has: true },
        { label: 'Wi-Fi', has: true },
        { label: 'Power sockets', has: false },
        { label: 'Food and drink served', has: false },
        commuterBikes(),
      ];
    case 'intercity': {
      if (route.includes('belfast')) {
        return [
          { label: 'Toilet', has: true },
          { label: 'Wi-Fi', has: true, note: 'NI Railways WIFI' },
          { label: 'Power sockets', has: true },
          { label: 'Food and drink served', has: true, note: 'Café or trolley, varies by train' },
          { label: 'Bikes', has: 'some', note: 'Book a space before you travel' },
        ];
      }
      const food: Facility = route.includes('cork')
        ? { label: 'Food and drink served', has: true, note: 'Trolley on every Dublin–Cork train' }
        : route.includes('tralee') || route.includes('galway')
          ? { label: 'Food and drink served', has: 'some', note: 'Trolley on some trains' }
          : { label: 'Food and drink served', has: false };
      return [
        { label: 'Toilet', has: true },
        { label: 'Wi-Fi', has: true, note: 'Irish Rail - WiFi' },
        { label: 'Power sockets', has: true, note: 'At every seat' },
        food,
        { label: 'Bikes', has: 'some', note: 'Book a space before you travel' },
      ];
    }
    case 'luas':
      return [
        { label: 'Toilet', has: false },
        { label: 'Wi-Fi', has: false },
        { label: 'Step-free boarding', has: true },
        { label: 'Bikes', has: 'some', note: 'Folding bikes only' },
      ];
    default:
      return null;
  }
}

/**
 * What's on one bus, from its fleet record. Only what the record supports:
 * a feature bustimes.org doesn't list may still be there, so USB and sockets
 * are shown when listed and left out otherwise. Town and city buses have no
 * toilet and are low-floor with a wheelchair space; coaches vary, so those
 * two are left out for coaches.
 */
export function busFacilities(bus: BusDetail): Facility[] {
  const list: Facility[] = [];
  const features = bus.features ?? [];
  const usb = features.filter((f) => /^USB/i.test(f));
  if (!bus.coach) list.push({ label: 'Toilet', has: false });
  if (bus.deck) list.push({ label: 'Upper deck', has: bus.deck === 2 });
  if (usb.length) list.push({ label: 'USB charging', has: true, note: usb.join(', ') });
  if (features.some((f) => /power socket/i.test(f))) list.push({ label: 'Power sockets', has: true });
  if (!bus.coach) list.push({ label: 'Wheelchair space', has: true });
  return list;
}

const STATION_LABELS: [keyof StationFacts, string, string?][] = [
  ['toilet', 'Toilets'],
  ['accessibleToilet', 'Accessible toilet'],
  ['waitingRoom', 'Waiting room'],
  ['stepFree', 'Step-free access', 'From some entrances or to some platforms'],
  ['ticketMachine', 'Ticket machine'],
  ['food', 'Food and drink', 'Vending machines only'],
  ['wifi', 'Wi-Fi'],
  ['charging', 'Phone charging'],
  ['atm', 'ATM'],
  ['carPark', 'Car park'],
  ['bikeParking', 'Bike parking'],
];

/** A station's facilities as a checklist, leaving out what its page doesn't say. */
export function stationFacilities(facts: StationFacts | undefined): Facility[] | null {
  if (!facts) return null;
  const list = STATION_LABELS.flatMap(([key, label, some]) => {
    const has = facts[key];
    return has === null || has === undefined ? [] : [{ label, has, note: has === 'some' ? some : undefined }];
  });
  return list.length ? list : null;
}
