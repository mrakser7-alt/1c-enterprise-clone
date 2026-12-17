export function createReader(apiUrl: string, apiEmail: string | undefined, apiPassword: string | undefined) {
  if (!apiEmail || !apiPassword || apiPassword.startsWith("replace_with_"))
    throw new Error("BOT_API_EMAIL and BOT_API_PASSWORD are required");
  if (!/^https?:\/\//.test(apiUrl)) throw new Error("API_URL must be an HTTP(S) URL");
  const address = new URL(apiUrl);
  if (address.username || address.password || address.search || address.hash)
    throw new Error("Specify a clean API endpoint");
  const apiHost = address.hostname;
  if (new URL(apiUrl).protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(apiHost)) {
    throw new Error("API_URL must use HTTPS outside localhost");
  }

  type ApiToken = { token: string; expiresAt: number };
  let apiToken: ApiToken | undefined;
  let loginInProgress: Promise<string> | undefined;

  async function login(): Promise<string> {
    if (apiToken && apiToken.expiresAt > Date.now() + 60_000) return apiToken.token;
    if (!loginInProgress) {
      loginInProgress = (async () => {
        const response = await fetch(`${apiUrl}/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: apiEmail, password: apiPassword }),
          redirect: "error",
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) throw new Error("API login failed");
        const result = (await response.json()) as { token?: unknown; scope?: string };
        if (typeof result.token !== "string" || !result.token) throw new Error("API login response is invalid");
        if (result.scope !== "telegram:read")
          throw new Error("The API account must have Telegram read-only access");
        apiToken = { token: result.token, expiresAt: Date.now() + 7 * 60 * 60 * 1000 };
        return result.token;
      })().finally(() => {
        loginInProgress = undefined;
      });
    }
    return loginInProgress;
  }

  async function apiGet<T>(path: string): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await login();
      const response = await fetch(`${apiUrl}${path}`, {
        headers: { authorization: `Bearer ${bearer}` },
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (response.status === 401 && attempt === 0) {
        apiToken = undefined;
        continue;
      }
      if (!response.ok) throw new Error(`API request failed (${response.status})`);
      return (await response.json()) as T;
    }
    throw new Error("API authorization failed");
  }

  return apiGet;
}
