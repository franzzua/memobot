import {resolve} from "@cmmn/core";
import {TelegrafApi} from "../telegraf.api";
import {IncomingMessageEvent} from "../../messengers/messenger";
import {PrismaStorage} from "../../db/prismaStorage";
import {addUrl} from "../../addLink/api";
import {setChatFromContext} from "./start";

// /link shows the chat's public "add words" link; /link reset replaces it so the old one stops working.
export async function link(this: TelegrafApi, ctx: IncomingMessageEvent) {
    await setChatFromContext.call(this, ctx);
    const text = (await ctx.text())?.text ?? '';
    const reset = /\breset\b/i.test(text);
    const token = await resolve(PrismaStorage).getAddToken(ctx.chat.toString(), reset);
    const url = addUrl(token);
    return ctx.reply(
        `${reset ? '🔄 New link — the old one no longer works.\n\n' : ''}🔗 <b>Your add-words link</b>\n${url}\n\n` +
        `Open it to add words by hand, or give it to an app (e.g. your reading app) so it can add the words you tap. ` +
        `Whoever has it can add words to your list but can't see or delete anything. You'll get a message for each batch.\n\n` +
        `<b>For apps:</b> <code>POST</code> JSON <code>{"words": [{"word": "...", "details": "meaning"}]}</code> to the link. ` +
        `Up to 100 words per request; words already in your list are skipped.\n\n` +
        `Send /link reset to revoke it and get a new one.`,
    );
}
