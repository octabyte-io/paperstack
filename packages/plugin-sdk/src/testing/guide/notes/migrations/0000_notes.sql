CREATE TABLE "notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT nullif(current_setting('paperstack.organization_id', true), '')::uuid NOT NULL,
	"text" text NOT NULL
);
