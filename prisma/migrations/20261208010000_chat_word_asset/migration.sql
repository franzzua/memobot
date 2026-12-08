-- Voice, image, example and quiz for a chat's own words (memo messages), generated from
-- the admin page. "word" is the text they were made for: message ids are per-chat counters
-- that can be reused after /wipe, so a row whose word differs is treated as missing.
CREATE TABLE "ChatWordAsset" (
    "chatId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "word" TEXT NOT NULL,
    "type" TEXT,
    "transcription" TEXT,
    "example" TEXT,
    "voice" BYTEA,
    "image" BYTEA,
    "satQuiz" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatWordAsset_pkey" PRIMARY KEY ("chatId","messageId")
);
