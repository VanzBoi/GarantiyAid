-- The last barangay office request status this server saw for each account, so a staff decision
-- (linked or correction needed) creates one in-app notification. Existing accounts start unknown.
ALTER TABLE "beneficiaries" ADD COLUMN "office_link_status" VARCHAR(16);
ALTER TABLE "beneficiaries" ADD COLUMN "office_link_revision" INTEGER;
