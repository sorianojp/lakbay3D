export interface PresetLocation {
  id: string;
  label: string;
  name: string;
  lat: number;
  lng: number;
  headingDeg?: number;
}

export const PH_PRESETS: PresetLocation[] = [
  {
    id: 'dagupan',
    label: 'Dagupan',
    name: 'Dagupan City, Pangasinan',
    lat: 16.0433,
    lng: 120.3333,
    headingDeg: 90,
  },
  {
    id: 'lingayen',
    label: 'Lingayen',
    name: 'Lingayen Capitol, Pangasinan',
    lat: 16.0315,
    lng: 120.2317,
    headingDeg: 0,
  },
  {
    id: 'manaoag',
    label: 'Manaoag',
    name: 'Manaoag Basilica, Pangasinan',
    lat: 16.0439,
    lng: 120.4864,
    headingDeg: 180,
  },
  {
    id: 'urdaneta',
    label: 'Urdaneta',
    name: 'Urdaneta City, Pangasinan',
    lat: 15.9761,
    lng: 120.5710,
    headingDeg: 0,
  },
  {
    id: 'alaminos',
    label: 'Alaminos',
    name: 'Alaminos · Hundred Islands, Pangasinan',
    lat: 16.1561,
    lng: 119.9811,
    headingDeg: 45,
  },
  {
    id: 'baguio',
    label: 'Baguio',
    name: 'Burnham Park & Session Rd, Baguio',
    lat: 16.4122,
    lng: 120.5931,
    headingDeg: 70,
  },
  {
    id: 'intramuros',
    label: 'Intramuros',
    name: 'Intramuros, Manila',
    lat: 14.5920,
    lng: 120.9732,
    headingDeg: 45,
  },
  {
    id: 'skyway',
    label: 'Skyway',
    name: 'Metro Manila Skyway · Buendia',
    lat: 14.5578,
    lng: 121.0079,
    headingDeg: 0,
  },
  {
    id: 'bgc',
    label: 'BGC',
    name: 'Bonifacio Global City, Taguig',
    lat: 14.5508,
    lng: 121.0504,
    headingDeg: 0,
  },
  {
    id: 'makati',
    label: 'Makati CBD',
    name: 'Ayala Avenue, Makati',
    lat: 14.5566,
    lng: 121.0234,
    headingDeg: 135,
  },
  {
    id: 'cebu',
    label: 'Cebu City',
    name: 'Fuente Osmeña / Colon, Cebu',
    lat: 10.2934,
    lng: 123.9016,
    headingDeg: 20,
  },
];
