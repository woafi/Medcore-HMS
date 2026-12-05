-- DropIndex
DROP INDEX "Patient_phone_idx";

-- AlterTable
ALTER TABLE "Patient" ALTER COLUMN "phone" SET NOT NULL,
ALTER COLUMN "userId" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Patient_phone_key" ON "Patient"("phone");
