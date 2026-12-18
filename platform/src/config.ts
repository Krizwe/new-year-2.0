import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const mediaDir = fileURLToPath(new URL('../media/', import.meta.url));
const defaultPath = fileURLToPath(new URL('../config/prototype.json', import.meta.url));

interface Stop {
  id: string; name: string; x: number; y: number; via?: [number,number][];
  portrait?: string; dialogue: string[]; task?: {text: string; url?: string};
}
interface Team { id: string; name: string }
interface Zone extends Team { team: string }
interface Item extends Team { zone: string; category: string; slot: string; price: number; decoration: string; x: number; y: number; requires?: string[] }
export interface GameConfig {
  title: string; images: {map: string; apartment: string}; route: Stop[]; teams: Team[];
  zones: Zone[]; items: Item[]; finale: {video: string; call: string};
}

function check(value: unknown, field: string): asserts value {
  if (!value) throw new Error('Некорректная конфигурация: ' + field);
}
function obj(value: unknown, field: string): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value), field);
}
function string(value: unknown, field: string): asserts value is string {
  check(typeof value === 'string' && value.trim().length > 0, field);
}
function link(value: unknown, field: string) {
  string(value, field);
  check(URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol), field);
}
function namedRows(value: unknown, field: string) {
  check(Array.isArray(value) && value.length > 0, field);
  const ids = new Set<string>();
  for (const [index,row] of value.entries()) {
    const label = field + '[' + index + ']';
    obj(row, label);
    string(row.id, label + '.id');
    check(/^[a-z][a-z0-9-]{0,63}$/.test(row.id) && !ids.has(row.id), label + '.id');
    ids.add(row.id);
    string(row.name, label + '.name');
  }
  return ids;
}
function media(value: unknown, pattern: RegExp, field: string) {
  string(value, field);
  check(pattern.test(value) && statSync(join(mediaDir, value), {throwIfNoEntry:false})?.isFile(), field);
}
export function loadConfig(path = process.env.GAME_CONFIG || defaultPath): GameConfig {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  obj(data, 'корень');
  string(data.title, 'title');
  obj(data.images, 'images');
  for (const key of ['map', 'apartment']) media(data.images[key], /^[a-z0-9-]+\.webp$/, 'images.' + key);
  const stops = namedRows(data.route, 'route');
  check(stops.size >= 3, 'route: нужны старт, город и финал');
  const teams = namedRows(data.teams, 'teams');
  check(teams.size === 4, 'teams: нужны четыре команды');
  const zones = namedRows(data.zones, 'zones');
  namedRows(data.items, 'items');
  const config = data as unknown as GameConfig;
  for (const stop of config.route) {
    const field = 'route.' + stop.id;
    if (stop.via !== undefined) {
      check(Array.isArray(stop.via) && stop.via.every(point => Array.isArray(point) && point.length === 2 &&
        point.every(n => Number.isFinite(n) && n >= 0 && n <= 100)), field + '.via');
    }
    if (stop.portrait !== undefined)
      check(['squirrel','hare','bear','owl','queen','cub','skater','nutcracker'].includes(stop.portrait), field + '.portrait');
    for (const n of [stop.x,stop.y]) check(Number.isFinite(n) && n >= 0 && n <= 100, field + ': координаты');
    check(Array.isArray(stop.dialogue) && stop.dialogue.length, field + '.dialogue');
    stop.dialogue.forEach(line => string(line, field + '.dialogue'));
    if (stop.task !== undefined) {
      obj(stop.task, field + '.task');
      string(stop.task.text, field + '.task.text');
      if (stop.task.url !== undefined) link(stop.task.url, field + '.task.url');
    }
  }
  for (const zone of config.zones) check(teams.has(zone.team), 'zones.' + zone.id + '.team');
  for (const item of config.items) {
    const field = 'items.' + item.id;
    check(zones.has(item.zone), field + '.zone');
    string(item.category, field + '.category');
    string(item.slot, field + '.slot');
    string(item.decoration, field + '.decoration');
    check(Number.isSafeInteger(item.price) && item.price > 0 && item.price <= 2147483647, field + '.price');
    for (const n of [item.x, item.y]) check(Number.isFinite(n) && n >= 0 && n <= 100, field + ': координаты');
    if (item.requires !== undefined) {
      check(Array.isArray(item.requires) && new Set(item.requires).size === item.requires.length &&
        item.requires.every(id => typeof id === 'string' && config.items.some(required => required.id === id)), field + '.requires');
    }
  }
  // An item cannot require itself, a mutually exclusive variant, or a chain containing either.
  for (const item of config.items) {
    const installedSlots = new Map<string,string>([[item.zone + '/' + item.slot,item.id]]);
    const visiting = new Set<string>();
    const visited = new Set<string>();
    function visit(id: string) {
      check(!visiting.has(id),'items.'+item.id+'.requires');
      if (visited.has(id)) return;
      const required = config.items.find(other => other.id === id)!;
      const slot = required.zone + '/' + required.slot;
      check(!installedSlots.has(slot) || installedSlots.get(slot) === id,'items.'+item.id+'.requires: несовместимые места');
      installedSlots.set(slot,id);
      visiting.add(id);
      for (const nested of required.requires ?? []) visit(nested);
      visiting.delete(id);
      visited.add(id);
    }
    visit(item.id);
  }
  obj(config.finale, 'finale');
  if (typeof config.finale.video === 'string' && config.finale.video.includes('://'))
    link(config.finale.video, 'finale.video');
  else media(config.finale.video, /^[a-z0-9-]+\.(webm|mp4)$/, 'finale.video');
  link(config.finale.call, 'finale.call');
  return config;
}

if (import.meta.main) {
  const config = loadConfig();
  console.log('Конфигурация верна. Остановок: ' + config.route.length + ', команд: ' + config.teams.length);
}
