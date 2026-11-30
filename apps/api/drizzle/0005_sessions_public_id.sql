-- Generated, then rewritten by hand: drizzle-kit would retype the old `id` (the token hash) to uuid.
-- Instead the hash column is renamed to `token_hash` and a new uuid `id` (filled by the default for
-- existing rows) becomes the primary key, so every existing session keeps working.
ALTER TABLE "sessions" RENAME COLUMN "id" TO "token_hash";--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_pkey";--> statement-breakpoint
ALTER TABLE "sessions" ALTER COLUMN "token_hash" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "id" uuid DEFAULT uuidv7() NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_pkey" PRIMARY KEY ("id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");
