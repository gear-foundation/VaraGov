CREATE TABLE "TreasurySimulationRevision" (
    "revision" INTEGER NOT NULL,
    "run" INTEGER NOT NULL,
    "step" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    CONSTRAINT "TreasurySimulationRevision_pkey" PRIMARY KEY ("revision")
);
