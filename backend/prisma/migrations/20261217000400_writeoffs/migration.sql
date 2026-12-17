ALTER TYPE "movement_type" ADD VALUE 'writeoff';
ALTER TABLE "movements" ADD COLUMN "reason" TEXT;
