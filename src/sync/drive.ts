// Minimal Google Drive v3 REST client + Google Identity Services token handling.
// Uses the `drive.file` scope: Rembry can only see files it created itself.

import { GOOGLE_CLIENT_ID } from '../config';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_KEY = 'rembry.driveToken';
const CLIENT_KEY = 'rembry.googleClientId';

export const FOLDER_NAME = 'Rembry';
export const DATA_FILE = 'rembry-data.json';

interface StoredToken {
  token: string;
  expiresAt: number;
}

declare global {
  interface Window {
    google?: any;
  }
}

export class AuthRequiredError extends Error {
  constructor() {
    super('Google Drive sign-in needed');
  }
}

export function getClientId(): string {
  return localStorage.getItem(CLIENT_KEY) || builtInClientId();
}

/** The client ID this build ships with, if any. */
export function builtInClientId(): string {
  return GOOGLE_CLIENT_ID || import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
}

export function setClientId(id: string) {
  if (id) localStorage.setItem(CLIENT_KEY, id.trim());
  else localStorage.removeItem(CLIENT_KEY);
}

function readToken(): StoredToken | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null') as StoredToken | null;
    return t && t.expiresAt > Date.now() + 30_000 ? t : null;
  } catch {
    return null;
  }
}

export function hasValidToken() {
  return !!readToken();
}

export function clearToken() {
  const t = readToken();
  localStorage.removeItem(TOKEN_KEY);
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.token, () => {});
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoading = null;
        reject(new Error('Could not load Google sign-in (are you offline?)'));
      };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

/** Opens Google's consent popup. Must be called from a user gesture (click/tap). */
export async function signIn(): Promise<void> {
  const clientId = getClientId();
  if (!clientId) throw new Error('Add your Google OAuth client ID in Settings first.');
  await loadGis();
  await new Promise<void>((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        const stored: StoredToken = { token: resp.access_token, expiresAt: Date.now() + Number(resp.expires_in) * 1000 };
        localStorage.setItem(TOKEN_KEY, JSON.stringify(stored));
        resolve();
      },
      error_callback: (err: any) => reject(new Error(err?.message || err?.type || 'Sign-in cancelled')),
    });
    client.requestAccessToken({ prompt: localStorage.getItem('rembry.driveConsented') ? '' : 'consent' });
  });
  localStorage.setItem('rembry.driveConsented', '1');
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const t = readToken();
  if (!t) throw new AuthRequiredError();
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${t.token}` } });
  if (res.status === 401) {
    localStorage.removeItem(TOKEN_KEY);
    throw new AuthRequiredError();
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const j = await res.json();
      msg = j.error?.message || msg;
    } catch {
      /* ignore */
    }
    throw new Error(`Google Drive: ${msg}`);
  }
  return res;
}

export interface DriveFile {
  id: string;
  name: string;
  modifiedTime?: string;
  md5Checksum?: string;
  version?: string;
}

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export async function findFile(name: string, parentId: string | null, folder = false): Promise<DriveFile | null> {
  const parts = [`name='${q(name)}'`, 'trashed=false'];
  if (parentId) parts.push(`'${parentId}' in parents`);
  if (folder) parts.push(`mimeType='application/vnd.google-apps.folder'`);
  const url = `${API}/files?q=${encodeURIComponent(parts.join(' and '))}&fields=files(id,name,modifiedTime,md5Checksum,version)&spaces=drive&orderBy=createdTime`;
  const res = await call(url);
  const j = await res.json();
  return j.files?.[0] ?? null;
}

export async function getMetadata(id: string): Promise<DriveFile> {
  const res = await call(`${API}/files/${id}?fields=id,name,modifiedTime,md5Checksum,version,trashed`);
  return res.json();
}

export async function createFolder(name: string, parentId?: string): Promise<DriveFile> {
  const res = await call(`${API}/files?fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', ...(parentId ? { parents: [parentId] } : {}) }),
  });
  return res.json();
}

export async function ensureFolder(name: string, parentId?: string): Promise<string> {
  const found = await findFile(name, parentId ?? null, true);
  if (found) return found.id;
  return (await createFolder(name, parentId)).id;
}

function multipart(meta: object, body: Blob, mime: string) {
  const boundary = 'rembry' + Math.random().toString(36).slice(2);
  const blob = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
      `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
      body,
      `\r\n--${boundary}--`,
    ],
  );
  return { blob, type: `multipart/related; boundary=${boundary}` };
}

/** Multipart uploads are limited to 5 MB; larger files (e.g. PDF manuals) use a resumable session. */
const MULTIPART_LIMIT = 4 * 1024 * 1024;

async function uploadResumable(name: string, parentId: string, body: Blob, mime: string): Promise<DriveFile> {
  const start = await call(`${UPLOAD}/files?uploadType=resumable&fields=id,name,modifiedTime,md5Checksum,version`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(body.size) },
    body: JSON.stringify({ name, parents: [parentId], mimeType: mime }),
  });
  const session = start.headers.get('Location');
  if (!session) throw new Error('Google Drive: no upload session returned');
  const res = await fetch(session, { method: 'PUT', headers: { 'Content-Type': mime }, body });
  if (!res.ok) throw new Error(`Google Drive upload failed: ${res.status}`);
  return res.json();
}

export async function uploadNew(name: string, parentId: string, body: Blob, mime: string): Promise<DriveFile> {
  if (body.size > MULTIPART_LIMIT) {
    try {
      return await uploadResumable(name, parentId, body, mime);
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      console.warn('Resumable upload failed; trying a single request', e);
    }
  }
  const { blob, type } = multipart({ name, parents: [parentId], mimeType: mime }, body, mime);
  const res = await call(`${UPLOAD}/files?uploadType=multipart&fields=id,name,modifiedTime,md5Checksum,version`, {
    method: 'POST',
    headers: { 'Content-Type': type },
    body: blob,
  });
  return res.json();
}

export async function updateContent(id: string, body: Blob, mime: string): Promise<DriveFile> {
  const res = await call(`${UPLOAD}/files/${id}?uploadType=media&fields=id,name,modifiedTime,md5Checksum,version`, {
    method: 'PATCH',
    headers: { 'Content-Type': mime },
    body,
  });
  return res.json();
}

export async function download(id: string): Promise<Blob> {
  const res = await call(`${API}/files/${id}?alt=media`);
  return res.blob();
}

export async function listFiles(parentId: string, nameContains: string): Promise<DriveFile[]> {
  const query = `'${parentId}' in parents and trashed=false and name contains '${q(nameContains)}'`;
  const res = await call(`${API}/files?q=${encodeURIComponent(query)}&fields=files(id,name,modifiedTime)&orderBy=name&pageSize=200`);
  return (await res.json()).files ?? [];
}

export async function trash(id: string) {
  await call(`${API}/files/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}

export const driveViewUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`;
