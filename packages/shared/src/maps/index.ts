import { futsalX2, futsalX3 } from './futsalVariants';

export interface BuiltinMap {
  id: string;
  name: string;
  source: string;
}

// "Futsal x3" by mgrx & Sie7e_de_pics (HaxMaps); x2 is derived from it.
export const BUILTIN_MAPS: BuiltinMap[] = [
  { id: 'futsal-x3', name: 'Futsal x3', source: futsalX3() },
  { id: 'futsal-x2', name: 'Futsal x2', source: futsalX2() },
];

export const DEFAULT_MAP_ID = BUILTIN_MAPS[0].id;
