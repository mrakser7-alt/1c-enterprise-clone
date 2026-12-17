import "reflect-metadata";
import {
  All,
  Catch,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Module,
  Post,
  Req,
  Res,
  UseGuards,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import express, { type Request, type Response } from "express";
import { hash } from "bcryptjs";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";
import { bootstrapPostgresAdmin, prisma } from "./prisma.js";
import { login, SessionGuard, type Authenticated } from "./auth.js";
import { checkReaderAccess, forTelegram, isTelegramReader } from "./telegram.js";
import { postgresHandlers } from "./postgres.js";
import { sqliteHandlers } from "./ledger/sqlite.js";
import { asApiError, execute, parseOperation, type Input } from "./ledger/contract.js";

const handlers = prisma ? postgresHandlers(prisma) : sqliteHandlers(db);

@Controller("api")
class AccountController {
  @Get("health")
  async health(@Res() res: Response) {
    try {
      if (prisma) await prisma.$queryRaw`SELECT 1`;
      else db.prepare("SELECT 1").get();
      res.json({ status: "ok", service: "enterprise-api", database: prisma ? "postgresql" : "sqlite" });
    } catch {
      res.status(503).json({ status: "error", service: "enterprise-api", database: "unavailable" });
    }
  }

  @Post("auth/login")
  @HttpCode(200)
  signIn(@Req() req: Request) {
    return login(req.body, req.ip ?? "local");
  }

  @Get("auth/me")
  @UseGuards(SessionGuard)
  profile(@Req() { actor }: Authenticated) {
    return { userId: actor.id, name: actor.name, email: actor.email, role: actor.role };
  }
}

// The ledger owns the list of permitted methods, routes, roles and payloads.
// There is no separate route table for each database or client.
@Controller("api")
@UseGuards(SessionGuard)
class LedgerController {
  @All("*operation")
  async handle(@Req() req: Authenticated, @Res() res: Response) {
    const { actor, method } = req;
    const path = req.path.slice("/api".length);
    const reader = isTelegramReader(actor.email);
    if (reader) checkReaderAccess(method, path);
    const command = parseOperation(method, path, actor.role, method === "GET" ? req.query : req.body);
    const passwordHash =
      command.key === "POST /auth/users"
        ? await hash((command.input as Input<"POST /auth/users">).password, 12)
        : undefined;
    const result = await execute(handlers, command, actor, passwordHash);
    if (command.status === 204) res.status(204).end();
    else res.status(command.status).json(reader ? forTelegram(command.key, result) : result);
  }
}

@Catch()
class ResponseErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const parserError = error as { type?: string };
    const status = error instanceof HttpException ? error.getStatus() : undefined;
    if (parserError?.type === "entity.parse.failed" || status === 400)
      return res.status(400).json({ error: "Некорректный JSON в запросе" });
    if (parserError?.type === "entity.too.large" || status === 413)
      return res.status(413).json({ error: "Размер запроса превышает допустимый предел" });
    if (status === 404) return res.status(404).json({ error: "Маршрут не найден" });
    const err = asApiError(error);
    if (err.status === 500)
      console.error("ERP operation failed", error instanceof Error ? error.name : "UnknownError");
    res.status(err.status).json({ error: err.message });
  }
}

@Module({ controllers: [AccountController, LedgerController], providers: [SessionGuard] })
class AppModule {}

async function start() {
  const port = Number(process.env.PORT ?? 4000);
  await bootstrapPostgresAdmin();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: ["error", "warn"],
  });
  app.disable("x-powered-by");
  const origins = process.env.CORS_ORIGINS?.split(",")
    .map((o) => o.trim())
    .filter(Boolean) ?? ["https://mrakser7-alt.github.io", "http://127.0.0.1:5173", "http://localhost:5173"];
  app.enableCors({
    origin: origins,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"],
  });
  app.use(
    "/api",
    (_req: Request, res: Response, next: () => void) => {
      res.setHeader("Cache-Control", "no-store");
      next();
    },
    express.json({ limit: "1mb" }),
  );
  app.useGlobalFilters(new ResponseErrors());
  app.useStaticAssets(fileURLToPath(new URL("../../frontend/dist/", import.meta.url)));
  await app.listen(port, process.env.HOST ?? "127.0.0.1");
  console.log(`Пульс · http://localhost:${port}`);
}

void start().catch((error) => {
  console.error("Не удалось запустить API", error instanceof Error ? error.name : "UnknownError");
  process.exitCode = 1;
});
