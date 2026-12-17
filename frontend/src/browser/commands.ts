import { hash } from "bcryptjs";
import { asApiError, execute, parseOperation, type Input } from "../../../backend/src/ledger/contract";
import { ApiError, type User } from "../../../backend/src/ledger/model";
import { sqliteHandlers } from "../../../backend/src/ledger/sqlite";
import { digest, identify, type LocalSession } from "./accounts";
import { access } from "./storage";

export async function readLocal<T>(
  session: LocalSession,
  read: (get: (path: string) => unknown, user: User) => T,
) {
  const fingerprint = await digest(session.token);
  return access(session.company.id, false, (db) => {
    const actor = identify(db, fingerprint);
    const handlers = sqliteHandlers(db);
    const get = (path: string) => {
      const [route, query] = path.split("?");
      const command = parseOperation("GET", route, actor.role, Object.fromEntries(new URLSearchParams(query)));
      return execute(handlers, command, actor);
    };
    return read(get, actor);
  }).catch((error) => {
    throw asApiError(error);
  });
}

export async function changeLocal(session: LocalSession, method: string, path: string, body?: unknown) {
  const fingerprint = await digest(session.token);
  const command = parseOperation(method, path, session.user.role, body);
  const passwordHash =
    command.key === "POST /auth/users"
      ? await hash((command.input as Input<"POST /auth/users">).password, 12)
      : undefined;
  return access(session.company.id, true, (db, company) => {
    const actor = identify(db, fingerprint);
    if (!company.protected && command.key === "POST /auth/users")
      throw new ApiError(403, "Сначала настройте вход администратора");
    const result = execute(sqliteHandlers(db), command, actor, passwordHash);
    if (command.key === "PATCH /auth/users/:id")
      db.prepare("DELETE FROM browser_sessions WHERE user_id=?").run(command.id);
    return result;
  }).catch((error) => {
    throw asApiError(error);
  });
}
