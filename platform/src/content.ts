import { readFileSync } from 'node:fs';
import type { GameConfig } from './config.ts';

type Overrides = Record<string, string>;
type Field = {id: string; group: string; label: string; value: string; original: string; url?: boolean};
const interfaceGroups = JSON.parse(readFileSync(new URL('../config/interface-texts.json', import.meta.url), 'utf8')) as Record<string, Record<string, [string,string]>>;
const speakers: Record<string,string> = {queen:'Снежная королева',cub:'Умка',skater:'Волк',nutcracker:'Щелкунчик'};

export function contentFields(config: GameConfig, overrides: Overrides = {}): Field[] {
  const fields: Field[] = [];
  function add(id: string, group: string, label: string, original: string, url = false) {
    fields.push({id,group,label,original,value:overrides[id] ?? original,url});
  }
  add('game.title','Главная','Название путешествия',config.title);
  for (const [group, entries] of Object.entries(interfaceGroups)) {
    for (const [id,[label,value]] of Object.entries(entries)) add(id,group,label,value);
  }
  for (const stop of config.route) {
    const group = 'Станция · ' + stop.name;
    const prefix = 'route.' + stop.id;
    add(prefix+'.name',group,'Название остановки',stop.name);
    if (stop.portrait && speakers[stop.portrait]) add(prefix+'.speaker',group,'Имя героя',speakers[stop.portrait]);
    stop.dialogue.forEach((value,i) => add(prefix+'.line.'+i,group,'Реплика '+(i+1),value));
    if (stop.task) {
      add(prefix+'.task',group,'Текст задания',stop.task.text);
      add(prefix+'.url',group,'Ссылка на задание',stop.task.url ?? '',true);
    }
  }
  for (const team of config.teams) add('team.'+team.id,'Команды','Название · '+team.name,team.name);
  for (const zone of config.zones) {
    const group = 'Каталог · ' + zone.name;
    add('zone.'+zone.id,group,'Название зоны',zone.name);
    const items = config.items.filter(item => item.zone === zone.id);
    for (const category of new Set(items.map(item => item.category))) {
      const first = items.find(item => item.category === category)!;
      add('category.'+first.id,group,'Категория · '+category,category);
    }
    for (const item of items) add('item.'+item.id,group,'Товар · '+item.name,item.name);
  }
  add('finale.call','Финал','Ссылка на общий звонок',config.finale.call,true);
  return fields;
}

export function interfaceTexts(overrides: Overrides) {
  return Object.fromEntries(Object.values(interfaceGroups).flatMap(entries =>
    Object.entries(entries).map(([id,[,value]]) => [id,overrides[id] ?? value])));
}

export function gameContent(config: GameConfig, overrides: Overrides) {
  const value = (id: string, fallback: string) => overrides[id] ?? fallback;
  return {
    ...config,
    title:value('game.title',config.title),
    route:config.route.map(stop => {
      const prefix = 'route.'+stop.id;
      const task = stop.task && {
        text:value(prefix+'.task',stop.task.text),
        url:value(prefix+'.url',stop.task.url ?? '') || undefined
      };
      return {...stop,name:value(prefix+'.name',stop.name),
        speaker:stop.portrait && speakers[stop.portrait] ? value(prefix+'.speaker',speakers[stop.portrait]) : undefined,
        dialogue:stop.dialogue.map((line,i) => value(prefix+'.line.'+i,line)),task};
    }),
    teams:config.teams.map(team => ({...team,name:value('team.'+team.id,team.name)})),
    zones:config.zones.map(zone => ({...zone,name:value('zone.'+zone.id,zone.name)})),
    items:config.items.map(item => {
      const first = config.items.find(other => other.zone === item.zone && other.category === item.category)!;
      return {...item,name:value('item.'+item.id,item.name),category:value('category.'+first.id,item.category)};
    }),
    finale:{...config.finale,call:value('finale.call',config.finale.call)}
  };
}
