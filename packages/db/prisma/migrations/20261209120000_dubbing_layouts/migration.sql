-- Multi-speaker layouts and dubbed projects.
ALTER TYPE "ClipLayout" ADD VALUE 'GRID';

ALTER TABLE "Project" ADD COLUMN "dubOfId" TEXT,
ADD COLUMN "dubLanguage" TEXT;

ALTER TABLE "Speaker" ADD COLUMN "faceY" DOUBLE PRECISION,
ADD COLUMN "faceW" DOUBLE PRECISION;

CREATE INDEX "Project_dubOfId_idx" ON "Project"("dubOfId");

ALTER TABLE "Project" ADD CONSTRAINT "Project_dubOfId_fkey" FOREIGN KEY ("dubOfId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
