CREATE TABLE "files_to_delete" (
	"key" text PRIMARY KEY NOT NULL,
	"listed_at" timestamp with time zone DEFAULT now() NOT NULL
);
