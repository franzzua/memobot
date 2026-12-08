import {describe, test} from "node:test";
import {expect} from "expect";
import {PassThrough} from "node:stream";
import {IncomingMessage, ServerResponse} from "node:http";
import {AddDeps, handleAddRequest, newAddToken, parseList} from "./api";

const TOKEN = newAddToken();
const ADMIN = "admin-secret-token";

function setup() {
    const added: { chatId: string; word: string; details: string }[] = [];
    const notes: string[] = [];
    const deps: AddDeps = {
        chatByToken: async t => t === TOKEN ? "chat-1" : null,
        existing: async () => new Map(added.map((a, i) => [a.word.toLowerCase(), i + 1])),
        add: async (chatId, word, details) => { added.push({chatId, word, details}); return added.length; },
        notify: async (_chat, html) => notes.push(html),
        chatExists: async id => id === "chat-1" || id === "-100 group",
        adminToken: ADMIN,
    };
    const setAdmin = (t: string | undefined) => { deps.adminToken = t; };
    async function call(path: string, method: string, body?: any, headers?: Record<string, string>): Promise<{ status: number; body: any; headers: Record<string, any> }> {
        const res = new ServerResponse(new IncomingMessage(new PassThrough() as any));
        const chunks: Buffer[] = [];
        const sink = new PassThrough();
        sink.on("data", c => chunks.push(c));
        res.assignSocket(sink as any);
        await handleAddRequest({path, method, body, headers}, res, deps);
        const raw = Buffer.concat(chunks).toString();
        const text = raw.slice(raw.indexOf("\r\n\r\n") + 4);
        return {status: res.statusCode, body: text.startsWith("{") ? JSON.parse(text) : text, headers: res.getHeaders()};
    }
    return {added, notes, call, setAdmin};
}

describe("add link", () => {
    test("serves the form for a valid token and 404 for others", async () => {
        const {call} = setup();
        const ok = await call(`/add/${TOKEN}`, "GET");
        expect(ok.status).toBe(200);
        expect(ok.body).toContain("<form");
        expect((await call(`/add/${newAddToken()}`, "GET")).status).toBe(404);
        expect((await call(`/add/x`, "GET")).status).toBe(404);
    });

    test("adds a word to the owning chat (html-escaped) and notifies it", async () => {
        const {call, added, notes} = setup();
        const res = await call(`/add/${TOKEN}`, "POST", JSON.stringify({word: "  bolster ", details: "to <b>support</b>"}));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({added: [{word: "bolster", number: 1}], duplicates: [], skipped: []});
        expect(added).toEqual([{chatId: "chat-1", word: "bolster", details: "to &lt;b&gt;support&lt;/b&gt;"}]);
        expect(notes[0]).toContain("&lt;b&gt;support&lt;/b&gt;");
    });

    test("rejects bad tokens and empty or oversized input", async () => {
        const {call, added} = setup();
        expect((await call(`/add/${newAddToken()}`, "POST", {word: "a", details: "b"})).status).toBe(404);
        expect((await call(`/add/${TOKEN}`, "POST", {word: "a"})).status).toBe(400);
        expect((await call(`/add/${TOKEN}`, "POST", {word: "a".repeat(101), details: "b"})).status).toBe(400);
        expect(added).toEqual([]);
    });

    test("parses a list: separators, bullets, hyphenated words and bad lines", () => {
        const {entries, skipped} = parseList([
            "bolster — to support",
            "1. refute: to prove wrong",
            "- well-known - famous",
            "adamant\tfirm",
            "",
            "no meaning here",
            "x = <i>y</i>",
        ].join("\n"));
        expect(entries).toEqual([
            {word: "bolster", details: "to support"},
            {word: "refute", details: "to prove wrong"},
            {word: "well-known", details: "famous"},
            {word: "adamant", details: "firm"},
            {word: "x", details: "&lt;i&gt;y&lt;/i&gt;"},
        ]);
        expect(skipped.map(s => s.input)).toEqual(["no meaning here"]);
    });

    test("adds a list in one request with a single notification", async () => {
        const {call, added, notes} = setup();
        const res = await call(`/add/${TOKEN}`, "POST", {list: "bolster — to support\nrefute: to prove wrong\noops"});
        expect(res.status).toBe(200);
        expect(res.body.added).toEqual([{word: "bolster", number: 1}, {word: "refute", number: 2}]);
        expect(res.body.skipped.map((s: any) => s.input)).toEqual(["oops"]);
        expect(added.map(a => a.word)).toEqual(["bolster", "refute"]);
        expect(notes).toHaveLength(1);
        expect(notes[0]).toContain("Added 2 words");
    });

    test("words array from an app: adds, skips words without a meaning, and dedupes", async () => {
        const {call, added, notes} = setup();
        await call(`/add/${TOKEN}`, "POST", {word: "Bolster", details: "to support"});
        const res = await call(`/add/${TOKEN}`, "POST", {words: [
            {word: "bolster", details: "again"},
            {word: "refute", details: "to prove wrong"},
            {word: "Refute", details: "same word twice in one batch"},
            {word: "adamant"},
            {word: "a < b", details: "math"},
            "junk",
        ]});
        expect(res.status).toBe(200);
        expect(res.body.added).toEqual([{word: "refute", number: 2}, {word: "a < b", number: 3}]);
        expect(res.body.duplicates).toEqual([{word: "bolster", number: 1}, {word: "Refute", number: 2}]);
        expect(res.body.skipped).toEqual([
            {input: "adamant", reason: expect.stringContaining("no meaning")},
            {input: "", reason: "no word"},
        ]);
        expect(added.map(a => a.word)).toEqual(["Bolster", "refute", "a &lt; b"]);
        expect(notes).toHaveLength(2);

        const repeat = await call(`/add/${TOKEN}`, "POST", {words: [{word: "refute", details: "x"}]});
        expect(repeat.body).toEqual({added: [], duplicates: [{word: "refute", number: 2}], skipped: []});
        expect(notes).toHaveLength(2);
    });

    test("answers the CORS preflight and sends CORS headers", async () => {
        const {call} = setup();
        const pre = await call(`/add/${TOKEN}`, "OPTIONS");
        expect(pre.status).toBe(204);
        expect(pre.headers["access-control-allow-origin"]).toBe("*");
        expect(pre.headers["access-control-allow-headers"]).toBe("Content-Type, Authorization");
        const post = await call(`/add/${TOKEN}`, "POST", {words: [{word: "w", details: "d"}]});
        expect(post.headers["access-control-allow-origin"]).toBe("*");
    });

    test("rejects empty and oversized lists without adding anything", async () => {
        const {call, added} = setup();
        expect((await call(`/add/${TOKEN}`, "POST", {list: "just words\nno meanings"})).status).toBe(400);
        const big = Array.from({length: 101}, (_, i) => `w${i} — m${i}`).join("\n");
        expect((await call(`/add/${TOKEN}`, "POST", {list: big})).status).toBe(400);
        expect((await call(`/add/${TOKEN}`, "POST", {words: []})).status).toBe(400);
        expect(added).toEqual([]);
    });

    test("admin token adds to any chat by id; wrong, missing or unset token is refused", async () => {
        const {call, added, notes, setAdmin} = setup();
        const auth = {authorization: `Bearer ${ADMIN}`};
        const words = {words: [{word: "bolster", details: "to support"}]};

        const ok = await call(`/add/chat/${encodeURIComponent("-100 group")}`, "POST", words, auth);
        expect(ok.status).toBe(200);
        expect(ok.body.added).toEqual([{word: "bolster", number: 1}]);
        expect(added[0].chatId).toBe("-100 group");
        expect(notes[0]).toContain("Added to your list");

        expect((await call(`/add/chat/chat-1`, "POST", words)).status).toBe(401);
        expect((await call(`/add/chat/chat-1`, "POST", words, {authorization: "Bearer nope"})).status).toBe(401);
        expect((await call(`/add/chat/nobody`, "POST", words, auth)).status).toBe(404);
        expect((await call(`/add/chat/chat-1`, "GET", undefined, auth)).status).toBe(404);
        setAdmin(undefined);
        expect((await call(`/add/chat/chat-1`, "POST", words, auth)).status).toBe(401);
        expect(added).toHaveLength(1);
    });
});
