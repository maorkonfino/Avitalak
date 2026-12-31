-- Minutes between the start times offered for this treatment; NULL uses the general setting.
ALTER TABLE treatments ADD COLUMN slot_step INTEGER;
