ALTER TABLE "ocr_statuses" ADD COLUMN "page_tries" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ocr_statuses" ADD COLUMN "page_ends" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ocr_statuses" DROP COLUMN "tries";