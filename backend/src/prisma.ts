import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

/** A PostgreSQL client exists only when a connection URL is explicitly configured. */
export const prisma = process.env.DATABASE_URL
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
  : null;

export async function checkPostgres(): Promise<void> {
  if (!prisma) throw new Error("PostgreSQL is not configured");
  await prisma.$queryRaw`SELECT 1`;
}
