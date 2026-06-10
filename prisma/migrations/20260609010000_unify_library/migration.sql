-- AlterTable
ALTER TABLE "CatalogTrack" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'admin';

-- AlterTable
ALTER TABLE "PlaylistTrack" ADD COLUMN "catalogTrackId" TEXT;

-- CreateIndex
CREATE INDEX "PlaylistTrack_catalogTrackId_idx" ON "PlaylistTrack"("catalogTrackId");

-- AddForeignKey
ALTER TABLE "PlaylistTrack" ADD CONSTRAINT "PlaylistTrack_catalogTrackId_fkey" FOREIGN KEY ("catalogTrackId") REFERENCES "CatalogTrack"("id") ON DELETE SET NULL ON UPDATE CASCADE;
