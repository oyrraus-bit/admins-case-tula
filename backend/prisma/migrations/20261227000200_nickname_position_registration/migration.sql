-- Allow player accounts to use Nick_Name instead of email.
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "User" ADD COLUMN "position" TEXT;
