import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "bcryptjs";
import { config } from "dotenv";
import { resolve } from "node:path";
import { PrismaClient } from "./generated/prisma/client.js";

config({ path: resolve(process.cwd(), "../.env") });

/** A PostgreSQL client exists only when a connection URL is explicitly configured. */
export const prisma = process.env.DATABASE_URL
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }, {
      schema: new URL(process.env.DATABASE_URL).searchParams.get("schema") ?? "public"
    }) })
  : null;

export async function checkPostgres(): Promise<void> {
  if (!prisma) throw new Error("PostgreSQL is not configured");
  await prisma.$queryRaw`SELECT 1`;
}

export async function bootstrapPostgresAdmin(): Promise<void> {
  if (!prisma) return;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) return;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return;
  try {
    await prisma.user.create({ data: { email, name: "Администратор", passwordHash: await hash(password, 12), role: "admin" } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return;
    throw error;
  }
}
