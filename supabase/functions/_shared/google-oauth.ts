// The owner's consent to Google (OAuth), for what a service account cannot do: Google Photos (photos.ts) and Google Drive
// (drive.ts). Each asks for its own access and keeps its own refresh token, in private.config.
export type OAuthClient = { clientId: string; clientSecret: string };

// (without include_granted_scopes: a token for the photos must not also open the Drive)
export function consentUrl(client: OAuthClient, redirectUri: string, state: string, scopes: string[]): string {
  const q = new URLSearchParams({
    client_id: client.clientId, redirect_uri: redirectUri, response_type: "code", scope: scopes.join(" "),
    access_type: "offline", prompt: "consent", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function token(params: Record<string, string>): Promise<Record<string, string>> {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams(params) });
  const data = await r.json().catch(() => ({}));
  // invalid_grant: the consent was withdrawn or has expired
  if (!r.ok) throw Object.assign(new Error(`Google (${r.status}) : ${data.error_description || data.error || "connexion refusée"}`), { revoked: data.error === "invalid_grant" });
  return data;
}
// The consent's code, exchanged for the lasting refresh token, with what was really granted (a box can be left unticked)
export async function exchangeCode(client: OAuthClient, redirectUri: string, code: string): Promise<{ refreshToken: string; scopes: string[] }> {
  const data = await token({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: client.clientId, client_secret: client.clientSecret });
  if (!data.refresh_token) throw new Error("Google n'a pas donné d'accès durable : recommencer depuis Réglages.");
  return { refreshToken: data.refresh_token, scopes: (data.scope || "").split(" ") };
}
// A short-lived access token, asked for once per client
export function accessToken(client: OAuthClient, refreshToken: string): () => Promise<string> {
  let access: Promise<string> | null = null;
  return () => (access ??= token({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: client.clientId, client_secret: client.clientSecret })
    .then((d) => d.access_token));
}
