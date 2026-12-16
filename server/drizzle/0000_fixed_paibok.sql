CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"worker_id" uuid NOT NULL,
	"date_key" date NOT NULL,
	"status" varchar(20) NOT NULL,
	"comment" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" varchar(80),
	CONSTRAINT "attendance_status_check" CHECK ("attendance_records"."status" in ('PRESENT', 'ABSENT', 'LATE', 'LICENSE', 'VACATION', 'PERMIT'))
);
--> statement-breakpoint
CREATE TABLE "sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(80) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rut" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"section" varchar(80) NOT NULL,
	"job_title" varchar(80) DEFAULT '' NOT NULL,
	"hire_date" date NOT NULL,
	"photo" text,
	"active" boolean DEFAULT true NOT NULL,
	"shift" varchar(10) DEFAULT 'Mañana' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workers_shift_check" CHECK ("workers"."shift" in ('Mañana', 'Tarde'))
);
--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_worker_id_workers_id_fk" FOREIGN KEY ("worker_id") REFERENCES "public"."workers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_worker_date_uq" ON "attendance_records" USING btree ("worker_id","date_key");--> statement-breakpoint
CREATE INDEX "attendance_date_idx" ON "attendance_records" USING btree ("date_key");--> statement-breakpoint
CREATE UNIQUE INDEX "sections_name_uq" ON "sections" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "workers_rut_uq" ON "workers" USING btree ("rut");--> statement-breakpoint
CREATE INDEX "workers_section_idx" ON "workers" USING btree ("section");--> statement-breakpoint
CREATE INDEX "workers_active_idx" ON "workers" USING btree ("active");