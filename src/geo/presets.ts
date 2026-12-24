export interface PresetLocation {
  id: string;
  label: string;
  name: string;
  lat: number;
  lng: number;
  headingDeg?: number;
  /** Hidden from the UI until the town has been built. */
  available: boolean;
}

export const PANGASINAN_PRESETS: PresetLocation[] = [
  {
    id: 'dagupan',
    label: 'Dagupan',
    name: 'Dagupan City, Pangasinan',
    lat: 16.0433,
    lng: 120.3333,
    headingDeg: 90,
    available: true,
  },
  {
    id: 'lingayen',
    label: 'Lingayen',
    name: 'Lingayen Capitol, Pangasinan',
    lat: 16.0315,
    lng: 120.2317,
    headingDeg: 0,
    available: false,
  },
  {
    id: 'manaoag',
    label: 'Manaoag',
    name: 'Manaoag Basilica, Pangasinan',
    lat: 16.0439,
    lng: 120.4864,
    headingDeg: 180,
    available: false,
  },
  {
    id: 'urdaneta',
    label: 'Urdaneta',
    name: 'Urdaneta City, Pangasinan',
    lat: 15.9761,
    lng: 120.5710,
    headingDeg: 0,
    available: false,
  },
  {
    id: 'alaminos',
    label: 'Alaminos',
    name: 'Alaminos · Hundred Islands, Pangasinan',
    lat: 16.1561,
    lng: 119.9811,
    headingDeg: 45,
    available: false,
  },
];

/** Towns shown in the app. */
export const AVAILABLE_PRESETS = PANGASINAN_PRESETS.filter((p) => p.available);
