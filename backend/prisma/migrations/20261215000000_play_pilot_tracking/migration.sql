-- AlterTable
ALTER TABLE "plays" ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "external_id" TEXT,
ADD COLUMN     "signal_id" TEXT,
ADD COLUMN     "tags" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "plays_external_id_key" ON "plays"("external_id");

-- CreateIndex
CREATE INDEX "plays_signal_id_idx" ON "plays"("signal_id");

-- AddForeignKey
ALTER TABLE "plays" ADD CONSTRAINT "plays_signal_id_fkey" FOREIGN KEY ("signal_id") REFERENCES "signals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
