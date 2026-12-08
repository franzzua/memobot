import type {ServerResponse} from "node:http";
import {randomBytes, timingSafeEqual} from "node:crypto";
import process from "node:process";
import {addPage} from "./page";

// Public "add words" link, made for other services (e.g. a reading app where the user taps
// words) and for people:
//   GET  /add/<token>   a small form
//   POST /add/<token>   JSON, one of
//                         {words: [{word, details}, ...]}   - for apps
//                         {word, details}                   - one word
//                         {list: "word — meaning\n..."}     - pasted text (the form)
// The answer is {added: [{word, number}], duplicates: [{word, number}], skipped: [{input, reason}]}.
// Words already in the chat's list come back as duplicates, so a repeated tap is harmless.
// The token is the only credential: anyone with the link can add words (not read or delete
// them), CORS is open so browser apps can call it, and /link reset replaces the token.
//
// Admin: POST /add/chat/<chatId> with "Authorization: Bearer <ADD_ADMIN_TOKEN>" and the same
// JSON adds words to any chat. Unset ADD_ADMIN_TOKEN turns this off.
export const ADD_PATH = '/add';
export const MAX_WORD = 100;
export const MAX_DETAILS = 1000;
export const MAX_LIST = 100;

export type AddDeps = {
    /** Chat id that owns this token, or null. */
    chatByToken(token: string): Promise<string | null>;
    /** The chat's current words, lower-cased as stored, with their numbers. */
    existing(chatId: string): Promise<Map<string, number>>;
    /** Adds the entry to the chat's list and returns its number. */
    add(chatId: string, word: string, details: string): Promise<number>;
    /** Tells the chat words arrived through the link. Failures are ignored. */
    notify(chatId: string, html: string): Promise<unknown>;
    /** Whether a chat with this id exists (admin route). */
    chatExists(chatId: string): Promise<boolean>;
    /** Bearer token for the admin route; empty or missing disables it. */
    adminToken?: string;
};
type Req = { path: string; method: string; body?: any; headers?: Record<string, string | string[] | undefined> };
type Entry = { word: string; details: string };
type Skipped = { input: string; reason: string };

export const newAddToken = () => randomBytes(18).toString('base64url');
export const addUrl = (token: string) => `${process.env.PUBLIC_URL}${ADD_PATH}/${token}`;

export function isAddRequest(path: string) {
    return path.startsWith(ADD_PATH + '/');
}

const escapeHtml = (s: string) => s.replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]!));

const CORS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
};

const ADMIN_PREFIX = 'chat/';

function isAdmin(req: Req, expected: string | undefined): boolean {
    if (!expected) return false;
    const header = req.headers?.authorization ?? req.headers?.Authorization;
    const given = Array.isArray(header) ? header[0] : header;
    const m = given?.match(/^Bearer\s+(.+)$/i);
    if (!m) return false;
    const a = Buffer.from(m[1].trim()), b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleAddRequest(req: Req, res: ServerResponse, deps: AddDeps): Promise<void> {
    const token = req.path.split('?')[0].slice(ADD_PATH.length + 1).replace(/\/$/, '');
    const method = req.method.toUpperCase();
    try {
        for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
        if (method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        let chatId: string | null;
        let via: string;
        if (token.startsWith(ADMIN_PREFIX)) {
            if (method !== 'POST') return sendJson(res, {error: 'Not found'}, 404);
            if (!isAdmin(req, deps.adminToken)) return sendJson(res, {error: 'Unauthorized'}, 401);
            const id = decodeURIComponent(token.slice(ADMIN_PREFIX.length));
            if (!id || !await deps.chatExists(id)) return sendJson(res, {error: 'No such chat.'}, 404);
            chatId = id;
            via = 'to your list';
        } else {
            chatId = /^[A-Za-z0-9_-]{16,64}$/.test(token) ? await deps.chatByToken(token) : null;
            via = 'via your link';
            if (method === 'GET') {
                return send(res, chatId ? 200 : 404, 'text/html; charset=utf-8', addPage(!!chatId));
            }
            if (method !== 'POST') return sendJson(res, {error: 'Not found'}, 404);
            if (!chatId) return sendJson(res, {error: 'This link is no longer valid.'}, 404);
        }

        const body = parseBody(req.body);
        let entries: Entry[], skipped: Skipped[];
        if (Array.isArray(body.words)) {
            ({entries, skipped} = parseWords(body.words));
        } else if (body.list !== undefined) {
            ({entries, skipped} = parseList(String(body.list)));
        } else {
            const entry = checkEntry(String(body.word ?? ''), String(body.details ?? ''));
            if (typeof entry === 'string') return sendJson(res, {error: entry}, 400);
            entries = [entry];
            skipped = [];
        }
        if (entries.length > MAX_LIST)
            return sendJson(res, {error: `Up to ${MAX_LIST} words at a time — this request has ${entries.length}.`}, 400);
        if (!entries.length)
            return sendJson(res, {error: 'No words found. Each word needs a meaning.', skipped}, 400);
        return sendJson(res, {...await addEntries(chatId, entries, deps, via), skipped});
    } catch (err) {
        console.error('add link error:', err);
        if (!res.headersSent) sendJson(res, {error: 'Something went wrong. Try again.'}, 500);
    }
}

/** Trims and validates one entry, then HTML-escapes it: stored entries are later sent as
 *  Telegram HTML, so text from strangers must not carry markup. Returns an error message
 *  instead when the entry is unusable. */
function checkEntry(word: string, details: string): Entry | string {
    word = word.trim().replace(/\s+/g, ' ');
    details = details.trim();
    if (!word) return 'no word';
    if (!details) return 'no meaning — every word needs one';
    if (word.length > MAX_WORD || details.length > MAX_DETAILS)
        return `too long — keep the word under ${MAX_WORD} and the meaning under ${MAX_DETAILS} characters`;
    return {word: escapeHtml(word), details: escapeHtml(details)};
}

export function parseWords(words: unknown[]): { entries: Entry[]; skipped: Skipped[] } {
    const entries: Entry[] = [];
    const skipped: Skipped[] = [];
    for (const w of words) {
        const o = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
        const word = typeof o.word === 'string' ? o.word : '';
        const entry = checkEntry(word, typeof o.details === 'string' ? o.details : '');
        if (typeof entry === 'string') skipped.push({input: word.trim(), reason: entry});
        else entries.push(entry);
    }
    return {entries, skipped};
}

// "word — meaning" per line; the first tab, dash with spaces around it, en/em dash, colon
// or equals sign splits the word from its meaning ("well-known - famous" keeps its hyphen).
const SEPARATOR = /\t|\s+-\s+|\s*[—–:=]\s*/;

export function parseList(text: string): { entries: Entry[]; skipped: Skipped[] } {
    const entries: Entry[] = [];
    const skipped: Skipped[] = [];
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim().replace(/^(\d+[.)]|[-*•])\s+/, '');
        if (!line) continue;
        const m = SEPARATOR.exec(line);
        if (!m) {
            skipped.push({input: line, reason: 'no meaning — write it as "word — meaning"'});
            continue;
        }
        const entry = checkEntry(line.slice(0, m.index), line.slice(m.index + m[0].length));
        if (typeof entry === 'string') skipped.push({input: line, reason: entry});
        else entries.push(entry);
    }
    return {entries, skipped};
}

async function addEntries(chatId: string, entries: Entry[], deps: AddDeps, via: string) {
    const known = await deps.existing(chatId);
    const added: { word: string; number: number; details: string }[] = [];
    const duplicates: { word: string; number: number }[] = [];
    for (const e of entries) {
        const key = e.word.toLowerCase();
        const have = known.get(key);
        const word = unescape(e.word);
        if (have !== undefined) {
            duplicates.push({word, number: have});
            continue;
        }
        const number = await deps.add(chatId, e.word, e.details);
        known.set(key, number);
        added.push({word, number, details: e.details});
    }
    if (added.length) {
        const first = added[0].number, last = added.at(-1)!.number;
        const html = added.length === 1
            ? `➕ Added ${via}: <b>${escapeHtml(added[0].word)}</b> (#${first})\n${added[0].details}`
            : `➕ Added ${added.length} words ${via} (#${first}–${last}): ` +
              added.slice(0, 20).map(a => `<b>${escapeHtml(a.word)}</b>`).join(', ') +
              (added.length > 20 ? ` and ${added.length - 20} more` : '');
        await deps.notify(chatId, html).catch(err => console.error('add link notify failed:', err));
    }
    return {added: added.map(({word, number}) => ({word, number})), duplicates};
}

const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function parseBody(body: any): any {
    if (typeof body !== 'string') return body ?? {};
    try {
        return JSON.parse(body);
    } catch {
        return {};
    }
}

function send(res: ServerResponse, status: number, type: string, body: string) {
    res.writeHead(status, {'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store'});
    res.end(body);
}

function sendJson(res: ServerResponse, data: any, status = 200) {
    send(res, status, 'application/json', JSON.stringify(data));
}
