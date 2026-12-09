-- A forgotten-password code now stops working after five wrong tries, the same as the sign-in and sign-up codes (HANDOFF row 33).
-- Before, this table had no count at all, so anyone who knew an employee ID or an email could try all million six-digit codes
-- before the ten minutes ran out. Adds one column with a default, so every existing row keeps working (each starts at 0 tries).
--
-- Run this BEFORE deploying the backend that counts tries: that backend reads and writes the column, and without it the
-- "forgot password" and "check the code" steps fail until it exists.
alter table password_reset_otps add column if not exists attempt_count int not null default 0;
