-- Secret token for the chat's public "add words" link (/link).
ALTER TABLE "Chat" ADD COLUMN "addToken" TEXT;
CREATE UNIQUE INDEX "Chat_addToken_key" ON "Chat"("addToken");
