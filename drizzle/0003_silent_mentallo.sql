CREATE TABLE "garment_materials" (
	"id" text PRIMARY KEY NOT NULL,
	"garment_id" text NOT NULL,
	"name_fa" text NOT NULL,
	"fabric_preset" text DEFAULT 'silk' NOT NULL,
	"base_color_hex" text DEFAULT '#C89B9B' NOT NULL,
	"roughness" double precision DEFAULT 0.35 NOT NULL,
	"metalness" double precision DEFAULT 0.02 NOT NULL,
	"sheen" double precision DEFAULT 0.75 NOT NULL,
	"sheen_roughness" double precision DEFAULT 0.4 NOT NULL,
	"opacity" double precision DEFAULT 1 NOT NULL,
	"albedo_asset_id" text,
	"normal_asset_id" text,
	"roughness_asset_id" text,
	"ao_asset_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "garment_sizes" (
	"id" text PRIMARY KEY NOT NULL,
	"garment_id" text NOT NULL,
	"size_label" text NOT NULL,
	"body_type" text DEFAULT 'regular' NOT NULL,
	"scale_x" double precision DEFAULT 1 NOT NULL,
	"scale_y" double precision DEFAULT 1 NOT NULL,
	"scale_z" double precision DEFAULT 1 NOT NULL,
	"offset_x" double precision DEFAULT 0 NOT NULL,
	"offset_y" double precision DEFAULT 0 NOT NULL,
	"offset_z" double precision DEFAULT 0 NOT NULL,
	"fit_notes_fa" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "garment_variants" (
	"id" text PRIMARY KEY NOT NULL,
	"garment_id" text NOT NULL,
	"product_variant_id" text,
	"color_name" text NOT NULL,
	"color_hex" text NOT NULL,
	"material_id" text,
	"mesh_target_name" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virtual_avatars" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name_fa" text NOT NULL,
	"name_en" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"default_body_type" text DEFAULT 'regular' NOT NULL,
	"supported_body_types" jsonb DEFAULT '["slim","regular","curvy","plus_size"]'::jsonb NOT NULL,
	"morph_target_names" jsonb DEFAULT '{"slim":"Slim","regular":"Regular","curvy":"Curvy","plus_size":"PlusSize"}'::jsonb NOT NULL,
	"base_asset_id" text,
	"default_skin_hex" text DEFAULT '#EAD4C3' NOT NULL,
	"height_cm" integer DEFAULT 170 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virtual_fitting_assets" (
	"id" text PRIMARY KEY NOT NULL,
	"asset_kind" text NOT NULL,
	"original_filename" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"glb_version" integer,
	"mesh_count" integer DEFAULT 0 NOT NULL,
	"triangle_count" integer DEFAULT 0 NOT NULL,
	"morph_targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"uploaded_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virtual_fitting_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"enable_3d_storefront" boolean DEFAULT true NOT NULL,
	"default_avatar_id" text,
	"default_body_type" text DEFAULT 'regular' NOT NULL,
	"studio_lighting_preset" text DEFAULT 'atelier_warm' NOT NULL,
	"background_hex" text DEFAULT '#F5EFE6' NOT NULL,
	"max_glb_size_mb" integer DEFAULT 50 NOT NULL,
	"allow_mobile_3d" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "virtual_garments" (
	"id" text PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"avatar_id" text NOT NULL,
	"glb_asset_id" text,
	"title_fa" text NOT NULL,
	"preparation_status" text DEFAULT 'no_3d_model' NOT NULL,
	"is_3d_enabled" boolean DEFAULT false NOT NULL,
	"position_x" double precision DEFAULT 0 NOT NULL,
	"position_y" double precision DEFAULT 0 NOT NULL,
	"position_z" double precision DEFAULT 0 NOT NULL,
	"rotation_x" double precision DEFAULT 0 NOT NULL,
	"rotation_y" double precision DEFAULT 0 NOT NULL,
	"rotation_z" double precision DEFAULT 0 NOT NULL,
	"scale_x" double precision DEFAULT 1 NOT NULL,
	"scale_y" double precision DEFAULT 1 NOT NULL,
	"scale_z" double precision DEFAULT 1 NOT NULL,
	"fabric_type" text DEFAULT '' NOT NULL,
	"drape_notes" text DEFAULT '' NOT NULL,
	"source_workflow" text DEFAULT 'Blender / Marvelous Designer GLB' NOT NULL,
	"validation_error" text,
	"asset_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "garment_materials" ADD CONSTRAINT "garment_materials_garment_id_virtual_garments_id_fk" FOREIGN KEY ("garment_id") REFERENCES "public"."virtual_garments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_materials" ADD CONSTRAINT "garment_materials_albedo_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("albedo_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_materials" ADD CONSTRAINT "garment_materials_normal_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("normal_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_materials" ADD CONSTRAINT "garment_materials_roughness_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("roughness_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_materials" ADD CONSTRAINT "garment_materials_ao_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("ao_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_sizes" ADD CONSTRAINT "garment_sizes_garment_id_virtual_garments_id_fk" FOREIGN KEY ("garment_id") REFERENCES "public"."virtual_garments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_variants" ADD CONSTRAINT "garment_variants_garment_id_virtual_garments_id_fk" FOREIGN KEY ("garment_id") REFERENCES "public"."virtual_garments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_variants" ADD CONSTRAINT "garment_variants_product_variant_id_product_variants_id_fk" FOREIGN KEY ("product_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garment_variants" ADD CONSTRAINT "garment_variants_material_id_garment_materials_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."garment_materials"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_avatars" ADD CONSTRAINT "virtual_avatars_base_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("base_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_fitting_assets" ADD CONSTRAINT "virtual_fitting_assets_uploaded_by_id_users_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_garments" ADD CONSTRAINT "virtual_garments_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_garments" ADD CONSTRAINT "virtual_garments_avatar_id_virtual_avatars_id_fk" FOREIGN KEY ("avatar_id") REFERENCES "public"."virtual_avatars"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "virtual_garments" ADD CONSTRAINT "virtual_garments_glb_asset_id_virtual_fitting_assets_id_fk" FOREIGN KEY ("glb_asset_id") REFERENCES "public"."virtual_fitting_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "garment_materials_garment_idx" ON "garment_materials" USING btree ("garment_id");--> statement-breakpoint
CREATE INDEX "garment_sizes_garment_idx" ON "garment_sizes" USING btree ("garment_id");--> statement-breakpoint
CREATE INDEX "garment_variants_garment_idx" ON "garment_variants" USING btree ("garment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vf_avatars_slug_uidx" ON "virtual_avatars" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "vf_assets_kind_idx" ON "virtual_fitting_assets" USING btree ("asset_kind");--> statement-breakpoint
CREATE UNIQUE INDEX "vf_assets_storage_key_uidx" ON "virtual_fitting_assets" USING btree ("storage_key");--> statement-breakpoint
CREATE UNIQUE INDEX "vf_garments_product_uidx" ON "virtual_garments" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "vf_garments_status_idx" ON "virtual_garments" USING btree ("preparation_status");