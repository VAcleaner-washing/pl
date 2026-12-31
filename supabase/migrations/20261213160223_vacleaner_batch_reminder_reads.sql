begin;
create function public.vacleaner_reminder_reads()
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
 'settingsRows',coalesce((select jsonb_agg(to_jsonb(s)) from (select key,value from public.vacleaner_settings where key='booking_slots') s),'[]'::jsonb),
 'bookings',coalesce((select jsonb_agg(to_jsonb(b) order by b.start_date asc) from (select id,status,product_code,product_label,customer_name,start_date,return_date,pickup_window,return_window,start_at,end_at,created_at,extras,total_amount,prepayment_amount,prepayment_paid,deposit_amount,fulfillment from public.vacleaner_bookings where status in ('pending','confirmed','issued') order by start_date asc limit 250) b),'[]'::jsonb),
 'stateRow',(select to_jsonb(s) from (select value from public.vacleaner_settings where key='push_reminder_state') s)
);
$$;
revoke all on function public.vacleaner_reminder_reads() from public,anon,authenticated;
grant execute on function public.vacleaner_reminder_reads() to service_role;
commit;