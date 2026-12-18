ALTER TABLE operations
  ADD COLUMN related_operation_id bigint REFERENCES operations(id),
  ADD COLUMN result jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE purchases
  ADD COLUMN operation_id bigint UNIQUE REFERENCES operations(id);

-- Purchases created before this migration have one successful buy command per item.
UPDATE purchases AS p
SET operation_id = (
  SELECT o.id FROM operations AS o
  WHERE o.command->>'type' = 'buy'
    AND o.command->>'item' = p.item AND o.command->>'team' = p.team
  ORDER BY o.id DESC LIMIT 1
);

-- The original price is known; historical before/after balances are intentionally left absent.
UPDATE operations AS o
SET result = jsonb_build_object('price',p.price,'delta',-p.price)
FROM purchases AS p WHERE p.operation_id = o.id;

CREATE INDEX operations_related_idx ON operations (related_operation_id)
  WHERE related_operation_id IS NOT NULL;
CREATE UNIQUE INDEX one_refund_per_purchase ON operations (related_operation_id)
  WHERE command->>'type' = 'refundPurchase' AND related_operation_id IS NOT NULL;
