CREATE TABLE "access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"membership_id" uuid NOT NULL,
	"name" text NOT NULL,
	"scopes" text[] NOT NULL,
	"token_hash" text NOT NULL,
	"hint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"last_used_ip" text,
	"last_used_program" text,
	"reminder_sent_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoked_by_name" text,
	"revoked_by_role" text,
	CONSTRAINT "access_tokens_name_length" CHECK (char_length("access_tokens"."name") between 1 and 100),
	CONSTRAINT "access_tokens_hint_length" CHECK (char_length("access_tokens"."hint") = 4),
	CONSTRAINT "access_tokens_scopes_known" CHECK (cardinality("access_tokens"."scopes") >= 1 and "access_tokens"."scopes" <@ array['documents:read', 'documents:write', 'folders:write', 'tags:write', 'fields:write', 'access:write', 'trash:delete', 'team:read', 'audit:read']::text[]),
	CONSTRAINT "access_tokens_revoked_by_role_known" CHECK ("access_tokens"."revoked_by_role" in ('owner', 'admin', 'member', 'viewer'))
);
--> statement-breakpoint
ALTER TABLE "audit_entries" DROP CONSTRAINT "audit_entries_subject_kind_known";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_subject_kind_known";--> statement-breakpoint
ALTER TABLE "access_tokens" ADD CONSTRAINT "access_tokens_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_tokens_token_hash_unique" ON "access_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "access_tokens_membership" ON "access_tokens" USING btree ("membership_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_subject_kind_known" CHECK ("audit_entries"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'person', 'organization', 'access_token'));--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_subject_kind_known" CHECK ("events"."subject_kind" in ('document', 'folder', 'tag', 'field', 'option', 'invite', 'person', 'organization', 'access_token'));