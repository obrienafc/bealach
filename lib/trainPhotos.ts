import type { Vehicle } from './vehicles';

// A photo of the usual type of train, tram or bus for each service, shown on
// the vehicle card. All from Wikimedia Commons under free licences, resized to 960px and
// saved as WebP in public/trains/; credited on the card as the licences ask.
// Operators don't publish which vehicle runs which service in a usable way,
// so this is the usual type, not the exact one.

export type TrainPhoto = {
  /** "train", "tram" or "bus", for the caption. */
  kind: 'train' | 'tram' | 'bus';
  src: string;
  /** CSS object-position for the card's wide crop, when the middle isn't best. */
  position?: string;
  /** What the photo shows, for alt text and the caption. */
  type: string;
  credit: string;
  license: string;
  licenseUrl: string;
  source: string;
};

export const TRAIN_PHOTOS: Record<
  'dart' | 'commuter' | 'intercity' | 'enterprise' | 'luasRed' | 'luasGreen' | 'dublinBus' | 'goAhead' | 'busEireann',
  TrainPhoto
> = {
  dart: {
    kind: 'train',
    src: '/trains/dart.webp',
    type: 'DART electric train (8500 class family), at Dublin Connolly',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:8622_Dublin_Connolly.jpg',
  },
  commuter: {
    kind: 'train',
    src: '/trains/commuter.webp',
    type: '29000 class commuter railcar, at Tara Street',
    credit: 'Der Nebenbahnretter',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Irish_Rail_Commuter_calling_at_Dublin_Tara_Street.jpg',
  },
  intercity: {
    kind: 'train',
    src: '/trains/intercity.webp',
    type: '22000 class InterCity Railcar, at Limerick Junction',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:2137_Limerick_Junction.jpg',
  },
  enterprise: {
    kind: 'train',
    src: '/trains/enterprise.webp',
    type: 'Enterprise, a 201 class locomotive and De Dietrich carriages, at Dublin Connolly',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:207_on_1320_Dublin_Connolly_Belfast_Lanyon_Place_Enterprise.jpg',
  },
  luasRed: {
    kind: 'tram',
    src: '/trains/luas-red.webp',
    type: 'Luas Citadis tram, in the Docklands',
    credit: 'MOs810',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:2023_tram_in_Dublin_(1).jpg',
  },
  luasGreen: {
    kind: 'tram',
    src: '/trains/luas-green.webp',
    type: 'Luas Citadis 402 tram, at Ranelagh',
    credit: 'William Murphy',
    license: 'CC BY-SA 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Tram_at_Ranelagh.jpg',
  },
  dublinBus: {
    kind: 'bus',
    src: '/trains/dublin-bus.webp',
    type: 'Dublin Bus double-decker, on route 15',
    credit: '4300streetcar',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Dublin_Bus_route_15_bus_May_2025_2.jpg',
  },
  goAhead: {
    kind: 'bus',
    src: '/trains/go-ahead.webp',
    type: 'Go-Ahead Ireland double-decker',
    credit: 'Alex Noble',
    license: 'CC0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    source: 'https://commons.wikimedia.org/wiki/File:20190523-GO-AHEAD-IRELAND-11525_(cropped).jpg',
  },
  busEireann: {
    kind: 'bus',
    src: '/trains/bus-eireann.webp',
    position: 'center 80%',
    type: 'Bus Éireann double-decker',
    credit: 'Cutlass',
    license: 'CC0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    source:
      'https://commons.wikimedia.org/wiki/File:Bus_%C3%89ireann_Alexander_Dennis_Enviro400_PAD88,_06-05-2025.jpg',
  },
};

/** The usual vehicle: the Enterprise for Dublin–Belfast, Luas by line, buses by operator, else by mode. */
export function trainPhoto(v: Pick<Vehicle, 'mode' | 'title' | 'label' | 'operator'>): TrainPhoto | null {
  if (v.mode === 'luas') return v.label === 'Red' ? TRAIN_PHOTOS.luasRed : TRAIN_PHOTOS.luasGreen;
  if (v.mode === 'bus') {
    const op = (v.operator ?? '').toLowerCase();
    if (op.includes('dublin bus')) return TRAIN_PHOTOS.dublinBus;
    if (op.includes('go-ahead')) return TRAIN_PHOTOS.goAhead;
    if (op.includes('éireann') || op.includes('eireann')) return TRAIN_PHOTOS.busEireann;
    return null;
  }
  if (v.mode === 'dart') return TRAIN_PHOTOS.dart;
  if (v.mode === 'commuter') return TRAIN_PHOTOS.commuter;
  if (v.mode === 'intercity') return /belfast/i.test(v.title) ? TRAIN_PHOTOS.enterprise : TRAIN_PHOTOS.intercity;
  return null;
}
