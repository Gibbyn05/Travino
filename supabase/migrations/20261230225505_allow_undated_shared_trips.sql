-- The app supports deciding trip dates later. Keep canonical storage aligned
-- with that flow while preserving the end-after-start rule when both dates exist.
alter table public.shared_trips
  alter column start_date drop not null,
  alter column end_date drop not null;

alter table public.shared_trips drop constraint if exists shared_trips_check;
alter table public.shared_trips
  add constraint shared_trips_dates_check
  check (start_date is null or end_date is null or end_date >= start_date);
