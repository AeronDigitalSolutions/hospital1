-- AlterTable
ALTER TABLE "dispense_items" ADD COLUMN     "batchId" TEXT,
ADD COLUMN     "expiryDate" DATE,
ADD COLUMN     "prescriptionItemId" TEXT,
ADD COLUMN     "returnedQuantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "invoice_items" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'SERVICE',
ADD COLUMN     "sourceRefId" TEXT;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "discountApprovedById" TEXT,
ADD COLUMN     "discountReason" TEXT,
ADD COLUMN     "refundedAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
ADD COLUMN     "schemeCoveredAmount" DECIMAL(12,2) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "medicines_master" ADD COLUMN     "reorderLevel" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "payment_transactions" ADD COLUMN     "approvedById" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "type" TEXT NOT NULL DEFAULT 'PAYMENT';

-- AlterTable
ALTER TABLE "pharmacy_dispenses" ADD COLUMN     "invoiceId" TEXT,
ALTER COLUMN "prescriptionId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "stock_batches" (
    "id" TEXT NOT NULL,
    "medicineId" TEXT NOT NULL,
    "batchNumber" TEXT NOT NULL,
    "expiryDate" DATE NOT NULL,
    "quantityOnHand" INTEGER NOT NULL DEFAULT 0,
    "mrp" DECIMAL(10,2) NOT NULL,
    "purchasePrice" DECIMAL(10,2) NOT NULL,
    "supplier" TEXT,
    "grnNumber" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "balance" INTEGER NOT NULL,
    "reference" TEXT,
    "reason" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "stock_batches_medicineId_expiryDate_idx" ON "stock_batches"("medicineId", "expiryDate");

-- CreateIndex
CREATE UNIQUE INDEX "stock_batches_medicineId_batchNumber_key" ON "stock_batches"("medicineId", "batchNumber");

-- CreateIndex
CREATE INDEX "stock_movements_batchId_createdAt_idx" ON "stock_movements"("batchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_items_source_sourceRefId_key" ON "invoice_items"("source", "sourceRefId");

-- CreateIndex
CREATE INDEX "pharmacy_dispenses_prescriptionId_idx" ON "pharmacy_dispenses"("prescriptionId");

-- AddForeignKey
ALTER TABLE "dispense_items" ADD CONSTRAINT "dispense_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "stock_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_medicineId_fkey" FOREIGN KEY ("medicineId") REFERENCES "medicines_master"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "stock_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


CREATE SEQUENCE IF NOT EXISTS "dispense_number_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS "grn_number_seq" START WITH 1 INCREMENT BY 1;

-- Stock can never go negative
ALTER TABLE "stock_batches" ADD CONSTRAINT "stock_batches_qty_nonnegative" CHECK ("quantityOnHand" >= 0);
