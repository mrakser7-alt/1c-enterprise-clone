import { type CanActivate, type ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { compare } from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./db.js";
import { prisma } from "./prisma.js";
import { loginSchema } from "./ledger/contract.js";
import { ApiError, type User } from "./ledger/model.js";
import { isTelegramReader, telegramScope } from "./telegram.js";

const secret = process.env.JWT_SECRET;
if (!secret || secret.trim().length < 32 || secret.startsWith("replace_with_"))
  throw new Error("Set a unique JWT_SECRET of at least 32 characters");
const key = new TextEncoder().encode(secret);
const issuer = "pulse-erp";
const maxFailures = 12;
const failures = new Map<string, { count: number; until: number }>();

export type Authenticated = Request & { actor: User };
type Account = User & { authVersion: number };

export async function login(body: unknown, ip: string) {
  const { email, password } = loginSchema.parse(body);
  const bucket = ip + "|" + email;
  const now = Date.now();
  const recent = failures.get(bucket);
  if (recent && recent.until > now && recent.count >= maxFailures)
    throw new ApiError(429, "Слишком много попыток. Попробуйте через минуту");
  const account = prisma
    ? await prisma.user.findFirst({ where: { email, active: true } })
    : (db
        .prepare(
          "SELECT id,email,name,password_hash AS passwordHash,role,auth_version AS authVersion FROM users WHERE email=? AND active=1",
        )
        .get(email) as (Account & { passwordHash: string }) | undefined);
  if (!account || !(await compare(password, account.passwordHash))) {
    if (failures.size >= 3000) {
      for (const [id, entry] of failures) if (entry.until <= now) failures.delete(id);
      if (failures.size >= 3000) failures.delete(failures.keys().next().value!);
    }
    const last = failures.get(bucket);
    if (last && last.until > now) last.count++;
    else failures.set(bucket, { count: 1, until: now + 60_000 });
    throw new ApiError(401, "Неверный email или пароль");
  }
  failures.delete(bucket);
  const { id, name, role, authVersion } = account;
  const reader = isTelegramReader(email);
  if (reader && role !== "manager") throw new ApiError(403, "Для бота нужна отдельная учётная запись менеджера");
  const scope = reader ? telegramScope : "workspace";
  const token = await new SignJWT({ email, role, version: authVersion, scope })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(id))
    .setIssuedAt()
    .setIssuer(issuer)
    .setExpirationTime("8h")
    .sign(key);
  return { token, user: { id, name, email, role }, scope };
}

@Injectable()
export class SessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Authenticated>();
    const auth = req.header("authorization");
    if (!auth?.startsWith("Bearer ")) throw new ApiError(401, "Требуется авторизация");
    const { payload } = await jwtVerify(auth.slice(7), key, {
      algorithms: ["HS256"],
      issuer,
      requiredClaims: ["exp", "iat", "sub"],
    }).catch(() => {
      throw new ApiError(401, "Сессия истекла. Войдите снова");
    });
    const id = Number(payload.sub);
    if (!Number.isSafeInteger(id) || id < 1) throw new ApiError(401, "Недействительная сессия");
    const user = prisma
      ? await prisma.user.findFirst({
          where: { id, active: true },
          select: { id: true, email: true, name: true, role: true, authVersion: true },
        })
      : (db
          .prepare("SELECT id,email,name,role,auth_version AS authVersion FROM users WHERE id=? AND active=1")
          .get(id) as Account | undefined);
    if (
      !user ||
      user.role !== payload.role ||
      user.email.toLowerCase() !== payload.email ||
      user.authVersion !== payload.version ||
      payload.scope !== (isTelegramReader(user.email) ? telegramScope : "workspace")
    )
      throw new ApiError(401, "Права доступа изменились. Войдите снова");
    req.actor = { id, name: user.name, email: user.email, role: user.role };
    return true;
  }
}
