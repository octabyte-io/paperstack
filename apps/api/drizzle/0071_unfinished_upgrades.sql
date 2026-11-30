CREATE TABLE "unfinished_upgrades" (
	"version" text PRIMARY KEY NOT NULL,
	"failed_at" timestamp with time zone DEFAULT now() NOT NULL
);
