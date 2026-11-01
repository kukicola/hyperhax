import classic from './classic';
import futsal from './futsal';

export interface BuiltinMap {
  id: string;
  name: string;
  source: string;
}

export const BUILTIN_MAPS: BuiltinMap[] = [
  { id: 'futsal-x3', name: 'Futsal x3', source: futsal },
  { id: 'classic', name: 'Classic', source: classic },
];

export const DEFAULT_MAP_ID = BUILTIN_MAPS[0].id;
