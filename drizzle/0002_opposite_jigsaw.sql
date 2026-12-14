CREATE TABLE "site_visits" (
	"id" text PRIMARY KEY NOT NULL,
	"visitor_key" text NOT NULL,
	"user_id" text,
	"route" text DEFAULT 'home' NOT NULL,
	"product_id" text,
	"product_slug" text,
	"category_slug" text,
	"referrer" text DEFAULT '' NOT NULL,
	"user_agent" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_visits" ADD CONSTRAINT "site_visits_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_visits_created_idx" ON "site_visits" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "site_visits_visitor_idx" ON "site_visits" USING btree ("visitor_key");--> statement-breakpoint
CREATE INDEX "site_visits_product_idx" ON "site_visits" USING btree ("product_id");