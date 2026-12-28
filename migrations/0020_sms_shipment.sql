-- TextMe's number for a sent message, by which its delivery report is found.
ALTER TABLE sms ADD COLUMN shipment_id TEXT;
