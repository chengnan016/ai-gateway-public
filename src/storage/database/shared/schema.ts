import { pgTable, serial, varchar, text, timestamp, integer, boolean, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"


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
