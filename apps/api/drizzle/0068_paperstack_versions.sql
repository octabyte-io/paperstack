CREATE TABLE "paperstack_versions" (
	"version" text PRIMARY KEY NOT NULL,
	"last_started_at" timestamp with time zone DEFAULT now() NOT NULL
);
