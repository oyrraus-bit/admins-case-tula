-- New accounts must start with zero balance. Existing balances are preserved.
ALTER TABLE "User" ALTER COLUMN "balance" SET DEFAULT 0;
