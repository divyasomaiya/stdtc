/**
 * DTC-SilverTouch V1.2 — Google Drive Integration & Token Encryption Helpers
 * Uses Web Crypto AES-GCM for encrypting OAuth refresh tokens at rest in D1.
 * Least-privilege scope: https://www.googleapis.com/auth/drive.file
 */

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function importAesKey(secretString) {
  const enc = new TextEncoder().encode(secretString);
  const hash = await crypto.subtle.digest("SHA-256", enc);
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptRefreshToken(plaintext, secretString) {
  const key = await importAesKey(secretString);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(plaintext);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
  return {
    encrypted_refresh_token: bytesToBase64(cipher),
    iv_b64: bytesToBase64(iv),
  };
}

export async function decryptRefreshToken(encryptedB64, ivB64, secretString) {
  const key = await importAesKey(secretString);
  const iv = base64ToBytes(ivB64);
  const cipher = base64ToBytes(encryptedB64);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

export function buildGoogleAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function refreshAccessToken({ clientId, clientSecret, refreshToken }, fetchImpl = fetch) {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google token refresh failed (${res.status}): ${errText}`);
  }
  return res.json();
}

export async function uploadJsonBackupToDrive(
  { accessToken, fileName, jsonContent, parentFolderId },
  fetchImpl = fetch
) {
  const boundary = "dtcst_boundary_v12";
  const metadata = {
    name: fileName,
    mimeType: "application/json",
    ...(parentFolderId ? { parents: [parentFolderId] } : {}),
  };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    JSON.stringify(metadata) +
    `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
    jsonContent +
    `\r\n--${boundary}--`;

  const res = await fetchImpl(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );
  if (!res.ok) {
    throw new Error(`Drive backup upload failed (${res.status})`);
  }
  return res.json();
}

export function selectFilesToPrune(files, maxKeep = 30) {
  const sorted = [...files].sort((a, b) =>
    String(b.modifiedTime || "").localeCompare(String(a.modifiedTime || ""))
  );
  return sorted.slice(maxKeep);
}
