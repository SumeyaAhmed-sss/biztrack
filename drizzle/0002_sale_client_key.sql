ALTER TABLE "sales" ADD COLUMN "client_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_business_client_key_idx" ON "sales" USING btree ("business_id","client_key");