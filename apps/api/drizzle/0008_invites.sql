CREATE TABLE "invites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"link_hash" text NOT NULL,
	"link_made_by" uuid NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invites_email_length" CHECK (char_length("invites"."email") <= 254),
	CONSTRAINT "invites_role_known" CHECK ("invites"."role" in ('owner', 'member'))
);
--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_link_made_by_users_id_fk" FOREIGN KEY ("link_made_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invites_link_hash_unique" ON "invites" USING btree ("link_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "invites_organization_email_unique" ON "invites" USING btree ("organization_id",lower("email"));--> statement-breakpoint
CREATE INDEX "invites_list" ON "invites" USING btree ("organization_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);