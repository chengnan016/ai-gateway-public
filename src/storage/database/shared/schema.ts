import { pgTable, serial, varchar, text, timestamp, integer, boolean, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core"


export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow(),
});

export const tests = pgTable(
	"tests",
	{
		id: serial().primaryKey(),
		name: varchar("name", { length: 255 }).notNull(),
		description: text("description"),
		file_key: varchar("file_key", { length: 512 }),
		created_at: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updated_at: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("tests_created_at_idx").on(table.created_at),
	]
);

export const credentials = pgTable(
	"credentials",
	{
		id: serial("id").primaryKey(),
		provider: varchar("provider", { length: 50 }).notNull(),
		platformUserId: varchar("platform_user_id", { length: 100 }),
		label: varchar("label", { length: 100 }),
		credentials: jsonb("credentials").notNull(),
		isActive: boolean("is_active").default(true).notNull(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("credentials_provider_idx").on(table.provider),
		uniqueIndex("credentials_provider_user_idx").on(table.provider, table.platformUserId),
	]
);

export const requestLogs = pgTable(
	"request_logs",
	{
		id: serial("id").primaryKey(),
		openaiConvId: varchar("openai_conv_id", { length: 100 }),
		provider: varchar("provider", { length: 50 }).notNull(),
		model: varchar("model", { length: 100 }).notNull(),
		credentialId: integer("credential_id").references(() => credentials.id),
		status: varchar("status", { length: 20 }).default("success").notNull(),
		errorMessage: text("error_message"),
		inputTokens: integer("input_tokens"),
		outputTokens: integer("output_tokens"),
		durationMs: integer("duration_ms"),
		clientIp: varchar("client_ip", { length: 50 }),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("request_logs_created_at_idx").on(table.createdAt),
		index("request_logs_provider_idx").on(table.provider),
		index("request_logs_model_idx").on(table.model),
		index("request_logs_status_idx").on(table.status),
	]
);

export const uploadedFiles = pgTable(
	"uploaded_files",
	{
		id: serial("id").primaryKey(),
		fileId: varchar("file_id", { length: 64 }).notNull().unique(),
		filename: varchar("filename", { length: 255 }).notNull(),
		contentType: varchar("content_type", { length: 100 }).notNull(),
		size: integer("size").notNull(),
		s3Key: varchar("s3_key", { length: 500 }).notNull(),
		purpose: varchar("purpose", { length: 50 }).default("assistants").notNull(),
		status: varchar("status", { length: 20 }).default("uploaded").notNull(),
		platformFileRefs: jsonb("platform_file_refs").default({}).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("uploaded_files_status_idx").on(table.status),
		index("uploaded_files_created_at_idx").on(table.createdAt),
	]
);

export const conversations = pgTable(
	"conversations",
	{
		id: serial("id").primaryKey(),
		openaiConvId: varchar("openai_conv_id", { length: 64 }).notNull().unique(),
		provider: varchar("provider", { length: 50 }).notNull(),
		platformConvId: varchar("platform_conv_id", { length: 255 }).notNull(),
		model: varchar("model", { length: 100 }).notNull(),
		credentialId: integer("credential_id").references(() => credentials.id),
		messageCount: integer("message_count").default(0).notNull(),
		createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
	},
	(table) => [
		index("conversations_provider_platform_idx").on(table.provider, table.platformConvId),
		index("conversations_credential_idx").on(table.credentialId),
	]
);
