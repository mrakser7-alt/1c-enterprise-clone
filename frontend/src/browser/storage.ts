import initSqlJs, { type Database, type SqlJsStatic } from "sql.js";
import type { Sqlite } from "../../../backend/src/ledger/schema";
import { ApiError } from "../../../backend/src/ledger/model";

export type Company = { id: string; name: string; protected: boolean };
type RecordOnDisk = { company: Company; bytes: Uint8Array };
let connection: Promise<IDBDatabase> | undefined;
let engine: Promise<SqlJsStatic> | undefined;

function openStorage() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("pulse.erp.books", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("companies", { keyPath: "id" });
        request.result.createObjectStore("books");
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => {
          request.result.close();
          connection = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => reject(new Error("Браузер не открыл хранилище. Разрешите сохранение данных сайта"));
      request.onblocked = () => reject(new Error("Закройте остальные вкладки «Пульса» и повторите вход"));
    });
  }
  return connection;
}

export async function listCompanies(): Promise<Company[]> {
  const db = await openStorage();
  return new Promise((resolve, reject) => {
    const req = db.transaction("companies").objectStore("companies").getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error("Не удалось открыть список предприятий"));
  });
}

function sqlite() {
  if (!engine)
    engine =
      typeof window === "undefined"
        ? initSqlJs()
        : import("sql.js/dist/sql-wasm-browser.wasm?url").then(({ default: url }) =>
            initSqlJs({ locateFile: () => url }),
          );
  return engine;
}

function adapt(sql: Database): Sqlite {
  return {
    exec(query) {
      sql.exec(query);
    },
    prepare(query) {
      return {
        all(...values) {
          const statement = sql.prepare(query);
          try {
            statement.bind(values);
            const rows = [];
            while (statement.step()) rows.push(statement.getAsObject());
            return rows;
          } finally {
            statement.free();
          }
        },
        get(...values) {
          const statement = sql.prepare(query);
          try {
            statement.bind(values);
            return statement.step() ? statement.getAsObject() : undefined;
          } finally {
            statement.free();
          }
        },
        run(...values) {
          sql.run(query, values);
          return {
            changes: sql.getRowsModified(),
            lastInsertRowid: Number(sql.exec("SELECT last_insert_rowid()")[0].values[0][0]),
          };
        },
      };
    },
  };
}

// Read, change and persist in a single IndexedDB transaction. Independent tabs
// therefore never overwrite a sale with a copy of the previous balance.
export async function access<T>(
  target: string | Company,
  write: boolean,
  run: (db: Sqlite, company: Company, fresh: boolean) => T,
): Promise<T> {
  const [storage, SQL] = await Promise.all([openStorage(), sqlite()]);
  const key = typeof target === "string" ? target : target.id;
  return new Promise<T>((resolve, reject) => {
    const tx = storage.transaction(["books", "companies"], write ? "readwrite" : "readonly");
    const books = tx.objectStore("books");
    const req = books.get(key);
    let result: T;
    let failure: unknown;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () =>
      reject(failure ?? new ApiError(507, "Браузер не сохранил данные. Проверьте свободное место и повторите"));
    req.onsuccess = () => {
      let sql: Database | undefined;
      try {
        const saved = req.result as RecordOnDisk | undefined;
        const company = saved?.company ?? (typeof target === "string" ? null : target);
        if (!company) throw new ApiError(404, "Предприятие не найдено в этом браузере");
        sql = new SQL.Database(saved?.bytes);
        sql.run("PRAGMA foreign_keys=ON");
        result = run(adapt(sql), company, !saved);
        if (result instanceof Promise) throw new Error("Нельзя прерывать транзакцию базы данных");
        if (write) {
          const bytes = sql.export();
          books.put({ bytes, company }, key);
          tx.objectStore("companies").put(company);
        }
      } catch (error) {
        failure = error;
        tx.abort();
      } finally {
        sql?.close();
      }
    };
  });
}
