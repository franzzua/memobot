import {di, resolve} from "@cmmn/core";
import {TelegrafApi} from "../api/telegraf.api";
import {baseFunction} from "./base";
import {Messenger} from "../messengers/messenger";
import {getMessenger} from "./getMessenger";
import {prismaFactory} from "../../prisma/client";
import { PrismaClient } from "../../prisma/client";
import {isAdminRequest, handleAdminRequest} from "../api/admin";
import {DataStore} from "../scheduler/storage/dataStore";
import {PrismaStorage} from "../db/prismaStorage";
import {Scheduler} from "../scheduler/scheduler";
import {TaskScheduler} from "../db/task.scheduler";
import {DuelDeps, handleDuelRequest, isDuelRequest, Notifier} from "../duel/api";
import {duelDeps, openGameButton} from "../duel/wiring";
import {TelegramMessenger} from "../messengers/tg/telegram.messenger";
import {AddDeps, handleAddRequest, isAddRequest} from "../addLink/api";
import {MemoBot} from "../bot/bot";

let tgLoad: Promise<TelegrafApi>;
di.factory(PrismaClient, prismaFactory)
// Bind the scheduler's abstract ports to their Prisma-backed implementations, so
// SrsPlanner (which resolves DataStore/Scheduler) works from every entrypoint.
di.override(DataStore, PrismaStorage)
di.override(Scheduler as any, TaskScheduler)

async function initTelegram() {
    const context = di.child();
    context.factory(Messenger, c => getMessenger('telegram', c));
    const tg = context.resolve(TelegrafApi);
    await tg.init().catch(console.error);
    return tg;
}

export function init(){
    tgLoad = initTelegram();
}

// "Your move" messages for Word Duel go through the bot's Telegraf client.
const duelNotifier: Notifier = {
    async send(userId, html, duelId, replaces) {
        const bot = ((await (tgLoad ??= initTelegram())).messenger as TelegramMessenger).tg.telegram;
        if (replaces) await bot.deleteMessage(userId, replaces).catch(() => undefined);
        const msg = await bot.sendMessage(userId, html, {parse_mode: 'HTML', reply_markup: openGameButton(duelId)});
        return msg.message_id;
    },
    async botUsername() {
        const tg = ((await (tgLoad ??= initTelegram())).messenger as TelegramMessenger).tg;
        return tg.botInfo?.username ?? (tg.botInfo = await tg.telegram.getMe()).username;
    },
};
let duel: DuelDeps | undefined;
export const getDuelDeps = () => duel ??= duelDeps(duelNotifier);

// Public "add words" link (/link).
export const addDeps: AddDeps = {
    chatByToken: token => resolve(PrismaStorage).getChatByAddToken(token),
    existing: async chatId => {
        const rows = await resolve(PrismaClient).message.findMany({
            where: {chatId, kind: 'memo', deleted: false}, select: {content: true, number: true},
        });
        return new Map(rows.map(r => [r.content.trim().toLowerCase(), r.number]));
    },
    add: async (chatId, word, details) => {
        const chat = await resolve(PrismaClient).chat.findUnique({where: {id: chatId}, select: {userId: true}});
        return resolve(MemoBot).addMessage(word, details, chatId, chat!.userId);
    },
    chatExists: async chatId => !!await resolve(PrismaClient).chat.findUnique({where: {id: chatId}, select: {id: true}}),
    get adminToken() { return process.env.ADD_ADMIN_TOKEN; },
    notify: async (chatId, html) => (await (tgLoad ??= initTelegram())).messenger.send(chatId, html, {}),
};

export const telegram = baseFunction('telegram', async (req, res) => {
    if (req && res && isAdminRequest(req.path)) {
        return handleAdminRequest(req, res);
    }
    if (req && res && isAddRequest(req.path)) {
        return handleAddRequest({path: req.path, method: req.method, body: req.body, headers: (req as any).headers}, res, addDeps);
    }
    if (req && res && isDuelRequest(req.path)) {
        return handleDuelRequest(req, res, getDuelDeps());
    }
    const tg = await (tgLoad ??= initTelegram());
    if (req && res) {
        if (req.path.startsWith('/task')){
            const chatId = req.body;
            const isSucceed = await tg.invokeTask(chatId);
            if (isSucceed) {
                return res.sendStatus(204);
            } else {
                return res.sendStatus(418);
            }
        }
        await tg.messenger.handle(req, res);
    }
});

