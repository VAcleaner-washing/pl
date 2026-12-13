begin;

-- Each revision is both the supplemental comment and its immutable audit event.
create table public.vacleaner_acquisition_comments (
  expense_id uuid not null references public.vacleaner_expenses(id),
  revision integer not null check (revision > 0),
  request_id uuid not null unique,
  actor_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  previous_comment text not null,
  comment text not null check (char_length(comment) <= 500),
  primary key (expense_id, revision)
);
alter table public.vacleaner_acquisition_comments enable row level security;
revoke all on public.vacleaner_acquisition_comments from public, anon, authenticated, service_role;
grant select on public.vacleaner_acquisition_comments to service_role;

create function public.vacleaner_save_acquisition_comment(
  p_expense_id uuid, p_unit_id uuid, p_revision integer, p_request_id uuid,
  p_comment text, p_actor_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  latest public.vacleaner_acquisition_comments%rowtype;
  current_revision integer;
  normalized text := regexp_replace(p_comment, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if not exists (select 1 from public.admin_users where user_id=p_actor_id) then
    raise exception 'forbidden';
  end if;
  if p_request_id is null or p_revision is null or p_revision < 0
     or normalized is null or char_length(normalized)>500 then
    raise exception 'invalid_comment';
  end if;
  perform 1 from public.vacleaner_expenses e
    join public.vacleaner_equipment_units u on u.id=e.equipment_unit_id
    where e.id=p_expense_id and u.id=p_unit_id and e.archived_at is null
      and e.category='equipment' and e.cost_type='investment'
      and u.purchase_source='recorded_purchase' and u.purchase_cost=e.amount and u.purchased_on=e.spent_on
    for update of e;
  if not found then raise exception 'linked_purchase_unavailable'; end if;
  select * into latest from public.vacleaner_acquisition_comments
    where expense_id=p_expense_id order by revision desc limit 1;
  current_revision := coalesce(latest.revision,0);
  if latest.request_id=p_request_id and latest.actor_id=p_actor_id
     and latest.revision=p_revision+1 and latest.comment=normalized then
    return jsonb_build_object('revision',latest.revision,'comment',latest.comment);
  end if;
  if current_revision<>p_revision then raise exception 'stale_comment'; end if;
  insert into public.vacleaner_acquisition_comments
    (expense_id,revision,request_id,actor_id,previous_comment,comment)
    values (p_expense_id,current_revision+1,p_request_id,p_actor_id,coalesce(latest.comment,''),normalized)
    returning * into latest;
  return jsonb_build_object('revision',latest.revision,'comment',latest.comment);
end;
$$;
revoke all on function public.vacleaner_save_acquisition_comment(uuid,uuid,integer,uuid,text,uuid)
  from public,anon,authenticated;
grant execute on function public.vacleaner_save_acquisition_comment(uuid,uuid,integer,uuid,text,uuid)
  to service_role;
commit;
