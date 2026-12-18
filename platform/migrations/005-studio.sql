ALTER TABLE game ADD COLUMN generation integer NOT NULL DEFAULT 0,
  ADD COLUMN paused_at timestamptz,
  ADD COLUMN studio jsonb NOT NULL DEFAULT '{"shop":true}'::jsonb,
  ADD COLUMN plans jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Archive entries never lose their original IDs. Restoring a checkpoint
-- switches the visible branch of the ledger in the same transaction.
ALTER TABLE operations ADD COLUMN visible boolean NOT NULL DEFAULT true;
DROP INDEX one_refund_per_purchase;
CREATE UNIQUE INDEX one_refund_per_purchase ON operations (related_operation_id)
  WHERE visible AND command->>'type' = 'refundPurchase' AND related_operation_id IS NOT NULL;
CREATE TABLE checkpoints (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL, label text NOT NULL, snapshot jsonb NOT NULL
);
CREATE TABLE audience (
  device uuid PRIMARY KEY, screen text NOT NULL, seen timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE deliveries (
  card uuid NOT NULL, device uuid NOT NULL, dismissed boolean NOT NULL, PRIMARY KEY (card,device)
);
CREATE TABLE studio_settings (invite uuid NOT NULL DEFAULT gen_random_uuid());
INSERT INTO studio_settings DEFAULT VALUES;
