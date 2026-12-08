import {resolve} from "@cmmn/core";
import {PrismaClient} from "../../prisma/client";

// Where a word's voice, image, example and quiz live. The admin page generates and serves
// them the same way for global dictionary words (Word) and for a chat's own words (memo
// messages, assets in ChatWordAsset); only this storage differs.

export type AssetText = {
    id: string;
    word: string;
    description: string | null;
    transcription: string | null;
    example: string | null;
    type: string | null;
    embedding: unknown;
};
export type AssetFields = Partial<{
    voice: Buffer;
    image: Buffer;
    transcription: string;
    example: string;
    satQuiz: { question: string; answers: string[]; correct: number };
    type: string;
}>;
export type WordAssetStore = {
    kind: 'global' | 'chat';
    text(id: string): Promise<AssetText | null>;
    blob(id: string, field: 'voice' | 'image'): Promise<Buffer | null>;
    set(id: string, data: AssetFields): Promise<void>;
};

export const globalWordAssets: WordAssetStore = {
    kind: 'global',
    text: id => resolve(PrismaClient).word.findUnique({
        where: {id},
        select: {id: true, word: true, description: true, transcription: true, example: true, type: true, embedding: true},
    }),
    async blob(id, field) {
        const row = await resolve(PrismaClient).word.findUnique({where: {id}, select: {[field]: true}}) as Record<string, Uint8Array | null> | null;
        return row?.[field] ? Buffer.from(row[field]!) : null;
    },
    async set(id, data) {
        await resolve(PrismaClient).word.update({where: {id}, data});
    },
};

// Entries from the add-words link are stored HTML-escaped (they are sent as Telegram HTML);
// speech, prompts and the flashcard need the plain text.
export const unescapeHtml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function chatWordAssets(chatId: string): WordAssetStore {
    const prisma = () => resolve(PrismaClient);
    const message = (id: string) => prisma().message.findFirst({
        where: {chatId, id, kind: 'memo', deleted: false},
        select: {content: true, details: true},
    });
    const key = (messageId: string) => ({chatId_messageId: {chatId, messageId}});
    return {
        kind: 'chat',
        async text(id) {
            const msg = await message(id);
            if (!msg) return null;
            const asset = await prisma().chatWordAsset.findUnique({
                where: key(id), select: {word: true, type: true, transcription: true, example: true},
            });
            const fresh = asset?.word === msg.content ? asset : null;
            return {
                id, word: unescapeHtml(msg.content), description: unescapeHtml(msg.details),
                transcription: fresh?.transcription ?? null, example: fresh?.example ?? null,
                type: fresh?.type ?? null, embedding: null,
            };
        },
        async blob(id, field) {
            const msg = await message(id);
            if (!msg) return null;
            const asset = await prisma().chatWordAsset.findUnique({where: key(id), select: {word: true, [field]: true}}) as
                ({ word: string } & Record<string, Uint8Array | null>) | null;
            return asset && asset.word === msg.content && asset[field] ? Buffer.from(asset[field]!) : null;
        },
        async set(id, data) {
            const msg = await message(id);
            if (!msg) throw new Error('word not found');
            // A row made for an earlier word with the same (reused) id starts over.
            await prisma().chatWordAsset.deleteMany({where: {chatId, messageId: id, word: {not: msg.content}}});
            await prisma().chatWordAsset.upsert({
                where: key(id),
                create: {chatId, messageId: id, word: msg.content, ...data},
                update: data,
            });
        },
    };
}
