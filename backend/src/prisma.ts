import { PrismaPg } from "@prisma/adapter-pg";
import { hash } from "bcryptjs";
import { adminSettings } from "./config.js";
import { PrismaClient } from "./generated/prisma/client.js";

/** A PostgreSQL client exists only when a connection URL is explicitly configured. */
export const prisma = process.env.DATABASE_URL
  ? new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: process.env.DATABASE_URL },
        {
          schema: new URL(process.env.DATABASE_URL).searchParams.get("schema") ?? "public",
        },
      ),
    })
  : null;

export async function bootstrapPostgresAdmin(): Promise<void> {
  if (!prisma) return;
  const settings = adminSettings();
  if (!settings) {
    if (!(await prisma.user.count({ where: { active: true, role: "admin" } })))
      throw new Error("An administrator is required");
    return;
  }
  const { email, password } = settings;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return;
  try {
    await prisma.user.create({
      data: { email, name: "Администратор", passwordHash: await hash(password, 12), role: "admin" },
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") return;
    throw error;
  }
}
