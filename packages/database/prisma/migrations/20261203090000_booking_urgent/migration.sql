-- Emergency flag on public booking requests.
ALTER TABLE "BookingRequest" ADD COLUMN "urgent" BOOLEAN NOT NULL DEFAULT false;
