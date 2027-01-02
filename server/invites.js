// Invites: the only way to get an account. There is no open sign-up.
//
// Everyone with an account can invite (page "Einladen", functions/api/invites.js), always as a member and with at most
// OPEN_INVITES open links. The admin has no limit and can also invite to an existing profile or as admin (Settings → Access).
// No name is asked for: the new person names their profile when setting it up.
// The invite link carries a random token; only its SHA-256 hash is stored, so a copy of the database
// cannot be used to log in. A link works once and expires after INVITE_DAYS.
// Opening it lets the person create a passkey (Face ID, Touch ID …), see server/auth.js.
//
// An invite either creates a new user (user_id empty) or adds a passkey to an existing one
// (a new device, or a lost passkey): then user_id names that user.

import { makeId } from "../public/js/data/profiles.js";

export const INVITE_DAYS = 7;
export const DEVICE_MINUTES = 15;   // a link you make for your own new device (functions/api/device.js)
export const OPEN_INVITES = 3;      // open links per person, so the number of profiles (engine time, database reads) grows slowly
export const ROLES = ["admin", "member"];

const DAY = 24 * 60 * 60 * 1000;

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashToken(token) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(token))));
}

export function newToken() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

const cleanText = (value, max) => String(value || "").trim().slice(0, max);

// → { token, expires } (the token is shown once and never stored)
// minutes: a shorter life (a link for your own new device, DEVICE_MINUTES); without it INVITE_DAYS
export async function createInvite(db, { name = "", email = "", profile = "", role = "member", userId = "", createdBy = "", minutes = 0, now = Date.now() } = {}) {
  if (!ROLES.includes(role)) throw new Error("Unknown role");
  if (profile && !/^[a-z0-9-]{1,60}$/.test(profile)) throw new Error("Invalid profile");
  const token = newToken();
  const expires = now + (minutes > 0 ? minutes * 60_000 : INVITE_DAYS * DAY);
  await db.prepare(`INSERT INTO invites (token_hash, user_id, name, email, profile, role, created_by, created_at, expires_at, used_at)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0)`)
    .bind(await hashToken(token), cleanText(userId, 100), cleanText(name, 80), cleanText(email, 200).toLowerCase(), profile, role,
      cleanText(createdBy, 100), now, expires)
    .run();
  return { token, expires };
}

// A valid (unused, not expired) invite, or null
export async function findInvite(db, token, now = Date.now()) {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  return db.prepare("SELECT * FROM invites WHERE token_hash = ?1 AND used_at = 0 AND expires_at > ?2")
    .bind(await hashToken(token), now).first();
}

// Marks the invite as used. Only one caller can win: true for that one, false for everyone else.
export async function useInvite(db, token, now = Date.now()) {
  const result = await db.prepare("UPDATE invites SET used_at = ?2 WHERE token_hash = ?1 AND used_at = 0 AND expires_at > ?2")
    .bind(await hashToken(token), now).run();
  return Number(((result || {}).meta || {}).changes || 0) === 1;
}

// Open invites for the admin page (no tokens: they are not stored)
export async function openInvites(db, now = Date.now()) {
  const { results } = await db.prepare(`SELECT token_hash AS id, user_id, name, email, profile, role, created_by, created_at, expires_at
                                        FROM invites WHERE used_at = 0 AND expires_at > ?1 ORDER BY created_at DESC`).bind(now).all();
  return (results || []).map((r) => ({ ...r, id: r.id.slice(0, 16) }));
}

// createdBy: only an invite of this person ('' = any, for the admin)
export async function cancelInvite(db, idPrefix, createdBy = "") {
  if (!/^[0-9a-f]{16}$/.test(String(idPrefix))) return false;
  const result = await db.prepare(`DELETE FROM invites WHERE substr(token_hash, 1, 16) = ?1 AND used_at = 0 AND (?2 = '' OR created_by = ?2)`)
    .bind(idPrefix, createdBy).run();
  return Number(((result || {}).meta || {}).changes || 0) > 0;
}

// The open invites someone made for new people (not the links for their own devices), newest first
export async function ownInvites(db, userId, now = Date.now()) {
  const { results } = await db.prepare(`SELECT token_hash, created_at, expires_at FROM invites
                                        WHERE created_by = ?1 AND user_id = '' AND used_at = 0 AND expires_at > ?2 ORDER BY created_at DESC`)
    .bind(userId, now).all();
  return (results || []).map((r) => ({ id: r.token_hash.slice(0, 16), created_at: r.created_at, expires_at: r.expires_at }));
}

// Who invited the account with this profile → { id, name, profile } or null (the first account, or the inviter is gone)
export async function inviterOf(db, profile) {
  if (!profile) return null;
  return db.prepare(`SELECT u.id, u.name, u.profile FROM invites i JOIN "user" u ON u.id = i.created_by
                     WHERE i.profile = ?1 AND i.user_id = '' AND i.used_at > 0 ORDER BY i.used_at DESC LIMIT 1`).bind(profile).first();
}

// A new person gets a profile id of their own with the invite; name and books follow when they set it up
export function newProfileId() {
  return makeId("", [], toHex(crypto.getRandomValues(new Uint8Array(4))));
}

export function inviteLink(env, request, token) {
  return `${String(env.APP_URL || new URL(request.url).origin).replace(/\/$/, "")}/invite.html#${token}`;
}
