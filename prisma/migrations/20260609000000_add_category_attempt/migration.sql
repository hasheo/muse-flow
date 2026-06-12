-- CreateTable
CREATE TABLE "CategoryAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "filterKey" TEXT NOT NULL,
    "category" TEXT,
    "genre" TEXT,
    "country" TEXT,
    "yearFrom" INTEGER,
    "yearTo" INTEGER,
    "score" INTEGER NOT NULL,
    "totalQuestions" INTEGER NOT NULL,
    "difficulty" TEXT NOT NULL,
    "answerMode" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CategoryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CategoryAttempt_filterKey_difficulty_answerMode_totalQuestio_idx" ON "CategoryAttempt"("filterKey", "difficulty", "answerMode", "totalQuestions", "score");

-- CreateIndex
CREATE INDEX "CategoryAttempt_userId_createdAt_idx" ON "CategoryAttempt"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "CategoryAttempt" ADD CONSTRAINT "CategoryAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
