-- Add the investigated transaction review status.
ALTER TYPE "ReviewStatus" ADD VALUE 'INVESTIGATED' BEFORE 'ESCALATED';
