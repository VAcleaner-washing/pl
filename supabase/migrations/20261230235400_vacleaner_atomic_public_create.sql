-- A public create is admitted only after all required durable writes commit.
-- Existing rows are not backfilled as committed: legacy partially written
-- requests cannot be distinguished safely from complete ones.
begin;
alter table public.vacleaner_bookings add column if not exists public_create_committed boolean not null default false;
-- Existing referral constraints use a double-escaped plus and reject valid +380
-- numbers. Replace only those checks, keeping the strict normalized format.
alter table public.vacleaner_referral_codes drop constraint if exists vacleaner_referral_codes_phone_check,
  add constraint vacleaner_referral_codes_phone_check check(owner_phone ~ '^[+]380[0-9]{9}$');
alter table public.vacleaner_referral_uses drop constraint if exists vacleaner_referral_uses_phone_check,
  add constraint vacleaner_referral_uses_phone_check check(referred_phone ~ '^[+]380[0-9]{9}$');
alter table public.vacleaner_referral_rewards drop constraint if exists vacleaner_referral_rewards_phone_check,
  add constraint vacleaner_referral_rewards_phone_check check(referred_phone ~ '^[+]380[0-9]{9}$');

create or replace function public.vacleaner_public_create_atomic(
  p_booking jsonb, p_resources jsonb, p_benefit jsonb default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_input public.vacleaner_bookings%rowtype;
  v_booking public.vacleaner_bookings%rowtype;
  v_benefit text := coalesce(p_benefit->>'kind','');
  v_referrer text;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  v_input := pg_catalog.jsonb_populate_record(null::public.vacleaner_bookings,p_booking);
  if v_input.source is distinct from 'vacleaner_website' or v_input.status is distinct from 'pending'
     or v_input.customer_phone is null or v_input.customer_phone !~ '^[+]380[0-9]{9}$'
     or v_input.prepayment_paid is distinct from false or v_input.deposit_paid is distinct from false
     or v_input.deposit_returned is distinct from false
     or v_input.rental_days is null or v_input.rental_days not between 1 and 14
     or v_input.start_at is null or v_input.end_at is null or v_input.end_at<=v_input.start_at
     or jsonb_typeof(v_input.extras) is distinct from 'object'
     or v_input.base_amount is null or v_input.extras_amount is null or v_input.delivery_amount is null or v_input.total_amount is null
     or least(v_input.base_amount,v_input.extras_amount,v_input.delivery_amount,v_input.total_amount)<0
     or v_input.total_amount is distinct from (v_input.base_amount+v_input.extras_amount+v_input.delivery_amount)
     or v_benefit not in ('','friend','reward','promo') then raise exception 'invalid_public_create'; end if;
  if v_input.client_request_id is not null then
    -- Serialize even two different phones presenting the same opaque key.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-public-create-request-v1'),pg_catalog.hashtext(v_input.client_request_id));
    select * into v_booking from public.vacleaner_bookings where client_request_id=v_input.client_request_id;
    if found then
      if v_booking.customer_phone is distinct from v_input.customer_phone then raise exception 'idempotency_conflict'; end if;
      if not v_booking.public_create_committed then raise exception 'booking_request_unverified'; end if;
      return jsonb_build_object('booking',to_jsonb(v_booking),'idempotent',true);
    end if;
  end if;
  -- Serialize new public requests for the same client, including first-rental
  -- referral revalidation. Pending requests intentionally do not hold inventory.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('vacleaner-public-create-phone-v1'),pg_catalog.hashtext(v_input.customer_phone));
  if p_resources is null or jsonb_typeof(p_resources)<>'array' or jsonb_array_length(p_resources)<1
     or exists(select 1 from jsonb_to_recordset(p_resources) r(resource_code text,quantity integer)
               where r.resource_code is null or r.quantity is null or r.quantity<1) then
    raise exception 'invalid_resources';
  end if;
  if v_benefit='friend' then
    select owner_phone into v_referrer from public.vacleaner_referral_codes
      where code=p_benefit->>'code' and active=true for share;
    if not found or v_referrer is distinct from p_benefit->>'referrerPhone' or v_referrer=v_input.customer_phone then
      raise exception 'referral_unavailable';
    end if;
    if exists(select 1 from public.vacleaner_bookings where customer_phone=v_input.customer_phone
              and status in ('pending','waiting_payment','confirmed','issued','completed'))
       or exists(select 1 from public.vacleaner_referral_uses where referred_phone=v_input.customer_phone and status in ('pending','completed')) then
      raise exception 'referral_already_used';
    end if;
  end if;

  insert into public.vacleaner_bookings(
    booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,
    fulfillment,fulfillment_address,fulfillment_address_detail,customer_name,customer_phone,customer_telegram,customer_instagram,preferred_contact,customer_comment,
    extras,base_amount,extras_amount,delivery_amount,total_amount,prepayment_amount,prepayment_paid,deposit_amount,deposit_paid,deposit_returned,status,source,client_request_id,public_create_committed
  ) values(
    v_input.booking_code,v_input.product_code,v_input.product_label,v_input.start_date,v_input.return_date,v_input.start_at,v_input.end_at,v_input.pickup_window,v_input.return_window,v_input.rental_days,
    v_input.fulfillment,v_input.fulfillment_address,v_input.fulfillment_address_detail,v_input.customer_name,v_input.customer_phone,v_input.customer_telegram,v_input.customer_instagram,v_input.preferred_contact,v_input.customer_comment,
    v_input.extras,v_input.base_amount,v_input.extras_amount,v_input.delivery_amount,v_input.total_amount,v_input.prepayment_amount,false,v_input.deposit_amount,false,false,'pending','vacleaner_website',v_input.client_request_id,true
  ) returning * into v_booking;
  insert into public.vacleaner_booking_resources(booking_id,resource_code,quantity)
    select v_booking.id,r.resource_code,sum(r.quantity)::integer from jsonb_to_recordset(p_resources) r(resource_code text,quantity integer) group by r.resource_code;

  -- Do not overwrite a verified document or old delivery address with null.
  insert into public.vacleaner_customers as current_customer(phone,name,telegram,instagram,preferred_contact,address,address_detail,created_at,updated_at)
   values(v_input.customer_phone,v_input.customer_name,nullif(v_input.customer_telegram,''),nullif(v_input.customer_instagram,''),
          coalesce(v_input.preferred_contact,'phone'),case when v_input.fulfillment='delivery' then v_input.fulfillment_address end,
          case when v_input.fulfillment='delivery' then v_input.fulfillment_address_detail end,v_now,v_now)
   on conflict(phone) do update set name=excluded.name,telegram=coalesce(excluded.telegram,current_customer.telegram),
     instagram=coalesce(excluded.instagram,current_customer.instagram),preferred_contact=excluded.preferred_contact,
     address=coalesce(excluded.address,current_customer.address),
     address_detail=case when excluded.address is not null then excluded.address_detail else current_customer.address_detail end,
     updated_at=excluded.updated_at;

  if v_benefit='friend' then
    begin
      insert into public.vacleaner_referral_uses(referral_code,referrer_phone,referred_phone,booking_id,friend_discount_amount,status)
        values(p_benefit->>'code',v_referrer,v_input.customer_phone,v_booking.id,100,'pending');
    exception when unique_violation then raise exception 'referral_already_used';
    end;
  elsif v_benefit='reward' then
    update public.vacleaner_referral_rewards set status='used',used_booking_id=v_booking.id,used_at=v_now,updated_at=v_now
      where id=(p_benefit->>'rewardId')::uuid and referrer_phone=v_input.customer_phone and status='active' and used_booking_id is null and expires_at>v_now;
    if not found then raise exception 'referral_reward_unavailable'; end if;
  elsif v_benefit='promo' then
    begin
      perform public.vacleaner_redeem_promo((p_benefit->>'promoCodeId')::uuid,(p_benefit->>'campaignId')::uuid,
        v_booking.id,v_input.customer_phone,(p_benefit->>'discountAmount')::integer,(p_benefit->>'baseBeforeDiscount')::integer);
    exception when others then raise exception 'promo_unavailable';
    end;
  end if;
  return jsonb_build_object('booking',to_jsonb(v_booking),'idempotent',false);
end;
$function$;
revoke all on function public.vacleaner_public_create_atomic(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.vacleaner_public_create_atomic(jsonb,jsonb,jsonb) to service_role;
commit;
