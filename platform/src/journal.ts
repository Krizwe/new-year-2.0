import { gameQuery } from './db.ts';
import type { GameConfig } from './config.ts';
import { contentFields, gameContent } from './content.ts';

interface Operation {
  id: string;
  actor: string;
  createdAt: string;
  relatedId: string | null;
  command: {type: string; item?: string; amount?: number; team?: string; field?: string; value?: string; previous?: string; seconds?: number};
  result: {team?: string; teamName?: string; item?: string; itemName?: string; price?: number;
    delta?: number; beforeBalance?: number; afterBalance?: number; previousAmount?: number;
    correctedAmount?: number; reason?: string; from?: string; to?: string; duration?: number};
}
interface Purchase {item: string; zone: string; slot: string; team: string; price: number; operationId: string | null}

export async function readJournal(config: GameConfig) {
  // A single statement gives the journal, purchases and balances from the same PostgreSQL snapshot.
  const {rows:[snapshot]} = await gameQuery(`
    SELECT content_overrides,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id::text,'actor',actor,'createdAt',created_at,
        'relatedId',related_operation_id::text,'command',command,'result',result) ORDER BY id DESC),'[]') FROM operations WHERE visible) AS operations,
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('item',item,'zone',zone,'slot',slot,'team',team,
        'price',price,'operationId',operation_id::text) ORDER BY item),'[]') FROM purchases) AS purchases,
      (SELECT jsonb_object_agg(team,balance) FROM accounts) AS balances
    FROM game WHERE id=1
  `);
  const content = gameContent(config,snapshot.content_overrides);
  const fields = new Map(contentFields(config,snapshot.content_overrides).map(field=>[field.id,field.label]));
  const items = new Map(content.items.map(item => [item.id,item]));
  const teams = new Map(content.teams.map(team => [team.id,team.name]));
  const operations: Operation[] = snapshot.operations;
  const purchases: Purchase[] = snapshot.purchases;
  const recorded = new Map(operations.map(operation => [operation.id,operation]));
  const activeByOperation = new Set(purchases.map(purchase => purchase.operationId));
  const corrections = new Map<string,number>();
  for (const operation of operations) {
    if (operation.command.type === 'correctCredit' && operation.relatedId) {
      corrections.set(operation.relatedId,(corrections.get(operation.relatedId) ?? 0)+(operation.result.delta ?? 0));
    }
  }
  const active = purchases.map(purchase => ({
    ...purchase,name:items.get(purchase.item)?.name ?? purchase.item,
    teamName:teams.get(purchase.team) ?? purchase.team,
    actor:purchase.operationId ? recorded.get(purchase.operationId)?.actor : null,
    createdAt:purchase.operationId ? recorded.get(purchase.operationId)?.createdAt : null,
    blockedBy:purchases.filter(other=>items.get(other.item)?.requires?.includes(purchase.item))
      .map(other=>({item:other.item,name:items.get(other.item)?.name ?? other.item,price:other.price,operationId:other.operationId}))
  }));
  return {
    teams:content.teams.map(team=>({...team,balance:snapshot.balances[team.id]})),
    activePurchases:active,
    operations:operations.map(operation => {
      const team = operation.result.team ?? operation.command.team;
      const item = operation.result.item ?? operation.command.item;
      const credit = operation.command.type === 'credit';
      const purchase = operation.command.type === 'buy';
      return {...operation,team,item,
        fieldLabel:operation.command.field && fields.get(operation.command.field),
        teamName:operation.result.teamName ?? (team && teams.get(team)),
        itemName:operation.result.itemName ?? (item && items.get(item)?.name),
        delta:operation.result.delta ?? (credit ? operation.command.amount : undefined),
        effectiveAmount:credit ? (operation.command.amount ?? 0)+(corrections.get(operation.id) ?? 0) : undefined,
        active:purchase ? activeByOperation.has(operation.id) : undefined};
    })
  };
}
