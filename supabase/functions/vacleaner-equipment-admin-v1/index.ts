import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.112.0";

// The fleet API is *never* public. The validated admin user is the sole caller.
// Database unit-status writes are serialized with the existing reservation mutex.
const cors={
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info",
  "Access-Control-Allow-Methods":"POST,OPTIONS",
  "Cache-Control":"no-store",
  "X-Content-Type-Options":"nosniff",
};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{
  status,headers:{...cors,"Content-Type":"application/json; charset=utf-8"},
});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const codes=new Set(["puzzi","sc2","jimmy","abir"]);
const statuses=new Set(["ready","repair","retired"]);
const clean=(v:unknown,max=300)=>String(v??"").trim().slice(0,max);
const physicalModels=new Set(["Kärcher Puzzi 8/1","Kärcher SC 2 Deluxe","ABIR WD8","Jimmy JV35","BX 7 Pro"]);
const validDate=(value:unknown):value is string=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const validCost=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=1&&value<=10000000;

Deno.serve(async request=>{
  if(request.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(request.method!=="POST")return json({error:"method_not_allowed"},405);
  const url=Deno.env.get("SUPABASE_URL");
  const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
  if(!url||!service)return json({error:"service_unavailable"},503);
  if(!token)return json({error:"unauthorized"},401);
  const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:userData,error:userError}=await db.auth.getUser(token);
  if(userError||!userData.user)return json({error:"unauthorized"},401);
  const {data:admin,error:adminError}=await db.from("admin_users")
    .select("user_id").eq("user_id",userData.user.id).maybeSingle();
  if(adminError||!admin)return json({error:"forbidden"},403);
  const input:unknown=await request.json().catch(()=>null);
  if(!input||typeof input!=="object"||Array.isArray(input))return json({error:"invalid_equipment_change"},400);
  const body=input as Record<string,unknown>;
  const action=String(body.action||"");
  if(action==="list"){
    const [fleet,units,issued]=await Promise.all([
      db.from("vacleaner_inventory").select("resource_code,label,capacity,active,updated_at")
        .eq("active",true).order("resource_code"),
      db.from("vacleaner_equipment_units")
        .select("id,resource_code,unit_number,status,note,created_at,updated_at,purchase_cost,purchased_on,purchase_source,physical_model,purchase_metadata_proposal")
        .order("resource_code").order("unit_number"),
      db.from("vacleaner_bookings")
        .select("id,vacleaner_booking_resources(resource_code,quantity)")
        .eq("status","issued").limit(1000),
    ]);
    if(fleet.error||units.error||issued.error){
      console.error("equipment_list_failed",fleet.error?.code,units.error?.code,issued.error?.code);
      return json({error:"equipment_read_failed"},503);
    }
    const issuedCount:Record<string,number>={};
    for(const booking of issued.data||[]){
      for(const row of booking.vacleaner_booking_resources||[]){
        const code=String(row.resource_code||"");
        issuedCount[code]=(issuedCount[code]||0)+Number(row.quantity||0);
      }
    }
    return json({inventory:fleet.data||[],units:units.data||[],issued:issuedCount});
  }
  if(action==="unit_history"){
    const unitId=clean(body.unitId,40),offset=body.offset??0;
    if(!uuid.test(unitId)||typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>100000)
      return json({error:"invalid_equipment_change"},400);
    const {data,error}=await db.from("vacleaner_equipment_unit_events")
      .select("id,action,from_status,to_status,note,created_at").eq("unit_id",unitId)
      .order("created_at",{ascending:false}).order("id",{ascending:false}).range(offset,offset+49);
    if(error){console.error("equipment_history_failed",error.code);return json({error:"equipment_read_failed"},503);}
    const events=data||[];
    return json({events,nextOffset:events.length===50?offset+50:null});
  }
  if(action==="update_metadata"||action==="propose_metadata"){
    const unitId=clean(body.unitId,40),model=String(body.physicalModel||"");
    const cost=body.purchaseCost,date=body.purchasedOn,expected=body.expectedUpdatedAt;
    if(!uuid.test(unitId)||!physicalModels.has(model)||(cost!==null&&!validCost(cost))||
      (date!==null&&(!validDate(date)||cost===null))||typeof body.note!=="string"||body.note.length>300||
      typeof expected!=="string"||expected.length>64||!Number.isFinite(Date.parse(expected)))
      return json({error:"invalid_equipment_metadata"},400);
    const proposal=action==="propose_metadata";
    if(proposal&&(!validCost(cost)||!clean(body.note)))return json({error:"invalid_equipment_metadata"},400);
    const {data,error}=await db.rpc(proposal?"vacleaner_admin_propose_equipment_metadata":"vacleaner_admin_update_equipment_metadata",{
      p_unit_id:unitId,p_model:model,p_cost:cost,p_date:date,p_note:clean(body.note),p_expected_updated_at:expected,p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_equipment_metadata","equipment_unit_not_found","equipment_metadata_stale","equipment_linked_purchase_correction_required","equipment_purchase_not_linked","forbidden"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_equipment_metadata"?400:key==="forbidden"?403:key==="equipment_unit_not_found"?404:409);
      console.error("equipment_metadata_failed",error.code);return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="confirm_metadata"){
    const unitId=clean(body.unitId,40),model=String(body.physicalModel||"");
    const cost=body.purchaseCost,date=body.purchasedOn,expected=body.expectedUpdatedAt;
    if(body.confirmed!==true||!uuid.test(unitId)||!physicalModels.has(model)||!validCost(cost)||!validDate(date)||
      typeof body.note!=="string"||!clean(body.note)||body.note.length>300||
      typeof expected!=="string"||expected.length>64||!Number.isFinite(Date.parse(expected)))
      return json({error:"invalid_equipment_metadata"},400);
    const {data,error}=await db.rpc("vacleaner_admin_confirm_equipment_correction",{
      p_unit_id:unitId,p_model:model,p_cost:cost,p_date:date,p_reason:clean(body.note),
      p_expected_updated_at:expected,p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_equipment_metadata","equipment_unit_not_found","equipment_metadata_stale","equipment_purchase_not_linked","reconciliation_conflict","existing_expense_requires_reconciliation","forbidden"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_equipment_metadata"?400:key==="forbidden"?403:key==="equipment_unit_not_found"?404:409);
      console.error("equipment_correction_failed",error.code);return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="update_note"){
    const unitId=clean(body.unitId,40);
    if(!uuid.test(unitId)||typeof body.note!=="string"||body.note.length>300)
      return json({error:"invalid_equipment_change"},400);
    const {data,error}=await db.rpc("vacleaner_admin_update_equipment_note",{
      p_unit_id:unitId,p_note:clean(body.note),p_actor_id:userData.user.id
    });
    if(error){
      const message=String(error.message||"");
      if(message.includes("forbidden"))return json({error:"forbidden"},403);
      if(message.includes("equipment_unit_not_found"))return json({error:"equipment_unit_not_found"},404);
      console.error("equipment_note_failed",error.code);return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="link_existing_purchase"){
    const unitId=clean(body.unitId,40),expenseId=clean(body.expenseId,40),model=String(body.physicalModel||"");
    if(!uuid.test(unitId)||!uuid.test(expenseId)||!physicalModels.has(model)||!validCost(body.purchaseCost)||!validDate(body.purchasedOn))
      return json({error:"invalid_acquisition"},400);
    const {data,error}=await db.rpc("vacleaner_admin_link_equipment_purchase",{
      p_unit_id:unitId,p_expense_id:expenseId,p_model:model,p_cost:body.purchaseCost,
      p_date:body.purchasedOn,p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_acquisition","equipment_unit_not_found","reconciliation_conflict","forbidden"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_acquisition"?400:key==="forbidden"?403:key==="equipment_unit_not_found"?404:409);
      console.error("equipment_link_failed",error.code);return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="start_repair"){
    const unitId=clean(body.unitId,40),requestId=clean(body.requestId,40),note=clean(body.note);
    const cost=body.cost??null,date=body.spentOn??null;
    if(!uuid.test(unitId)||!uuid.test(requestId)||!note||
      (cost===null?date!==null:!validCost(cost)||!validDate(date)))
      return json({error:"invalid_equipment_repair"},400);
    const {data,error}=await db.rpc("vacleaner_admin_start_equipment_repair",{
      p_unit_id:unitId,p_request_id:requestId,p_note:note,p_cost:cost,p_spent_on:date,
      p_vendor:clean(body.vendor,120),p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_equipment_repair","equipment_repair_conflict","equipment_unit_not_found","equipment_inventory_missing",
      "equipment_inventory_mismatch","equipment_reserved_overlap","equipment_unit_retired","forbidden"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_equipment_repair"?400:key==="forbidden"?403:key==="equipment_unit_not_found"?404:409);
      console.error("equipment_repair_failed",error.code);return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="set_status"){
    const unitId=clean(body.unitId,40);
    const status=String(body.status||"");
    const note=clean(body.note);
    if(!uuid.test(unitId)||!statuses.has(status)){
      return json({error:"invalid_equipment_change"},400);
    }
    const {data,error}=await db.rpc("vacleaner_admin_set_equipment_unit_status",{
      p_unit_id:unitId,p_status:status,p_note:note,p_actor_id:userData.user.id
    });
    if(error){
      const msg=String(error.message||"");
      const known=["equipment_unit_not_found","equipment_inventory_missing","equipment_inventory_mismatch",
        "equipment_reserved_overlap","invalid_equipment_change","equipment_unit_retired","forbidden"];
      const key=known.find(x=>msg.includes(x));
      if(key)return json({error:key},key==="forbidden"?403:409);
      console.error("equipment_status_failed",error.code);
      return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="record_acquisition_batch"||action==="record_acquisitions"){
    const ids=body.unitIds, resourceCode=String(body.resourceCode||"");
    const model=typeof body.physicalModel==="string"?body.physicalModel:"";
    const models:Record<string,string[]>={puzzi:["Kärcher Puzzi 8/1"],sc2:["Kärcher SC 2 Deluxe"],abir:["ABIR WD8"],jimmy:["Jimmy JV35","BX 7 Pro"]};
    const cost=body.purchaseCost, date=typeof body.purchasedOn==="string"?body.purchasedOn:"";
    if(!Array.isArray(ids)||ids.length<1||ids.length>20||
      ids.some(id=>typeof id!=="string"||!uuid.test(id))||
      new Set(ids.map(id=>id.toLowerCase())).size!==ids.length||
      !codes.has(resourceCode)||!models[resourceCode]?.includes(model)||
      typeof body.createUnit!=="boolean"||(!body.createUnit&&ids.length!==1)||
      typeof cost!=="number"||!Number.isSafeInteger(cost)||cost<1||cost>10000000||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)
      return json({error:"invalid_acquisition"},400);
    const {data,error}=await db.rpc("vacleaner_admin_record_acquisition_batch",{
      p_unit_ids:ids,p_resource_code:resourceCode,p_physical_model:model,p_create_unit:body.createUnit,
      p_cost:cost,p_date:date,p_vendor:clean(body.vendor,120),p_note:clean(body.note,500),p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_acquisition","equipment_unit_not_found","acquisition_conflict",
        "acquisition_requires_reconciliation","existing_expense_requires_reconciliation","equipment_inventory_missing","equipment_inventory_mismatch",
        "equipment_fleet_limit","forbidden"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_acquisition"?400:key==="forbidden"?403:key==="equipment_unit_not_found"?404:409);
      if(error.code==="PGRST202")return json({error:"acquisition_unavailable"},503);
      console.error("equipment_batch_acquisition_failed",error.code);
      return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="record_acquisition"){
    const unitId=clean(body.unitId,40), resourceCode=String(body.resourceCode||"");
    const cost=body.purchaseCost, date=typeof body.purchasedOn==="string"?body.purchasedOn:"";
    if(!uuid.test(unitId)||!codes.has(resourceCode)||typeof body.createUnit!=="boolean"||
      typeof cost!=="number"||!Number.isSafeInteger(cost)||cost<1||cost>10000000||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date)
      return json({error:"invalid_acquisition"},400);
    const {data,error}=await db.rpc("vacleaner_admin_record_acquisition",{
      p_unit_id:unitId,p_resource_code:resourceCode,p_create_unit:body.createUnit,
      p_cost:cost,p_date:date,p_vendor:clean(body.vendor,120),p_note:clean(body.note,500),
      p_actor_id:userData.user.id
    });
    if(error){
      const key=["invalid_acquisition","equipment_unit_not_found","acquisition_conflict",
        "acquisition_requires_reconciliation","existing_expense_requires_reconciliation","equipment_inventory_missing",
        "equipment_inventory_mismatch","equipment_fleet_limit"].find(x=>String(error.message||"").includes(x));
      if(key)return json({error:key},key==="invalid_acquisition"?400:key==="equipment_unit_not_found"?404:409);
      if(error.code==="PGRST202")return json({error:"acquisition_unavailable"},503);
      console.error("equipment_acquisition_failed",error.code);
      return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  if(action==="add_unit"){
    const resourceCode=String(body.resourceCode||"");
    const requestId=clean(body.requestId,40);
    if(!codes.has(resourceCode)||!uuid.test(requestId))return json({error:"invalid_equipment_change"},400);
    const {data,error}=await db.rpc("vacleaner_admin_add_equipment_unit",{
      p_resource_code:resourceCode,p_note:clean(body.note),p_actor_id:userData.user.id,p_request_id:requestId
    });
    if(error){
      const msg=String(error.message||"");
      const known=["equipment_inventory_missing","equipment_inventory_mismatch",
        "equipment_fleet_limit","invalid_equipment_change"];
      const key=known.find(x=>msg.includes(x));
      if(key)return json({error:key},409);
      console.error("equipment_add_failed",error.code);
      return json({error:"equipment_save_failed"},500);
    }
    return json({result:data});
  }
  return json({error:"unknown_action"},400);
});
