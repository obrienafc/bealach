import type { Vehicle } from './vehicles';

// A photo of the usual type of train for each service, shown on the train
// card. All from Wikimedia Commons under free licences, resized to 960px and
// saved as WebP in public/trains/; credited on the card as the licences ask.
// Irish Rail doesn't publish which unit runs which service, so this is the
// usual type, not the exact train.

export type TrainPhoto = {
  src: string;
  /** What the photo shows, for alt text and the caption. */
  type: string;
  credit: string;
  license: string;
  licenseUrl: string;
  source: string;
};

export const TRAIN_PHOTOS: Record<'dart' | 'commuter' | 'intercity' | 'enterprise', TrainPhoto> = {
  dart: {
    src: '/trains/dart.webp',
    type: 'DART electric train (8500 class family), at Dublin Connolly',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:8622_Dublin_Connolly.jpg',
  },
  commuter: {
    src: '/trains/commuter.webp',
    type: '29000 class commuter railcar, at Tara Street',
    credit: 'Der Nebenbahnretter',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Irish_Rail_Commuter_calling_at_Dublin_Tara_Street.jpg',
  },
  intercity: {
    src: '/trains/intercity.webp',
    type: '22000 class InterCity Railcar, at Limerick Junction',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:2137_Limerick_Junction.jpg',
  },
  enterprise: {
    src: '/trains/enterprise.webp',
    type: 'Enterprise, a 201 class locomotive and De Dietrich carriages, at Dublin Connolly',
    credit: 'The Nikon User',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    source: 'https://commons.wikimedia.org/wiki/File:207_on_1320_Dublin_Connolly_Belfast_Lanyon_Place_Enterprise.jpg',
  },
};

/** The usual train for a service: the Enterprise for Dublin–Belfast, else by mode. */
export function trainPhoto(v: Pick<Vehicle, 'mode' | 'title'>): TrainPhoto | null {
  if (v.mode === 'dart') return TRAIN_PHOTOS.dart;
  if (v.mode === 'commuter') return TRAIN_PHOTOS.commuter;
  if (v.mode === 'intercity') return /belfast/i.test(v.title) ? TRAIN_PHOTOS.enterprise : TRAIN_PHOTOS.intercity;
  return null;
}
