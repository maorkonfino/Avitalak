-- Booking now needs a day's notice; a value she chose herself stays.
UPDATE settings SET value = '24' WHERE key = 'noticeHours' AND value = '12';
